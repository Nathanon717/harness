# Test baseline

What fails, or was never run, at the fork's base revision `53ed3f092eda97592efb047460405ff4d209a1dd`, with no changes to tracked files. Check a failure against this list before treating it as a regression. How the runs were set up is in [setup.md](setup.md), and each machine's results are in [setup-pc.md](setup-pc.md) and [setup-laptop.md](setup-laptop.md).

## Summary

- Every Vitest suite, the CI-script tests, the Rust crates and both Android unit-test suites pass. The counts are in [setup-pc.md](setup-pc.md#results).
- Web E2E: 367 of 381 scenarios pass. 14 fail on every run (listed below), and 4 more pass only on some runs.
- Not run: the 8 iOS E2E scenarios, native iOS tests, Android app E2E and model evals.

## Web E2E: fails on every run (14)

CI doesn't run scenarios (`.github/workflows` never calls `vp run scenarios`). Upstream hadn't touched any of these files in the 423 commits after the base revision, up to `upstream/main` at `596f4999d3`.

**Out of date at this revision (9).** The app changed on purpose after the scenario was written:

- **Image compression (4).** `discarded-thread-draft-stays-discarded`, `enter-during-image-compression-sends-after`, `overlapping-image-pastes-keep-order`, `stopped-question-keeps-preparing-image`. `c3aacf1e5b` (Nov 24) moved the attachment decode into `imageCompression.worker.ts`. `holdImageCompression` in `scripts/scenarios/image-compression-hold.ts` hooks `createImageBitmap` only on the page, so it never sees the decode, and the poll for `compressionDecodes > 0` times out. `late-file-pick-keeps-focus-in-current-thread` uses the same hold and passes, because it first makes `new Worker(…imageCompression.worker…)` throw. The four failing scenarios predate that workaround.
- **Workflows redesign (1).** `closed-workflow-tab-reopens` closes the run with `Close Quarterly report`. `b338d3de25` (Dec 3, "Workflows is one workspace") replaced the closeable run tab with a run list and a detail pane, so no such button exists.
- **Line prefix (1).** `review-comment-preserves-lines-across-hunks` looks for `Review comment, notes.txt 2 to 22`. `4fe74de445` (Dec 7) changed the label to `L2 to L22` on purpose.
- **Find in thread (1).** `thread-find-large-row` expects 200,000 highlight ranges and gets 1,680. `009966d073` (Nov 18, "find in thread paints only matches near the viewport") came three days after the scenario.
- **Codex title errors (2).** `fork-title-regenerates-from-inherited-history` and `title-failure-keeps-whole-characters` expect the fake Codex's `Codex CLI command failed: …` message. They get `Codex could not list its MCP servers to turn them off for this request.` instead. `25281fba6b` (Dec 5) made Codex text generation stop when `codex mcp list` fails, and the fake Codex fails every command.

**Probably out of date, not proven (2):**

- `terminal-closed-while-loading-leaves-panel` waits for a `terminal.attach` request while it holds the renderer's wasm fetch, and it never sees one. `0c22301e27` (Dec 6, incremental terminal attach) reworked attach in the drawer two days after the scenario was written.
- `scratch-folder-follows-language` rewrites `scratchWorkspaceRoot` in the `subscribeServerConfig` snapshot. The sidebar still shows the project (`SS scenario-scratch`), not `No project`. The cause wasn't found.

**Depends on the environment (3):**

- **Repository lookup (2).** `back-keeps-repository-lookup-dismissed` and `repository-lookup-keeps-corrected-name`. The palette shows `GitHub repository` as `Setup Required`, not as a selectable option. The app ran real GitHub discovery before the scenario's WebSocket stub was installed, and found no `gh`. These probably need an authenticated `gh` on the WSL `PATH`. That wasn't tried, because it would let scenarios make real GitHub calls with the user's account.
- **ACP model timing (1).** `acp-refused-model-keeps-native-session` starts the thread before `model-a` is advertised, and fails with `Model model-a is not advertised by provider refusing-agent`. With a 20 s pause before `thread start` it passed, so model discovery works but finishes after the scenario's wait. Details are in [setup-pc.md](setup-pc.md#web-e2e).

## Web E2E: flaky (4)

These failed at least once and passed on a rerun with one scenario per app:

- `large-csv-keeps-position-at-wrapped-end` and `preview-copy-all` load a 6,500-row CSV. The first failed at 125 s.
- `terminal-reports-focus-while-enabled`.
- `terminal-large-paste-reaches-program` failed 4 times, then passed. It types `echo ready > '<project>/shell-ready'` until the file appears. The terminal ends up at bash's `> ` continuation prompt: the first line arrives with its start cut off, so one quote is left open. Each retype has two quotes, so the shell never leaves that state, and the scenario never sends Ctrl+C. Five other scenarios use the same loop and pass. A no-rc bash via `T3CODE_TERMINAL_SHELL` didn't help, so a slow `~/.bashrc` isn't the cause.

In a 6 GB WSL VM, the spreadsheet-preview scenarios can also get `dev:web` OOM-killed (exit 137) when run in batches. Every file from those crashes passed when rerun one per app.

## Vitest on native Windows (4)

The setup above runs Vitest in WSL. Run from the Windows checkout after merging `upstream/main` at `8dea4e43b57` (Dec 12), these server tests fail:

- `ClaudeAdapterV2.test.ts` > `forks a session from its original directory after the workspace root changes`: expects `/workspace`, gets `C:\workspace`.
- `ClaudeAdapterV2.test.ts` > `starts the new version, and only for the model change`: `EPERM` creating a symlink in Temp (needs Developer Mode or admin).
- `ClaudeReplayFixtures.integration.test.ts` > `command_output_streaming`: no streamed command output. It fails the same with upstream's unmodified `ClaudeAdapterV2.ts`, so the fork's hook isn't the cause. Not checked in WSL.

Observed on Dec 14:

- `ws.test.ts` > `getWorktreeThreadIds finds a thread that stores a symlink alias of the worktree`: Windows denied symlink creation in Temp with `EPERM` while setting up the test.
- `AntigravityChildWork.test.ts` > `detects unread high-priority inbox wakes and trailing waking SYSTEM_MESSAGE steps` and `reads no transcript outside the child's own profile path`, and `AntigravityAdapterV2.test.ts` > `serves confined reads and leaves edits to the agent's diff tools` and `reads the folders the policy adds until they change or are removed`: the same symlink `EPERM` in setup.

## Not run

- **iOS E2E (8 scenarios).** They import the `t3-mobile` helpers and need upstream's Simlock device pool (`ios` target in `scripts/e2e.config.ts`).
- **Native iOS tests.** They need macOS and Xcode.
- **Android app E2E** (`vp run mobile:e2e --platform android`). It needs a Simlock device pool reachable over Tailscale, plus `SIMLOCK_AGENT_DEVICE_URL` and `AGENT_DEVICE_DAEMON_AUTH_TOKEN`.
- **Model evals.** Only the evals grader unit tests were run.
