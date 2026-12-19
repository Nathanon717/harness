import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { RunningCommandSteps, ScopedThreadRef } from "@t3tools/contracts";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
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
    <div className="flex min-w-0 justify-end gap-x-3 overflow-hidden px-3 pb-1 text-muted-foreground text-xs tabular-nums empty:hidden">
      {hasSteps && <CommandStepTimers environmentId={threadRef.environmentId} steps={steps} />}
      {snapshot !== null && (
        <span className="shrink-0">
          ctx {formatContextWindowTokens(snapshot.usedTokens, formattingLocale)}
        </span>
      )}
    </div>
  );
}

function CommandStepTimers({
  environmentId,
  steps,
}: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly steps: RunningCommandSteps;
}) {
  const now = toServerClock(environmentId, useNowSecond());
  return steps.map(({ id, label, startedAt }) => {
    const seconds = Math.floor((now - startedAt) / 1000);
    if (seconds < 15) return null;
    const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    return (
      <Tooltip key={id}>
        <TooltipTrigger render={<span className="flex min-w-0 gap-1" />}>
          <span className="truncate">{label}</span>
          <span className="shrink-0">{elapsed}</span>
        </TooltipTrigger>
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>
    );
  });
}
