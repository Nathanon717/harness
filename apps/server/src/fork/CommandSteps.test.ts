import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  type RunningCommandSteps,
  type ThreadTokenCount,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { commandStepRoute } from "./commandStepCredential.ts";
import * as CommandStepHttp from "./commandStepHttp.ts";
import { CommandSteps, layer } from "./CommandSteps.ts";

const stores = Layer.merge(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
);
const sinkLayer = EventSink.layer.pipe(Layer.provide(stores));
const services = layer.pipe(Layer.provideMerge(sinkLayer), Layer.provideMerge(Sqlite.layerMemory));
const threadId = ThreadId.make("command-step-thread");
const projectId = ProjectId.make("command-step-project");
const providerInstanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const at = DateTime.makeUnsafe;

const thread: OrchestrationV2AppThread = {
  createdBy: "user",
  creationSource: "web",
  id: threadId,
  projectId,
  title: "Command steps",
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "test-model" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  branchPullRequest: null,
  activeOrderKey: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
  forkedFrom: null,
  createdAt: at(1),
  updatedAt: at(1),
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
};

const createThread = Effect.fnUntraced(function* (id: ThreadId) {
  const sink = yield* EventSink.EventSinkV2;
  yield* sink.write({
    events: [
      {
        id: EventId.make(`${id}-created`),
        type: "thread.created",
        threadId: id,
        occurredAt: thread.createdAt,
        payload: { ...thread, id, lineage: { ...thread.lineage, rootThreadId: id } },
      },
    ],
  });
});

const writeCommand = Effect.fnUntraced(function* (
  itemId: string,
  ordinal: number,
  startedAt: number,
  completedAt?: number,
  owner = threadId,
) {
  const sink = yield* EventSink.EventSinkV2;
  const item: OrchestrationV2TurnItem = {
    id: TurnItemId.make(itemId),
    threadId: owner,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: { driver, nativeId: itemId, strength: "strong" },
    parentItemId: null,
    ordinal,
    title: null,
    startedAt: at(startedAt),
    completedAt: completedAt === undefined ? null : at(completedAt),
    updatedAt: at(completedAt ?? startedAt),
    type: "command_execution",
    status: completedAt === undefined ? "running" : "failed",
    input: "build",
  };
  yield* sink.write({
    events: [
      {
        id: EventId.make(`${itemId}:${item.status}`),
        type: "turn-item.updated",
        threadId: owner,
        driver,
        providerInstanceId,
        occurredAt: item.updatedAt,
        payload: item,
      },
    ],
  });
});

describe("CommandSteps", () => {
  it.effect("restarts steps, attaches to the newest running command and records completions", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sql = yield* SqlClient.SqlClient;
      const frames = yield* Queue.unbounded<RunningCommandSteps>();
      yield* steps.subscribe(threadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(frames), []);
      yield* createThread(threadId);
      yield* steps.emit(threadId, { type: "start", id: "unattached", ts: 15 });
      yield* writeCommand("older-command", 1, 20);
      yield* writeCommand("newer-command", 2, 30);
      yield* steps.emit(threadId, { type: "end", id: "orphan", ts: 40 });
      yield* steps.emit(threadId, { type: "start", id: "a", ts: 50 });
      assert.deepEqual(yield* Queue.take(frames), [{ id: "a", startedAt: 50 }]);
      yield* steps.emit(threadId, { type: "start", id: "b", ts: 60 });
      assert.deepEqual(yield* Queue.take(frames), [
        { id: "a", startedAt: 50 },
        { id: "b", startedAt: 60 },
      ]);
      yield* steps.emit(threadId, { type: "start", id: "a", ts: 70 });
      const restarted = [
        { id: "b", startedAt: 60 },
        { id: "a", startedAt: 70 },
      ];
      assert.deepEqual(yield* Queue.take(frames), restarted);
      assert.deepEqual(
        Option.getOrThrow(yield* steps.subscribe(threadId).pipe(Stream.runHead)),
        restarted,
      );
      yield* writeCommand("older-command", 1, 20, 75);
      yield* steps.emit(threadId, { type: "end", id: "a", ts: 80 });
      assert.deepEqual(yield* Queue.take(frames), [{ id: "b", startedAt: 60 }]);
      yield* writeCommand("newer-command", 2, 30, 100);
      assert.deepEqual(yield* Queue.take(frames), []);
      assert.deepEqual(
        yield* sql`SELECT project, id, started_at, duration_ms, status
                   FROM fork_command_step_history ORDER BY id`,
        [
          { project: projectId, id: "a", started_at: 70, duration_ms: 10, status: "ok" },
          { project: projectId, id: "b", started_at: 60, duration_ms: 40, status: "interrupted" },
        ],
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("holds a background shell's step until its roster entry leaves", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sink = yield* EventSink.EventSinkV2;
      const sql = yield* SqlClient.SqlClient;
      const bgThreadId = ThreadId.make("background-command-step-thread");
      const writeRoster = (
        tasks: OrchestrationV2ProviderThread["pendingBackgroundTasks"],
        ms: number,
      ) =>
        sink.write({
          events: [
            {
              id: EventId.make(`roster-${ms}`),
              type: "provider-thread.updated",
              threadId: bgThreadId,
              driver,
              providerInstanceId,
              occurredAt: at(ms),
              payload: {
                id: ProviderThreadId.make("background-provider-thread"),
                driver,
                providerInstanceId,
                providerSessionId: null,
                appThreadId: bgThreadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                pendingBackgroundTasks: tasks,
                contextUsage: null,
                nativeMetadata: null,
                goal: null,
                createdAt: at(1),
                updatedAt: at(ms),
              },
            },
          ],
        });
      const frames = yield* Queue.unbounded<RunningCommandSteps>();
      yield* steps.subscribe(bgThreadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(frames), []);
      const shell = {
        taskId: "shell",
        kind: "command",
        itemId: TurnItemId.make("bg-shell"),
      } as const;
      yield* createThread(bgThreadId);
      yield* writeCommand("bg-shell", 1, 20, undefined, bgThreadId);
      yield* steps.emit(bgThreadId, { type: "start", id: "early", ts: 25 });
      assert.deepEqual(yield* Queue.take(frames), [{ id: "early", startedAt: 25 }]);
      yield* writeRoster([shell], 26);
      yield* writeCommand("bg-shell", 1, 20, 30, bgThreadId);
      yield* steps.emit(bgThreadId, { type: "start", id: "late", ts: 40 });
      assert.deepEqual(yield* Queue.take(frames), [
        { id: "early", startedAt: 25 },
        { id: "late", startedAt: 40 },
      ]);
      yield* steps.emit(bgThreadId, { type: "end", id: "late", ts: 50 });
      assert.deepEqual(yield* Queue.take(frames), [{ id: "early", startedAt: 25 }]);
      yield* writeRoster([], 60);
      assert.deepEqual(yield* Queue.take(frames), []);
      assert.deepEqual(
        yield* sql`SELECT id, status FROM fork_command_step_history
                   WHERE id IN ('early', 'late') ORDER BY id`,
        [
          { id: "early", status: "interrupted" },
          { id: "late", status: "ok" },
        ],
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("streams the thread's newest token count, starting from the stored one", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sink = yield* EventSink.EventSinkV2;
      const tokenThreadId = ThreadId.make("token-thread");
      const providerThreadId = ProviderThreadId.make("token-provider-thread");
      const writeUsage = (turn: number, usedTokens: number, updatedAt: number) =>
        sink.write({
          events: [
            {
              id: EventId.make(`usage-${turn}-${updatedAt}`),
              type: "provider-turn.updated",
              threadId: tokenThreadId,
              driver,
              providerInstanceId,
              occurredAt: at(updatedAt),
              payload: {
                id: ProviderTurnId.make(`token-turn-${turn}`),
                providerThreadId,
                nodeId: NodeId.make("token-node"),
                runAttemptId: null,
                nativeTurnRef: null,
                ordinal: turn,
                status: "running",
                startedAt: at(updatedAt),
                completedAt: null,
                tokenUsage: { usedTokens, updatedAt: DateTime.formatIso(at(updatedAt)) },
              },
            },
          ],
        });
      yield* createThread(tokenThreadId);
      assert.isNull(
        Option.getOrThrow(yield* steps.subscribeTokens(tokenThreadId).pipe(Stream.runHead)),
      );
      yield* writeUsage(1, 1_000, 10);
      const frames = yield* Queue.unbounded<ThreadTokenCount>();
      yield* steps.subscribeTokens(tokenThreadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.strictEqual(yield* Queue.take(frames), 1_000);
      yield* writeUsage(2, 5_000, 30);
      assert.strictEqual(yield* Queue.take(frames), 5_000);
      yield* writeUsage(1, 2_000, 20);
      yield* writeUsage(2, 8_000, 40);
      assert.strictEqual(yield* Queue.take(frames), 8_000);
    }).pipe(Effect.provide(services)),
  );

  it.effect("streams an ACP thread's count from its provider thread's context usage", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sink = yield* EventSink.EventSinkV2;
      const acpThreadId = ThreadId.make("acp-token-thread");
      const writeContext = (usedTokens: number, ms: number) =>
        sink.write({
          events: [
            {
              id: EventId.make(`acp-context-${ms}`),
              type: "provider-thread.updated",
              threadId: acpThreadId,
              driver,
              providerInstanceId,
              occurredAt: at(ms),
              payload: {
                id: ProviderThreadId.make("acp-provider-thread"),
                driver,
                providerInstanceId,
                providerSessionId: null,
                appThreadId: acpThreadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "active",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                pendingBackgroundTasks: [],
                contextUsage: { usedTokens, maxTokens: 1_000_000 },
                nativeMetadata: null,
                goal: null,
                createdAt: at(1),
                updatedAt: at(ms),
              },
            },
          ],
        });
      yield* createThread(acpThreadId);
      yield* writeContext(3_000, 10);
      const frames = yield* Queue.unbounded<ThreadTokenCount>();
      yield* steps.subscribeTokens(acpThreadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.isNull(yield* Queue.take(frames));
      assert.strictEqual(yield* Queue.take(frames), 3_000);
      yield* writeContext(9_000, 20);
      assert.strictEqual(yield* Queue.take(frames), 9_000);
    }).pipe(Effect.provide(services)),
  );

  it.effect("streams an Antigravity child's count from its subagent record", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sink = yield* EventSink.EventSinkV2;
      const parentThreadId = ThreadId.make("antigravity-parent");
      const childThreadId = ThreadId.make("thread:subagent:antigravity-child");
      const antigravity = ProviderDriverKind.make("antigravity");
      const antigravityInstance = ProviderInstanceId.make("antigravity");
      const writeChild = (usedTokens: number, updatedAt: number) => {
        const nodeId = NodeId.make("antigravity-child-node");
        return sink.write({
          events: [
            {
              id: EventId.make(`antigravity-child-${updatedAt}`),
              type: "subagent.updated",
              threadId: parentThreadId,
              nodeId,
              driver: antigravity,
              providerInstanceId: antigravityInstance,
              occurredAt: at(updatedAt),
              payload: {
                id: nodeId,
                threadId: parentThreadId,
                runId: null,
                parentNodeId: NodeId.make("antigravity-root"),
                origin: "provider_native",
                createdBy: "agent",
                driver: antigravity,
                providerInstanceId: antigravityInstance,
                providerThreadId: null,
                childThreadId,
                nativeTaskRef: null,
                prompt: "Investigate",
                title: "Researcher",
                model: null,
                status: "running",
                result: null,
                startedAt: at(1),
                completedAt: null,
                updatedAt: at(updatedAt),
                usedTokens,
              },
            },
          ],
        });
      };
      yield* createThread(parentThreadId);
      yield* writeChild(1_000, 10);
      const frames = yield* Queue.unbounded<ThreadTokenCount>();
      yield* steps.subscribeTokens(childThreadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.isNull(yield* Queue.take(frames));
      assert.strictEqual(yield* Queue.take(frames), 1_000);
      yield* writeChild(4_000, 20);
      assert.strictEqual(yield* Queue.take(frames), 4_000);
    }).pipe(Effect.provide(services)),
  );

  it.effect("records a failed end in history", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sql = yield* SqlClient.SqlClient;
      const failingThreadId = ThreadId.make("failing-command-step-thread");
      yield* createThread(failingThreadId);
      yield* writeCommand("failing-command", 1, 20, undefined, failingThreadId);
      yield* steps.emit(failingThreadId, { type: "start", id: "build", ts: 30 });
      yield* steps.emit(failingThreadId, { type: "end", id: "build", ts: 40, status: "failed" });
      assert.deepEqual(
        yield* sql`SELECT status FROM fork_command_step_history WHERE id = 'build'`,
        [{ status: "failed" }],
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("accepts only valid step events for the thread authorized by the bearer", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const registry = yield* McpSessionRegistry.__testing.make({ now: () => 1 }).pipe(
        Effect.provide(
          Layer.mergeAll(
            NodeCrypto.layer,
            Layer.succeed(
              HttpServer.HttpServer,
              HttpServer.make({
                address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 43123),
                serve: () => Effect.die("The Web handler does not listen on a socket"),
              }),
            ),
            Layer.succeed(ServerEnvironment.ServerEnvironment, {
              getEnvironmentId: Effect.succeed(EnvironmentId.make("command-step-test")),
              getDescriptor: Effect.die("Registry only needs the environment ID"),
            }),
          ),
        ),
      );
      const { handler } = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(
            CommandStepHttp.layer.pipe(
              Layer.provide(Layer.succeed(CommandSteps, steps)),
              Layer.provideMerge(Layer.succeed(McpSessionRegistry.McpSessionRegistry, registry)),
              Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-step-http-" })),
              Layer.provide(NodeServices.layer),
            ),
            { disableLogger: true },
          ),
        ),
        ({ dispose }) => Effect.promise(dispose),
      );
      const routeThreadId = ThreadId.make("route-command-step-thread");
      const otherThreadId = ThreadId.make("other-command-step-thread");
      yield* createThread(routeThreadId);
      yield* createThread(otherThreadId);
      yield* writeCommand("route-command", 1, 20, undefined, routeThreadId);
      yield* writeCommand("other-route-command", 1, 20, undefined, otherThreadId);
      const { config } = yield* registry.issue({ threadId: routeThreadId, providerInstanceId });
      const post = (body: string, authorization?: string) =>
        Effect.promise(() =>
          handler(
            new Request(new URL(commandStepRoute, config.endpoint), {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...(authorization === undefined ? {} : { authorization }),
              },
              body,
            }),
          ),
        );
      const running = (id: ThreadId) =>
        steps.subscribe(id).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const start = { type: "start", id: "build", ts: 30 };

      for (const authorization of [undefined, "Bearer wrong", config.authorizationHeader]) {
        assert.strictEqual((yield* post(JSON.stringify(start), authorization)).status, 401);
        assert.deepEqual(yield* running(routeThreadId), []);
      }

      const bearer = config.commandStepAuthorizationHeader;
      assert.isDefined(bearer);
      yield* steps.emit(otherThreadId, { ...start, type: "start", ts: 25 });
      assert.strictEqual(
        (yield* post(JSON.stringify({ ...start, threadId: otherThreadId }), bearer)).status,
        204,
      );
      const active = [{ id: "build", startedAt: 30 }];
      const otherActive = [{ id: "build", startedAt: 25 }];
      assert.deepEqual(yield* running(routeThreadId), active);
      assert.deepEqual(yield* running(otherThreadId), otherActive);

      for (const body of [
        ...["Build", "", "a".repeat(65), "bad/id"].map((id) => JSON.stringify({ ...start, id })),
        "{",
        JSON.stringify({ ...start, type: "unknown", ts: 35 }),
      ]) {
        assert.strictEqual((yield* post(body, bearer)).status, 204);
        assert.deepEqual(yield* running(routeThreadId), active);
        assert.deepEqual(yield* running(otherThreadId), otherActive);
      }

      const end = { type: "end", id: "build", ts: 40, threadId: otherThreadId };
      assert.strictEqual((yield* post(JSON.stringify(end), bearer)).status, 204);
      assert.deepEqual(yield* running(routeThreadId), []);
      assert.deepEqual(yield* running(otherThreadId), otherActive);
    }).pipe(Effect.provide(services)),
  );
});
