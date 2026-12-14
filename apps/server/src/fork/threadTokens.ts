import type { ThreadId, ThreadTokenCount } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";

import type * as EventSink from "../orchestration-v2/EventSink.ts";

type Usage = { readonly usedTokens: number; readonly updatedAt: string };
type ChildUsage = {
  readonly parentThreadId: ThreadId;
  readonly usedTokens: number | null;
  readonly updatedAt: string;
};

/**
 * A thread's tokens in context as its latest provider turn reported them, then each update. A
 * native child with no provider turns (Antigravity) falls back to the count on its subagent record.
 */
export const makeThreadTokens =
  (sql: SqlClient.SqlClient, sink: EventSink.EventSinkV2["Service"]) =>
  (threadId: ThreadId): Stream.Stream<ThreadTokenCount> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const afterSequence = yield* sink.latestSequence({ threadId });
        const [stored] = yield* sql<Usage>`
          SELECT json_extract(payload_json, '$.tokenUsage.usedTokens') AS usedTokens,
                 json_extract(payload_json, '$.tokenUsage.updatedAt') AS updatedAt
          FROM orchestration_v2_projection_provider_turns
          WHERE thread_id = ${threadId} AND json_extract(payload_json, '$.tokenUsage') IS NOT NULL
          ORDER BY julianday(json_extract(payload_json, '$.tokenUsage.updatedAt')) DESC
          LIMIT 1
        `;
        const updates = sink
          .stream({ threadId, afterSequence, eventType: "provider-turn.updated", bounded: true })
          .pipe(
            Stream.map(({ event }) =>
              event.type === "provider-turn.updated" ? event.payload.tokenUsage : undefined,
            ),
            Stream.filter((usage): usage is Usage => usage !== undefined),
          );
        const childUpdates = yield* nativeChildUsage(sql, sink, threadId);
        // A late update to an older turn must not replace a newer count.
        return Stream.concat(
          Stream.succeed(stored ?? null),
          Stream.merge(updates, childUpdates),
        ).pipe(
          Stream.scan(
            (): Usage | null => null,
            (latest, usage) =>
              usage === null ||
              (latest !== null && Date.parse(usage.updatedAt) < Date.parse(latest.updatedAt))
                ? latest
                : usage,
          ),
          Stream.drop(1),
          Stream.map((usage) => usage?.usedTokens ?? null),
          Stream.changes,
        );
      }),
    ).pipe(Stream.ignore({ log: true }));

const nativeChildUsage = Effect.fn("ThreadTokens.nativeChildUsage")(function* (
  sql: SqlClient.SqlClient,
  sink: EventSink.EventSinkV2["Service"],
  threadId: ThreadId,
) {
  const [child] = yield* sql<ChildUsage>`
    SELECT thread_id AS parentThreadId,
           json_extract(payload_json, '$.usedTokens') AS usedTokens,
           updated_at AS updatedAt
    FROM orchestration_v2_projection_subagents
    WHERE child_thread_id = ${threadId} AND driver = 'antigravity'
    LIMIT 1
  `;
  if (child === undefined) return Stream.empty;
  const afterSequence = yield* sink.latestSequence({ threadId: child.parentThreadId });
  const stored: ReadonlyArray<Usage> =
    child.usedTokens === null ? [] : [{ usedTokens: child.usedTokens, updatedAt: child.updatedAt }];
  const live = sink
    .stream({
      threadId: child.parentThreadId,
      afterSequence,
      eventType: "subagent.updated",
      bounded: true,
    })
    .pipe(
      Stream.map(({ event }): Usage | undefined =>
        event.type === "subagent.updated" &&
        event.payload.childThreadId === threadId &&
        event.payload.usedTokens !== undefined
          ? {
              usedTokens: event.payload.usedTokens,
              updatedAt: DateTime.formatIso(event.payload.updatedAt),
            }
          : undefined,
      ),
      Stream.filter((usage): usage is Usage => usage !== undefined),
    );
  return Stream.concat(Stream.fromIterable(stored), live);
});
