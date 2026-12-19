import * as Schema from "effect/Schema";

import { TurnItemId } from "../baseSchemas.ts";

export const CommandStepId = TurnItemId;
export const CommandStepTimestamp = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const RunningCommandSteps = Schema.Array(
  Schema.Struct({ id: CommandStepId, label: Schema.String, startedAt: CommandStepTimestamp }),
);
export type RunningCommandSteps = typeof RunningCommandSteps.Type;
