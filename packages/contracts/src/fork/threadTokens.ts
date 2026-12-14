import * as Schema from "effect/Schema";

/** Tokens in a thread's context, or null before its provider reports any. */
export const ThreadTokenCount = Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
export type ThreadTokenCount = typeof ThreadTokenCount.Type;
