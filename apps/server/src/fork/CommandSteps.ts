import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type RunningCommandSteps,
  type ThreadTokenCount,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import { makeThreadTokens } from "./threadTokens.ts";

type StepResult = "ok" | "failed";
type StepStatus = StepResult | "interrupted";
type StepEvent = { readonly id: string; readonly ts: number } & (
  | { readonly type: "start" }
  | { readonly type: "end"; readonly status?: StepResult | undefined }
);

interface RunningStep {
  readonly id: string;
  readonly startedAt: number;
  readonly itemId: TurnItemId;
  readonly project: ProjectId;
}

interface CommandStepsShape {
  readonly emit: (threadId: ThreadId, event: StepEvent) => Effect.Effect<void>;
  readonly subscribe: (threadId: ThreadId) => Stream.Stream<RunningCommandSteps>;
  readonly subscribeTokens: (threadId: ThreadId) => Stream.Stream<ThreadTokenCount>;
}

export class CommandSteps extends Context.Service<CommandSteps, CommandStepsShape>()(
  "t3/fork/CommandSteps",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_command_step_history (
      project TEXT NOT NULL,
      id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      status TEXT NOT NULL
    )
  `;
  // A background shell's command item settles at once; its roster entry outlives it.
  const backgroundCommandItems = (threadId: ThreadId) => sql`
    SELECT json_extract(task.value, '$.itemId')
    FROM orchestration_v2_projection_provider_threads provider_thread,
         json_each(provider_thread.payload_json, '$.pendingBackgroundTasks') task
    WHERE provider_thread.thread_id = ${threadId}
      AND json_extract(task.value, '$.kind') = 'command'
  `;
  const lane = yield* Semaphore.make(1);
  const running = new Map<ThreadId, ReadonlyArray<RunningStep>>();
  const subscribers = new Map<ThreadId, Set<Queue.Queue<RunningCommandSteps>>>();

  const snapshot = (steps: ReadonlyArray<RunningStep>): RunningCommandSteps =>
    steps.map(({ id, startedAt }) => ({ id, startedAt }));
  const setRunning = Effect.fnUntraced(function* (
    threadId: ThreadId,
    steps: ReadonlyArray<RunningStep>,
  ) {
    if (steps.length === 0) running.delete(threadId);
    else running.set(threadId, steps);
    const queues = subscribers.get(threadId);
    if (queues === undefined) return;
    const value = snapshot(steps);
    yield* Effect.forEach([...queues], (queue) => Queue.offer(queue, value), { discard: true });
  });

  const subscribe: CommandStepsShape["subscribe"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.sliding<RunningCommandSteps>(32);
        const initial = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const queues = subscribers.get(threadId) ?? new Set();
            queues.add(queue);
            subscribers.set(threadId, queues);
            return snapshot(running.get(threadId) ?? []);
          }),
          () =>
            Effect.sync(() => {
              const queues = subscribers.get(threadId);
              queues?.delete(queue);
              if (queues?.size === 0) subscribers.delete(threadId);
            }),
        );
        return Stream.concat(Stream.succeed(initial), Stream.fromQueue(queue));
      }),
    );

  const finish = Effect.fn("CommandSteps.finish")(function* (
    threadId: ThreadId,
    matches: (step: RunningStep) => boolean,
    finishedAt: number,
    status: StepStatus,
  ) {
    const steps = running.get(threadId);
    if (steps === undefined) return;
    const finished = steps.filter(matches);
    if (finished.length === 0) return;

    yield* sql
      .withTransaction(
        Effect.forEach(
          finished,
          (step) => sql`
          INSERT INTO fork_command_step_history (project, id, started_at, duration_ms, status)
          VALUES (${step.project}, ${step.id}, ${step.startedAt},
                  ${Math.max(0, finishedAt - step.startedAt)}, ${status})
        `,
          { discard: true },
        ),
      )
      .pipe(
        Effect.catch((cause) => Effect.logError("Could not save command step history", { cause })),
      );
    yield* setRunning(
      threadId,
      steps.filter((step) => !finished.includes(step)),
    );
  });

  const emit = Effect.fn("CommandSteps.emit")(
    function* (threadId: ThreadId, event: StepEvent) {
      if (event.type === "end") {
        yield* finish(threadId, (step) => step.id === event.id, event.ts, event.status ?? "ok");
        return;
      }

      const [command] = yield* sql<{ readonly itemId: TurnItemId; readonly project: ProjectId }>`
      SELECT item.turn_item_id AS itemId, thread.project_id AS project
      FROM orchestration_v2_projection_turn_items item
      JOIN orchestration_v2_projection_threads thread ON thread.thread_id = item.thread_id
      WHERE item.thread_id = ${threadId}
        AND item.type = 'command_execution'
        AND (item.status = 'running' OR item.turn_item_id IN (${backgroundCommandItems(threadId)}))
      ORDER BY item.status = 'running' DESC,
               json_extract(item.payload_json, '$.startedAt') DESC, item.ordinal DESC
      LIMIT 1
    `;
      if (command === undefined) return;
      yield* setRunning(threadId, [
        ...(running.get(threadId) ?? []).filter((step) => step.id !== event.id),
        { ...command, id: event.id, startedAt: event.ts },
      ]);
    },
    lane.withPermit,
    (effect) =>
      effect.pipe(
        Effect.uninterruptible,
        Effect.catch((cause) => Effect.logError("Could not apply command step event", { cause })),
      ),
  );

  const release = (threadId: ThreadId | null, finishedAt: number) =>
    threadId === null || !running.has(threadId)
      ? Effect.void
      : lane.withPermit(
          Effect.gen(function* () {
            const held = yield* sql<{ readonly itemId: TurnItemId }>`
              SELECT turn_item_id AS itemId
              FROM orchestration_v2_projection_turn_items
              WHERE thread_id = ${threadId} AND type = 'command_execution' AND status = 'running'
              UNION ${backgroundCommandItems(threadId)}
            `;
            const heldIds = new Set(held.map((row) => row.itemId));
            yield* finish(threadId, (step) => !heldIds.has(step.itemId), finishedAt, "interrupted");
          }),
        );

  const settle = (item: OrchestrationV2TurnItem) =>
    item.type === "command_execution" && !isOrchestrationV2WorkActive(item.status)
      ? release(item.threadId, DateTime.toEpochMillis(item.completedAt ?? item.updatedAt))
      : Effect.void;

  const afterSequence = yield* sink.latestSequence({});
  yield* Stream.merge(
    sink.stream({ afterSequence, eventType: "turn-item.updated" }),
    sink.stream({ afterSequence, eventType: "provider-thread.updated" }),
  ).pipe(
    Stream.runForEach(({ event }) =>
      event.type === "turn-item.updated"
        ? settle(event.payload)
        : event.type === "provider-thread.updated"
          ? release(event.payload.appThreadId, DateTime.toEpochMillis(event.occurredAt))
          : Effect.void,
    ),
    Effect.catch((cause) =>
      Effect.logError("Could not follow command item settlements", { cause }),
    ),
    Effect.forkScoped,
  );

  return {
    emit,
    subscribe,
    subscribeTokens: makeThreadTokens(sql, sink),
  } satisfies CommandStepsShape;
});

export const layer = Layer.effect(CommandSteps, make);
