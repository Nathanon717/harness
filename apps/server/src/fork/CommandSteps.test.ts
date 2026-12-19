import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  type OrchestrationV2AppThread,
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
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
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

describe("CommandSteps", () => {
  it.effect("streams running commands and keeps a background shell in its owning thread", () =>
    Effect.gen(function* () {
      const steps = yield* CommandSteps;
      const sink = yield* EventSink.EventSinkV2;
      const childThreadId = ThreadId.make("command-child");
      const providerThreadId = ProviderThreadId.make("command-provider-thread");
      const foregroundId = TurnItemId.make("item:foreground");
      const backgroundId = TurnItemId.make("item:background");

      const writeCommand = (
        id: TurnItemId,
        owner: ThreadId,
        status: OrchestrationV2TurnItemStatus,
        startedAt: number,
        updatedAt: number,
        label?: string,
      ) =>
        sink.write({
          events: [
            {
              id: EventId.make(`${id}-${updatedAt}`),
              type: "turn-item.updated",
              threadId: owner,
              occurredAt: at(updatedAt),
              payload: {
                type: "command_execution",
                id,
                threadId: owner,
                providerThreadId,
                providerTurnId: null,
                runId: null,
                nodeId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status,
                title: "Work log title",
                input: "sleep 40",
                ...(label === undefined ? {} : { commandTimerLabel: label }),
                startedAt: at(startedAt),
                completedAt: status === "completed" ? at(updatedAt) : null,
                updatedAt: at(updatedAt),
              },
            },
          ],
        });
      const writeRoster = (
        pendingBackgroundTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
        ms: number,
      ) =>
        sink.write({
          events: [
            {
              id: EventId.make(`command-roster-${ms}`),
              type: "provider-thread.updated",
              threadId,
              driver,
              providerInstanceId,
              occurredAt: at(ms),
              payload: {
                id: providerThreadId,
                driver,
                providerInstanceId,
                providerSessionId: null,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "active",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                pendingBackgroundTasks,
                nativeMetadata: null,
                goal: null,
                createdAt: at(1),
                updatedAt: at(ms),
              },
            },
          ],
        });

      yield* createThread(threadId);
      yield* createThread(childThreadId);
      const parentFrames = yield* Queue.unbounded<RunningCommandSteps>();
      const childFrames = yield* Queue.unbounded<RunningCommandSteps>();
      yield* steps.subscribe(threadId).pipe(
        Stream.runForEach((frame) => Queue.offer(parentFrames, frame)),
        Effect.forkScoped,
      );
      yield* steps.subscribe(childThreadId).pipe(
        Stream.runForEach((frame) => Queue.offer(childFrames, frame)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(parentFrames), []);
      assert.deepEqual(yield* Queue.take(childFrames), []);

      yield* writeCommand(foregroundId, threadId, "running", 10, 10, "Wait for the build");
      assert.deepEqual(yield* Queue.take(parentFrames), [
        { id: foregroundId, startedAt: 10, label: "Wait for the build" },
      ]);
      const throughSequence = yield* sink.latestSequence({ threadId });
      const storedCommands = yield* sink
        .stream({ threadId, throughSequence, eventType: "turn-item.updated" })
        .pipe(Stream.runCollect);
      assert.deepInclude(storedCommands[0]?.event.payload, {
        commandTimerLabel: "Wait for the build",
      });
      yield* writeCommand(foregroundId, threadId, "completed", 10, 20, "Wait for the build");
      assert.deepEqual(yield* Queue.take(parentFrames), []);

      const backgroundTask = {
        kind: "command",
        taskId: "task-1",
        itemId: backgroundId,
        parentTaskId: "subagent-1",
        sourceThreadId: childThreadId,
        description: "Wait in the background",
      } as const;
      yield* writeCommand(backgroundId, childThreadId, "running", 30, 30);
      assert.deepEqual(yield* Queue.take(childFrames), [
        { id: backgroundId, startedAt: 30, label: "sleep 40" },
      ]);
      yield* writeRoster([backgroundTask], 40);
      yield* writeCommand(backgroundId, childThreadId, "completed", 30, 50);
      assert.deepEqual(yield* Queue.take(childFrames), [
        { id: backgroundId, startedAt: 30, label: "Wait in the background" },
      ]);
      assert.deepEqual(
        Option.getOrThrow(yield* steps.subscribe(threadId).pipe(Stream.runHead)),
        [],
      );

      yield* writeRoster([], 60);
      assert.deepEqual(yield* Queue.take(childFrames), []);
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
});
