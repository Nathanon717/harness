import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ServerConfig } from "../config.ts";
import { commandStepBinDirectory } from "./commandStepEnvironment.ts";

const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
const cmdQuote = (value: string) => '"' + value.replaceAll("%", "%%") + '"';

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { stateDir, baseDir, devUrl } = yield* ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const executable = yield* HostProcess.ExecutablePath;
    const entry = (yield* HostProcess.Arguments)[1];
    const isStandalone = yield* HostProcess.IsExecutable;
    const windows = yield* HostProcess.isWindows;
    const { ELECTRON_RUN_AS_NODE: electron } = yield* HostProcess.Environment;
    if (!isStandalone && entry === undefined) return;

    const directory = commandStepBinDirectory(stateDir);
    const runtime = isStandalone || entry === undefined ? [executable] : [executable, entry];
    const shellRuntime = runtime.map((arg) =>
      shellQuote(windows ? arg.replaceAll("\\", "/") : arg),
    );
    const cmdRuntime = runtime.map(cmdQuote);
    const shell = [
      "#!/bin/sh",
      '[ -n "${T3_STEP_URL-}" ] && [ -n "${T3_STEP_AUTH-}" ] || exit 0',
      // Inside WSL the runtime path below is a Windows path, so hand off to the .cmd shim.
      ...(windows
        ? [
            'if [ -n "${WSL_DISTRO_NAME-}" ]; then cmd.exe /d /c "$(wslpath -w "$0.cmd")" "$@" >/dev/null 2>&1 </dev/null; exit 0; fi',
          ]
        : []),
      ...(electron === "1" ? ["export ELECTRON_RUN_AS_NODE=1"] : []),
      `${shellRuntime.join(" ")} __t3-emit "$@" >/dev/null 2>&1`,
      "exit 0",
      "",
    ].join("\n");
    const cmd = [
      "@echo off",
      "setlocal DisableDelayedExpansion",
      "if not defined T3_STEP_URL exit /b 0",
      "if not defined T3_STEP_AUTH exit /b 0",
      ...(electron === "1" ? ['set "ELECTRON_RUN_AS_NODE=1"'] : []),
      `${cmdRuntime.join(" ")} __t3-emit %* >nul 2>nul`,
      "exit /b 0",
      "",
    ].join("\r\n");

    const install = Effect.fn(function* (target: string) {
      for (const [name, content] of [
        ["t3-emit", shell],
        ...(windows ? [["t3-emit.cmd", cmd]] : []),
      ] as const) {
        const file = path.join(target, name);
        if ((yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""))) === content)
          continue;
        const temp = yield* fs.makeTempFile({ directory: target, prefix: ".t3-emit-" });
        yield* fs
          .writeFileString(temp, content)
          .pipe(
            Effect.andThen(fs.chmod(temp, 0o755)),
            Effect.andThen(fs.rename(temp, file)),
            Effect.ensuring(fs.remove(temp, { force: true }).pipe(Effect.ignore)),
          );
      }
    });

    yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
    yield* install(directory);
    // Beside the desktop's `t3` launcher, which is on PATH, so project scripts can call
    // `t3-emit` in any terminal; outside T3 Code the shim exits 0 before starting anything.
    // Dev servers skip it: they must not write into the installed app's home.
    const launcherDirectory = path.join(baseDir, "bin");
    if (devUrl === undefined && (yield* fs.exists(launcherDirectory))) {
      yield* install(launcherDirectory);
    }
  }).pipe(Effect.catch((cause) => Effect.logWarning("could not install t3-emit shims", { cause }))),
);
