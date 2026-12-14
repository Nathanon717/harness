# Command step timers

When a project script announces a step, T3 Code shows a live timer such as `build 0:23` above the thread composer. The timer disappears when the step ends or its shell command finishes. This works in Claude Code, Codex, and Antigravity threads on web, desktop, and the React Native mobile app.

In Antigravity, the command needs network access to the local T3 Code server. If Antigravity’s terminal sandbox blocks that connection, the timer appears only when the command runs with access to the server.

Add these calls to the project's scripts or test hooks so they run every time the project runs that step.

- `t3-emit start <id>` starts a timer.
- `t3-emit end <id> [--fail]` stops it. Pass `--fail` when the step exits unsuccessfully.

Use 1–64 lowercase letters, digits, dots, underscores, or hyphens for the ID. Use the same ID at the start and end.

Steps attach to the most recently started command still running in the thread. If none is running, a step started from a background shell (such as Claude Code's background Bash) attaches to that shell and lasts until the shell exits. If the thread runs shell commands concurrently, a timer can disappear when a different command finishes.

A step started by a provider's built-in subagent, such as Claude Code's Agent tool, usually gets no timer. Tasks delegated to their own T3 Code thread show timers in that thread.

On Windows, scripts that run inside WSL (for example `wsl make test`) can call `t3-emit` too. WSL picks it up from the Windows `PATH`, and the step is reported through Windows.

## Package script

If the build fails, its step closes as interrupted when the command finishes.

```json
{
  "scripts": {
    "build": "t3-emit start build && tsc && t3-emit end build"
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

T3 Code installs `t3-emit` next to its `t3` command, so scripts can call it in any terminal. Outside a T3 Code thread it does nothing and exits 0. On a machine without T3 Code the command is missing; in the Vitest example that is harmless, and in a package script it fails the script.
