import * as Schema from "effect/Schema";

export const CommandStepId = Schema.String.check(Schema.isPattern(/^[a-z0-9._-]{1,64}$/));
export const CommandStepTimestamp = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const RunningCommandSteps = Schema.Array(
  Schema.Struct({ id: CommandStepId, startedAt: CommandStepTimestamp }),
);
export type RunningCommandSteps = typeof RunningCommandSteps.Type;
