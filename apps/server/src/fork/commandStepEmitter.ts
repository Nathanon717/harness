export async function emitCommandStep(args: readonly string[], environment: NodeJS.ProcessEnv) {
  const { T3_STEP_URL: url, T3_STEP_AUTH: authorization } = environment;
  const [type, id, flag] = args;
  if (!url || !authorization || id === undefined || !/^[a-z0-9._-]{1,64}$/.test(id)) return;
  if (type !== "start" && type !== "end") return;
  const failed = type === "end" && flag === "--fail";
  if (args.length !== (failed ? 3 : 2)) return;

  try {
    // oxlint-disable-next-line effecttsgo/global-fetch -- The emitter runs before the CLI runtime.
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(250),
      body: JSON.stringify({
        id,
        type,
        ...(type === "end" ? { status: failed ? "failed" : "ok" } : {}),
        // oxlint-disable-next-line effecttsgo/global-date -- This standalone CLI timestamps at emission.
        ts: Date.now(),
      }),
    });
    await response.body?.cancel();
  } catch {
    // A reporter must leave the exit status and output of the enclosing command alone.
  }
}
