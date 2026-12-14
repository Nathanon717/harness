import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";

import { AppText as Text } from "../components/ui/AppText";

import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";
import { formatTokens } from "./ContextWindowIndicator";

function useSubagentTokens(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const locale = useLocale();
  const { data } = useEnvironmentQuery(
    threadId === null
      ? null
      : orchestrationEnvironment.v2.threadTokens({ environmentId, input: { threadId } }),
  );
  return data == null ? null : formatTokens(data, locale);
}

/**
 * A subagent's token count in place of its status label, inside the label's own Text so it
 * keeps that color.
 */
export function SubagentTokens(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly fallback: string;
}) {
  return <>{useSubagentTokens(props.environmentId, props.threadId) ?? props.fallback}</>;
}

/** A subagent's token count and a dot before the timer after it, or nothing before the first count. */
export function SubagentTokensLabel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly className: string;
}) {
  const tokens = useSubagentTokens(props.environmentId, props.threadId);
  return tokens === null ? null : (
    <>
      <Text className={props.className}>{tokens}</Text>
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="text-xs text-foreground-muted"
      >
        ·
      </Text>
    </>
  );
}
