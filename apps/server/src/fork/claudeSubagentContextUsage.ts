import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
  ProviderDriverKind,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type * as DateTime from "effect/DateTime";

/**
 * A Claude subagent's child thread has no provider turn of its own, so its context size never
 * reached the composer. Each subagent reply upserts one settled provider turn on the child thread
 * carrying that reply's usage. It is settled so it never holds the parent run open.
 */
export function claudeSubagentContextUsageEvent(input: {
  readonly driver: ProviderDriverKind;
  readonly providerTurnId: ProviderTurnId;
  readonly childThreadId: ThreadId;
  readonly childRootNodeId: OrchestrationV2ProviderTurn["nodeId"];
  readonly providerThreadId: ProviderThreadId;
  readonly startedAt: DateTime.Utc | null;
  readonly now: DateTime.Utc;
  readonly tokenUsage: OrchestrationV2ProviderTurnTokenUsage;
}): ProviderAdapter.ProviderAdapterV2Event {
  return {
    type: "provider_turn.updated",
    driver: input.driver,
    threadId: input.childThreadId,
    providerTurn: {
      id: input.providerTurnId,
      providerThreadId: input.providerThreadId,
      nodeId: input.childRootNodeId,
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed",
      startedAt: input.startedAt ?? input.now,
      completedAt: input.now,
      tokenUsage: input.tokenUsage,
    },
  };
}
