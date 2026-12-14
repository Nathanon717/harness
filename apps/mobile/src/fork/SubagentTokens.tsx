import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";

import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";
import { formatTokens } from "./ContextWindowIndicator";

/**
 * A subagent's token count in place of its status label, inside the label's own Text so it
 * keeps that color.
 */
export function SubagentTokens(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly fallback: string;
}) {
  const locale = useLocale();
  const { data } = useEnvironmentQuery(
    props.threadId === null
      ? null
      : orchestrationEnvironment.v2.threadTokens({
          environmentId: props.environmentId,
          input: { threadId: props.threadId },
        }),
  );
  const tokens = data ?? null;
  return <>{tokens === null ? props.fallback : formatTokens(tokens, locale)}</>;
}
