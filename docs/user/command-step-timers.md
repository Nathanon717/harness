# Command step timers

When a project script announces a step, T3 Code shows a live timer such as `build 0:23` above the thread composer. The timer disappears when the step ends or its shell command finishes. This works in Claude Code and Codex threads on web, desktop, and the React Native mobile app.

Add these calls to the project's scripts or test hooks so they run every time the project runs that step.

- `t3-emit start <id>` starts a timer.
- `t3-emit end <id> [--fail]` stops it. Pass `--fail` when the step exits unsuccessfully.

Use 1–64 lowercase letters, digits, dots, underscores, or hyphens for the ID. Use the same ID at the start and end.

Steps attach to the most recently started command still running in the thread. If the thread runs shell commands concurrently, a timer can disappear when a different command finishes.

## Package script

This `package.json` example uses a POSIX shell and preserves the build's exit status.

```json
{
  "scripts": {
    "build": "tsc",
    "build:timed": "if command -v t3-emit >/dev/null 2>&1; then t3-emit start build; fi; npm run build; result=$?; if command -v t3-emit >/dev/null 2>&1; then if [ \"$result\" -eq 0 ]; then t3-emit end build; else t3-emit end build --fail; fi; fi; exit \"$result\""
  }
}
```

## Test setup and teardown

Register a start in your suite's setup and an end in its teardown. For example, in a Vitest suite:

```ts
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll } from "vitest";

beforeAll(() => {
  spawnSync("t3-emit start tests", { shell: true, stdio: "ignore" });
});

afterAll(() => {
  spawnSync("t3-emit end tests", { shell: true, stdio: "ignore" });
});
```

`t3-emit` does nothing outside T3 Code. The examples also handle shells where the shim is absent from `PATH`.
