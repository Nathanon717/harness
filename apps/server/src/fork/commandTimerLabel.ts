export function commandTimerLabel(description: string | undefined) {
  const label = description
    ?.slice(0, 256)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trim();
  return label ? { commandTimerLabel: label } : {};
}
