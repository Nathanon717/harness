import {
  isOrchestrationV2WorkActive,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  type ProviderThreadId,
  type RunningCommandSteps,
  type ThreadTokenCount,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import { makeThreadTokens } from "./threadTokens.ts";

interface CommandStepsShape {
  readonly subscribe: (threadId: ThreadId) => Stream.Stream<RunningCommandSteps>;
  readonly subscribeTokens: (threadId: ThreadId) => Stream.Stream<ThreadTokenCount>;
}

export class CommandSteps extends Context.Service<CommandSteps, CommandStepsShape>()(
  "t3/fork/CommandSteps",
) {}

type RunningCommand = RunningCommandSteps[number];
type BackgroundCommand = RunningCommand & { readonly threadId: ThreadId };

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  yield* sql`DROP TABLE IF EXISTS fork_command_step_history`;
  const foreground = new Map<ThreadId, Map<TurnItemId, RunningCommand>>();
  const rosters = new Map<ProviderThreadId, Map<string, BackgroundCommand>>();
  const background = new Map<ThreadId, Map<ProviderThreadId, RunningCommandSteps>>();
  const subscribers = new Map<ThreadId, Set<Queue.Queue<RunningCommandSteps>>>();

  const snapshot = (threadId: ThreadId): RunningCommandSteps => {
    const commands = new Map(foreground.get(threadId));
    for (const roster of background.get(threadId)?.values() ?? []) {
      for (const command of roster) {
        if (!commands.has(command.id)) commands.set(command.id, command);
      }
    }
    return [...commands.values()];
  };

  const subscribe: CommandStepsShape["subscribe"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.sliding<RunningCommandSteps>(1);
        const initial = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const queues = subscribers.get(threadId) ?? new Set();
            queues.add(queue);
            subscribers.set(threadId, queues);
            return snapshot(threadId);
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
    ).pipe(
      Stream.changesWith(
        (a, b) =>
          a.length === b.length &&
          a.every(
            (command, index) =>
              command.id === b[index]?.id &&
              command.label === b[index].label &&
              command.startedAt === b[index].startedAt,
          ),
      ),
    );

  const updateForeground = (
    event: Extract<OrchestrationV2DomainEvent, { type: "turn-item.updated" }>,
  ) => {
    const item = event.payload;
    if (item.type !== "command_execution") return [];
    const commands = foreground.get(item.threadId);
    if (!isOrchestrationV2WorkActive(item.status)) {
      if (!commands?.delete(item.id)) return [];
      if (commands.size === 0) foreground.delete(item.threadId);
      return [item.threadId];
    }
    const previous = commands?.get(item.id);
    const startedAt =
      item.startedAt === null
        ? (previous?.startedAt ?? DateTime.toEpochMillis(event.occurredAt))
        : DateTime.toEpochMillis(item.startedAt);
    const label = item.commandTimerLabel ?? item.input;
    if (previous?.label === label && previous.startedAt === startedAt) return [];
    foreground.set(
      item.threadId,
      (commands ?? new Map()).set(item.id, { id: item.id, label, startedAt }),
    );
    return [item.threadId];
  };

  const updateRoster = (
    event: Extract<OrchestrationV2DomainEvent, { type: "provider-thread.updated" }>,
  ) => {
    const providerThread = event.payload;
    const previous = rosters.get(providerThread.id);
    const next = new Map<string, BackgroundCommand>();
    const byThread = new Map<ThreadId, RunningCommand[]>();
    for (const task of providerThread.pendingBackgroundTasks ?? []) {
      if (task.kind !== "command") continue;
      const old = previous?.get(task.taskId);
      // A child command can be listed on the root provider thread's roster.
      const threadId =
        task.sourceThreadId ??
        old?.threadId ??
        (task.parentTaskId === undefined ? providerThread.appThreadId : null);
      if (threadId === null) continue;
      const id = task.itemId ?? old?.id ?? TurnItemId.make(`${providerThread.id}:${task.taskId}`);
      const runningItem = foreground.get(threadId)?.get(id);
      const command = {
        threadId,
        id,
        label: task.description || runningItem?.label || task.command || old?.label || task.taskId,
        startedAt:
          runningItem?.startedAt ?? old?.startedAt ?? DateTime.toEpochMillis(event.occurredAt),
      };
      next.set(task.taskId, command);
      const commands = byThread.get(threadId) ?? [];
      commands.push({ id, label: command.label, startedAt: command.startedAt });
      byThread.set(threadId, commands);
    }

    if (next.size === 0) rosters.delete(providerThread.id);
    else rosters.set(providerThread.id, next);
    const changed = new Set([
      ...byThread.keys(),
      ...Array.from(previous?.values() ?? [], (command) => command.threadId),
    ]);
    for (const threadId of changed) {
      const threadRosters = background.get(threadId) ?? new Map();
      const commands = byThread.get(threadId);
      if (commands === undefined) threadRosters.delete(providerThread.id);
      else threadRosters.set(providerThread.id, commands);
      if (threadRosters.size === 0) background.delete(threadId);
      else background.set(threadId, threadRosters);
    }
    return changed;
  };

  const afterSequence = yield* sink.latestSequence({});
  // Follow one stream so a roster update and its command item's settlement stay in commit order.
  yield* sink.stream({ afterSequence }).pipe(
    Stream.runForEach(({ event }) => {
      const changed =
        event.type === "turn-item.updated"
          ? updateForeground(event)
          : event.type === "provider-thread.updated"
            ? updateRoster(event)
            : [];
      return Effect.forEach(
        changed,
        (threadId) => {
          const queues = subscribers.get(threadId);
          if (queues === undefined) return Effect.void;
          const commands = snapshot(threadId);
          return Effect.forEach(queues, (queue) => Queue.offer(queue, commands), { discard: true });
        },
        { discard: true },
      );
    }),
    Effect.catch((cause) => Effect.logError("Could not follow running commands", { cause })),
    Effect.forkScoped,
  );

  return {
    subscribe,
    subscribeTokens: makeThreadTokens(sql, sink),
  } satisfies CommandStepsShape;
});

export const layer = Layer.effect(CommandSteps, make);
