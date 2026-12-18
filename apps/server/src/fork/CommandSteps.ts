import type { RunningCommandSteps, ThreadTokenCount, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  yield* sql`DROP TABLE IF EXISTS fork_command_step_history`;

  return {
    subscribe: () => Stream.succeed([]),
    subscribeTokens: makeThreadTokens(sql, sink),
  } satisfies CommandStepsShape;
});

export const layer = Layer.effect(CommandSteps, make);
