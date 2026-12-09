import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";

import { useFormattingLocale } from "../i18n/I18nProvider";
import { formatContextWindowTokens } from "../lib/contextWindow";

export function ContextWindowIndicator({
  snapshot,
}: {
  readonly snapshot: ContextWindowSnapshot | null;
}) {
  const formattingLocale = useFormattingLocale();
  const value =
    snapshot === null ? "–" : formatContextWindowTokens(snapshot.usedTokens, formattingLocale);
  return (
    <div className="px-3 pb-1 text-right font-mono text-muted-foreground text-xs tabular-nums">
      ctx {value}
    </div>
  );
}
