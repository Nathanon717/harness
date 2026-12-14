import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useNowSecond } from "../hooks/useNowSecond";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { formatContextWindowTokens } from "../lib/contextWindow";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";

export function ContextWindowIndicator({
  snapshot,
  threadRef,
}: {
  readonly snapshot: ContextWindowSnapshot | null;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const formattingLocale = useFormattingLocale();
  const { data: steps } = useEnvironmentQuery(
    threadRef === null
      ? null
      : orchestrationEnvironment.v2.commandSteps({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
  );
  const hasSteps = threadRef !== null && steps != null && steps.length > 0;
  if (snapshot === null && !hasSteps) return null;
  return (
    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 px-3 pb-1 text-muted-foreground text-xs tabular-nums">
      {hasSteps && <CommandStepTimers environmentId={threadRef.environmentId} steps={steps} />}
      {snapshot !== null && (
        <span>ctx {formatContextWindowTokens(snapshot.usedTokens, formattingLocale)}</span>
      )}
    </div>
  );
}

function CommandStepTimers({
  environmentId,
  steps,
}: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly steps: ReadonlyArray<{ readonly id: string; readonly startedAt: number }>;
}) {
  const now = toServerClock(environmentId, useNowSecond());
  return steps.map(({ id, startedAt }) => {
    const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    return (
      <span key={id} className="min-w-0 wrap-anywhere">
        {id} {elapsed}
      </span>
    );
  });
}
