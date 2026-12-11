import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { useLocale } from "gt-react-native";

import { AppText as Text } from "../components/ui/AppText";
import {
  useSelectedThreadProjection,
  useSelectedThreadVisibleTurnItems,
} from "../state/use-thread-detail";

function formatTokens(value: number, locale: string): string {
  const fraction = (n: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false }).format(n);
  if (value < 1_000) return `${Math.round(value)}`;
  if (value < 10_000) return `${fraction(Math.round(value / 100) / 10)}k`;
  if (value < 999_500) return `${Math.round(value / 1_000)}k`;
  return `${fraction(Math.round(value / 100_000) / 10)}m`;
}

export function ContextWindowIndicator() {
  const locale = useLocale();
  const projection = useSelectedThreadProjection()?.projection ?? null;
  const visibleTurnItems = useSelectedThreadVisibleTurnItems();
  const providerThread =
    projection?.providerThreads.find(
      (thread) => thread.id === projection.thread.activeProviderThreadId,
    ) ?? null;
  const snapshot =
    projection === null
      ? null
      : deriveLatestContextWindowSnapshot(
          visibleTurnItems,
          latestProviderTurnTokenUsage(keptProviderTurns(projection), projection, providerThread),
          providerThread,
        );
  if (snapshot === null) return null;
  return (
    <Text className="px-3 pb-1 text-right font-mono text-xs tabular-nums text-foreground-muted">
      ctx {formatTokens(snapshot.usedTokens, locale)}
    </Text>
  );
}
