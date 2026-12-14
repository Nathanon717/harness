import { assert, it } from "@effect/vitest";
import {
  EventId,
  type OrchestrationV2AppThread,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type RunningCommandSteps,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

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

const writeCommand = Effect.fnUntraced(function* (
  itemId: string,
  ordinal: number,
  startedAt: number,
  completedAt?: number,
) {
  const sink = yield* EventSink.EventSinkV2;
  const item: OrchestrationV2TurnItem = {
    id: TurnItemId.make(itemId),
    threadId,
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
        threadId,
        driver,
        providerInstanceId,
        occurredAt: item.updatedAt,
        payload: item,
      },
    ],
  });
});

it.layer(services)("CommandSteps", (it) => {
  it.effect("restarts steps, attaches to the newest running command and records completions", () =>
    Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      const steps = yield* CommandSteps;
      const sql = yield* SqlClient.SqlClient;
      const frames = yield* Queue.unbounded<RunningCommandSteps>();
      yield* steps.subscribe(threadId).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(frames), []);
      yield* sink.write({
        events: [
          {
            id: EventId.make("command-step-thread-created"),
            type: "thread.created",
            threadId,
            occurredAt: thread.createdAt,
            payload: thread,
          },
        ],
      });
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
    }),
  );
});
