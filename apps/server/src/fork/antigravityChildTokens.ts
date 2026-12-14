/**
 * Tokens in an Antigravity child's context: its newest `PLANNER_RESPONSE` transcript step's
 * input, cache-read and output tokens. Antigravity reports child usage nowhere else.
 */
export function latestAntigravityContextTokens(contents: string): number | undefined {
  const lines = contents.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (!line.includes('"PLANNER_RESPONSE"')) continue;
    let step: unknown;
    try {
      step = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof step !== "object" || step === null) continue;
    const { type, input_tokens, cache_read_tokens, output_tokens } = step as Record<
      string,
      unknown
    >;
    if (type !== "PLANNER_RESPONSE") continue;
    const counts = [input_tokens, cache_read_tokens, output_tokens].filter(
      (count): count is number => typeof count === "number" && Number.isFinite(count) && count >= 0,
    );
    if (counts.length > 0) return Math.round(counts.reduce((sum, count) => sum + count, 0));
  }
  return undefined;
}

/** A batch's children share one subagent record, so it shows their combined count. */
export function sumAntigravityChildTokens(
  children: ReadonlyArray<{ readonly usedTokens: number | undefined }>,
): number | undefined {
  const counts = children.flatMap((child) => child.usedTokens ?? []);
  return counts.length === 0 ? undefined : counts.reduce((sum, count) => sum + count, 0);
}
