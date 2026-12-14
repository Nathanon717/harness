import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { useFormattingLocale } from "../i18n/I18nProvider";
import { formatContextWindowTokens } from "../lib/contextWindow";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";

/**
 * A subagent's token count and the dot that separates it from the duration after it, or
 * nothing before the first count. `inline` renders text for a container that is not flex.
 */
export function SubagentTokens(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly inline?: boolean;
}) {
  const locale = useFormattingLocale();
  const { data } = useEnvironmentQuery(
    props.threadId === null
      ? null
      : orchestrationEnvironment.v2.threadTokens({
          environmentId: props.environmentId,
          input: { threadId: props.threadId },
        }),
  );
  if (data == null) return null;
  const tokens = formatContextWindowTokens(data, locale);
  return props.inline ? (
    <>
      {tokens} <span aria-hidden="true">·</span>{" "}
    </>
  ) : (
    <>
      <span className="tabular-nums">{tokens}</span>
      <span aria-hidden="true">·</span>
    </>
  );
}
