# PC

The PC-specific part of [setup.md](setup.md): where things are on this machine, and what happened here. The `logs/` paths are in `C:\stuff\dev\harness-setup\logs\` on this machine, not in the repo.

## This machine

- Windows 11, 16 cores, about 16 GiB RAM. `C:` has about 230 GiB free.
- WSL distro `Ubuntu` (24.04.2), user `athan`, home `/home/athan`. The WSL disk has about 940 GiB free.
- `%USERPROFILE%\.wslconfig` caps the WSL VM at `memory=6GB` (there is also 2 GB of swap).
- `sudo` in WSL needs a password, so root steps run from PowerShell with `wsl -d Ubuntu -u root -- …`.
- The Windows files are owned by a different user than `athan`, so the clone needs `safe.directory`.

## What was installed where

- System packages: the full list from setup.md, installed as root from PowerShell.
- Linux npm: WSL's `/usr/bin/node` is v18 with no npm, and the `npm` on `PATH` is the Windows one. So the Node v24.11.1 bootstrap from setup.md is at `~/.local/node-bootstrap`.
- Rust: rustc and cargo 1.100.1 in `~/.cargo/bin`. `cc` (gcc) was already installed.
- Git 2.56.1: `~/.local/share/git-2.56.1`, launcher at `/home/athan/.local/git-2.56.1-bin/git` (moved out of `~/.local/bin`, see setup.md). System Git is 2.43. The login shell here also adds `~/.bun/bin`, `~/.opencode/bin` and nvm's node v22 (from `~/.bashrc`), so the server and agents it starts run that node, not the pinned v26.
- Android, all under `~/t3-harness-wsl.op3DQ8/android`:
  - `jdk-21`: Temurin 21.0.13.1 from `https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse`
  - `gradle-9.4.1`: from `https://services.gradle.org/distributions/gradle-9.4.1-bin.zip`
  - `sdk`: `commandlinetools-linux-17093898_latest.zip`, unpacked to `sdk/cmdline-tools/latest`

  ```bash
  export JAVA_HOME=~/t3-harness-wsl.op3DQ8/android/jdk-21 ANDROID_HOME=~/t3-harness-wsl.op3DQ8/android/sdk
  ```

- Test checkout: `~/t3-harness-wsl.op3DQ8/repo`, with pinned tools in `~/t3-harness-wsl.op3DQ8/tools`. In setup.md's `PATH` line, `TEST_ROOT=/home/athan/t3-harness-wsl.op3DQ8`. `vp i --frozen-lockfile` took 54 s and left the tree clean.
- Fork remotes and Git config: everything in setup.md's block, done 2026-12-09. The `.claude/skills` junction is in place.
- GitHub CLI: no admin rights over remote control, so gh 2.106.1 is unpacked from the release zip into `%LOCALAPPDATA%\Programs\gh`, which is on the user `PATH`. Logged in by device flow, with `gh repo set-default` done.
- Windows desktop builds, for [update-app.ps1](update-app.ps1) (2026-12-11): Vite+ 1.10.0 from `irm https://vite.plus/ps1 | iex`, which stays in system-first mode because `C:\Program Files\nodejs` (24.5) exists, so the script puts vp's pinned Node 26 first on `PATH` itself. Rust 1.100.1 from `rustup-init.exe -y --profile minimal` in `~/.cargo/bin`. Visual Studio Community 2022 already had the C++ tools; the Spectre-mitigated libraries (`Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre`) were added through the VS installer with a UAC prompt. User env `T3CODE_DISABLE_AUTO_UPDATE=1` keeps official releases from updating over the fork's install.

## Still to do

- Turn on Developer Mode (Settings → System → For developers), then switch to real symlinks (see setup.md, Symlinks on Windows). Needs someone at the PC to approve the UAC prompt.
- Upgrade Git for Windows from 2.46.2 (`winget upgrade Git.Git`) to match the 2.56.1 in WSL. It installs into `C:\Program Files\Git`, so it also needs a UAC prompt approved at the PC.
- Add `.agentfiles.json` (`{ "planFolder": "fork/plans", "commitReminder": true }`) so agentfiles sync writes the `Plan folder:` line and the commit-reminder hook runs here.

## Results

| Suite               | Result                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI scripts (Python) | 6 passed                                                                                                                                                            |
| CI scripts (Node)   | 63 passed                                                                                                                                                           |
| Rust (3 crates)     | 22 + 12 + 15 passed                                                                                                                                                 |
| `packages/*`        | all passed, after the `npx` fix                                                                                                                                     |
| marketing           | 9 passed                                                                                                                                                            |
| mobile              | 2256 passed                                                                                                                                                         |
| mobile-nitro        | 236 passed                                                                                                                                                          |
| web unit            | 3535 passed                                                                                                                                                         |
| web browser         | 778 passed (100 s)                                                                                                                                                  |
| desktop             | 644 passed (42 s)                                                                                                                                                   |
| server              | 6489 passed, 5 skipped, 550 files, in one 25-minute run with `--maxWorkers=2`. The 17 MiB UTF-16 case passed with Git 2.56.1. No batching was needed.               |
| root workspace      | 607 passed, 1 skipped (110 files, listed in `logs/workspace.files`)                                                                                                 |
| root evals harness  | 123 passed                                                                                                                                                          |
| Android standalone  | 24 passed (54 s), with `GRADLE=~/t3-harness-wsl.op3DQ8/android/gradle-9.4.1/bin/gradle` and the JDK 21 above                                                        |
| Android modules     | 194 passed, 0 failed, in 2m 37s: agent-notifications 122, composer-editor 39, voice-transcription 17, review-diff 6, terminal 4, widget-expiry 4, native-controls 2 |

The packages, marketing, mobile and web-unit runs used `--maxWorkers=4`. JSON reports are in `logs/json/`. `logs/json/pkg-provider-acp-registry.json` still records the failure from before the `npx` fix. The passing rerun is in `logs/vt-pkg-provider-acp-registry-rerun.log` (62 passed).

The Android modules needed setup.md's memory flags. The first Gradle run without them was OOM-killed while compiling `expo-modules-core`: three out-of-process Kotlin daemons (2.2.0, 2.2.10, 2.2.21) held about 3.3 GB of the 6 GB VM and stayed alive after the crash.

## Web E2E

With 6 GB of RAM plus 2 GB of swap, the default guard is about 2.9 GiB, so the 6 GiB setting is needed.

Shard 1/40: 10 scenarios in 99 s (12.7 s startup). 9 passed, 1 failed, no OOM.

**Open item:** `scenarios/acp-refused-model-keeps-native-session.e2e.ts` failed in all 4 runs, including one with the Windows system dirs on `PATH`, which made no difference. A temporary debug line (since reverted) showed that `thread start … --provider refusing-agent --model model-a` exits 1 with `Model model-a is not advertised by provider refusing-agent. Advertised models: default.` That message comes from `requireAdvertisedModel` in `apps/server/src/mcp/OrchestratorMcpService.ts`. The scenario waits only for the provider to be listed and then starts the thread immediately. With a temporary 20 s pause before `thread start` (also reverted), it passed. So model discovery does work here, but it finishes after the scenario's wait, every time on this machine. Either the scenario should wait for `model-a` to be advertised, or discovery is slower here than where the scenario was written. It isn't fixed, because fixing it means changing tracked files. It's listed in [baseline.md](baseline.md). Logs: `logs/e2e-shard1of40.log`, `logs/e2e-refused-model-*.log`.

### Full-suite runner

From PowerShell: `wsl -d Ubuntu -- env TEST_ROOT=/home/athan/t3-harness-wsl.op3DQ8 bash -l /mnt/c/stuff/dev/harness/fork/run-e2e-web.sh [batch-size]` (the default batch size is 10). Logs go to `$TEST_ROOT/logs/e2e-web`, or to `E2E_LOG_DIR` if set. The baseline run used `/mnt/c/stuff/dev/harness-setup/logs/e2e-web`.

- It runs only the web scenarios not yet listed in `logs/e2e-web/passed.txt`, in batches of files, with a fresh app for each batch.
- Each pass is written to `passed.txt` immediately, so a killed run keeps its progress. Delete the file to start over.
- The terminal shows one `[n/total] PASS|FAIL|SKIP <file>` line per scenario file, then a summary of the failures.
- Each batch's full output goes to `logs/e2e-web/batch-NN.log`. Those logs are cleared at the start of each run.
- `passed.txt` was seeded with the 95 passes from an unsharded run (`logs/e2e-web-all.log`). That run had `dev:web` killed with exit 137 about 14 minutes in, most likely OOM. The runner then reported `APP_UNREACHABLE` and skipped the remaining 276 files (95 passed, 9 failed).
- To rerun particular scenarios, one per app: `run-e2e-web.sh 1 <name> <name>…`. Logs go to `rerun-NN.log`.
- The 8 iOS-only files (they import `t3-mobile`) need the upstream Simlock device pool (`ios` target in `scripts/e2e.config.ts`), so they can't run here.

### Full-suite result

The first full pass got 359 of 381. Even in batches of 10, `dev:web` was OOM-killed (code 137) in batch 11 (`ods-select-all-copies-offscreen-cells`) and batch 29 (`xlsx-clicked-merge-keeps-arrow-navigation-visible`). The spreadsheet previews are memory-heavy. All 8 files from those two crashes passed when rerun one per app. 22 scenarios ran and failed. Their errors are in `logs/e2e-web/batch-*.log`, and all of them are listed in `logs/e2e-failure-blocks.txt`.

Rerun one per app (`logs/e2e-web/rerun22/`), 3 of the 22 passed, so they are flaky here: `large-csv-keeps-position-at-wrapped-end`, `preview-copy-all` and `terminal-reports-focus-while-enabled`. The first two load a 6,500-row CSV, and the first failed at 125 s.

Four more failed because Git 2.56.1's launcher was in `~/.local/bin`, which shadowed the scenarios' fake `git` (see setup.md, Git). After moving it, all four passed: `confirmed-push-uses-its-branch-divergence`, `feature-commit-keeps-its-starting-base` and both `restored-worktree-retries-interrupted-*`. A temporary logging version of the launcher (since removed) showed the server running Git with `PATH=~/.local/bin:~/.bun/bin:~/.opencode/bin:~/.nvm/…:<app PATH>`. The server takes that `PATH` from the login shell, with `~/.profile` and `~/.bashrc` entries first.

That left 15. In a final run of those 15 (`logs/e2e-web/final-summary.txt`), `terminal-large-paste-reaches-program` passed after failing 4 times, so it's flaky too.

**Final: 367 of 381 pass, and 14 fail on every run.** Their causes are in [baseline.md](baseline.md): 9 are out of date at this revision, 2 are probably out of date, 2 need an authenticated `gh`, and 1 is the ACP timing item. Diagnostic logs are in `logs/e2e-web/diag/`.

## Totals

- Vitest: 19,293 passed, 0 failed, 8 skipped. The 0 relies on the `acp-registry` rerun; the JSON reports alone sum to 19,292 passed and 1 failed.
- CI scripts: 69 passed. Rust: 49 passed.
- The broad-run total that compares with the laptop's is 19,411 passes, in line with the laptop's 19,409 plus its 1 UTF-16 timeout.
- Android standalone: 24 passed. Android modules: 194 passed.
- Web E2E: 367 passed, 14 failed of 381 (see Full-suite result). 4 more pass only on some runs.
- Both checkouts are at `53ed3f092eda97592efb047460405ff4d209a1dd` with an empty `git status --short`: `C:\stuff\dev\harness` and `~/t3-harness-wsl.op3DQ8/repo`.

## Android emulator for the Device panel

The Device panel's AVD is `Medium_Phone_API_36` (Google Play, API 36, `~/.android/avd/Medium_Phone.avd`). It needs `hw.ramSize = 4096` in its `config.ini`. At the default 2048 it swapped about 900 MB after a day up, `adb shell dumpsys power` took 3 s, and every screenshot failed: the device hub gives that command 5 s, queue time included, and reports `could not read power state … command deadline exceeded after 5000ms`. Changing RAM takes effect only on a cold boot (`device_close` with `shutdown=true`, then `device_open`). At 4096 the same command takes about 20 ms.
