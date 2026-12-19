import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { useLocale } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useVisibleSecondClock } from "../features/threads/use-visible-second-clock";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";
import {
  useSelectedThreadProjection,
  useSelectedThreadVisibleTurnItems,
} from "../state/use-thread-detail";
import { useThreadSelection } from "../state/use-thread-selection";

export function formatTokens(value: number, locale: string): string {
  const fraction = (n: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false }).format(n);
  if (value < 1_000) return `${Math.round(value)}`;
  if (value < 10_000) return `${fraction(Math.round(value / 100) / 10)}k`;
  if (value < 999_500) return `${Math.round(value / 1_000)}k`;
  return `${fraction(Math.round(value / 100_000) / 10)}m`;
}

export function ContextWindowIndicator() {
  const locale = useLocale();
  const { selectedThreadDetailRef } = useThreadSelection();
  const projection = useSelectedThreadProjection()?.projection ?? null;
  const visibleTurnItems = useSelectedThreadVisibleTurnItems();
  const { data: steps } = useEnvironmentQuery(
    selectedThreadDetailRef === null
      ? null
      : orchestrationEnvironment.v2.commandSteps({
          environmentId: selectedThreadDetailRef.environmentId,
          input: { threadId: selectedThreadDetailRef.threadId },
        }),
  );
  const hasSteps = selectedThreadDetailRef !== null && steps != null && steps.length > 0;
  const now = useVisibleSecondClock(hasSteps);
  const serverNow = hasSteps ? toServerClock(selectedThreadDetailRef.environmentId, now) : 0;
  const visibleSteps = hasSteps
    ? steps.filter(({ startedAt }) => serverNow - startedAt >= 15_000)
    : [];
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
  if (snapshot === null && visibleSteps.length === 0) return null;
  return (
    <View className="flex-row justify-end gap-x-3 overflow-hidden px-3 pb-1">
      {visibleSteps.map(({ id, label, startedAt }) => {
        const seconds = Math.floor((serverNow - startedAt) / 1000);
        const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
        return (
          <View key={id} className="min-w-0 shrink flex-row gap-x-1">
            <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
              {label}
            </Text>
            <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
          </View>
        );
      })}
      {snapshot !== null && (
        <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
          ctx {formatTokens(snapshot.usedTokens, locale)}
        </Text>
      )}
    </View>
  );
}
