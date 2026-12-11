import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "../baseSchemas.ts";

/** An FCM registration token the server sends agent alerts to, with no T3 Connect relay. */
export const PushDeviceInput = Schema.Struct({
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
});
export type PushDeviceInput = typeof PushDeviceInput.Type;

export class PushDeviceStoreError extends Schema.TaggedError<PushDeviceStoreError>()(
  "PushDeviceStoreError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not update this server's push device list.";
  }
}
