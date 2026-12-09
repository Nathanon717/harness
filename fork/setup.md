# Getting the tests passing

Shared steps for every machine. Each machine's paths, versions and results are in its own file: [setup-pc.md](setup-pc.md) and [setup-laptop.md](setup-laptop.md). What still fails or wasn't run is in [baseline.md](baseline.md).

## Rules

These applied to the baseline run, and still apply when rerunning it:

- Test the exact upstream revision the fork started from: `53ed3f092eda97592efb047460405ff4d209a1dd`.
- Don't change tracked files. Install tools, add dependencies and generate build outputs outside tracked source files.
- Keep logs out of the repo. The baseline run's logs are on the PC in `C:\stuff\dev\harness-setup\logs\`, and the `logs/` paths in these files refer to that folder.
- When a fix needs a tracked file changed, don't make it. Record the failure in [baseline.md](baseline.md).

## Fork remotes and Git config

Run this in the Windows checkout. It changes Git config only, not the working tree.

```bash
cd /c/stuff/dev/harness
git remote add upstream https://github.com/pingdotgg/t3code.git
git config remote.upstream.fetch '+refs/heads/main:refs/remotes/upstream/main'
git config remote.upstream.tagOpt --no-tags
git config remote.upstream.pushurl no_push
git fetch upstream
git config rerere.enabled true
git config fetch.prune true
git config push.autoSetupRemote true
git config core.fsmonitor true
git config core.untrackedCache true
git maintenance start
gh repo set-default Nathanon717/harness   # needs the GitHub CLI
```

`origin` is the fork. `upstream` fetches only `main`, without tags, and can't be pushed to. Upstream has thousands of agent branches, and fetching them all slows every fetch. `upstream/main` only mirrors upstream; `main` takes it by merge (see [AGENTS.md](AGENTS.md)). If a checkout already fetched every branch, drop the extra refs in one call:

```bash
git for-each-ref --format='delete %(refname)' refs/remotes/upstream | grep -v ' refs/remotes/upstream/main$' | git update-ref --stdin
```

An older clone may also hold upstream's release tags. Don't push `--tags` to `origin`.

### Symlinks on Windows

Upstream tracks symlinks. Without Developer Mode, Git checks them out as small text files holding the target path. Only `.claude/skills` matters on Windows: without it, Claude Code doesn't load the project skills (`test-t3-app`, `test-t3-mobile`, …). The others are iOS sources under `apps/mobile` and `apps/mobile-nitro`, and `.repos/`. A directory junction needs no admin rights:

```bash
rm .claude/skills && cmd //c 'mklink /J .claude\skills .agents\skills'
git update-index --skip-worktree .claude/skills
```

Before a merge that changes `.claude/skills`, run `git update-index --no-skip-worktree .claude/skills` and restore the file. With Developer Mode on, `git config core.symlinks true` and a fresh checkout of those paths make real symlinks instead.

While the junction is in place, stage files by path. `git add -A` and `git add .` ignore `skip-worktree` here: they stage every skill file and delete the symlink. If that happens, take it back out of the index, restore the symlink entry from `main`, and set the flag again (`git rm --cached` clears it):

```bash
git rm -r -q --cached .claude/skills
git update-index --add --cacheinfo 120000,$(git rev-parse main:.claude/skills),.claude/skills
git update-index --skip-worktree .claude/skills
```

## Telemetry off

Upstream's product analytics and relay tracing are on by default. Set `DO_NOT_TRACK=1` on every machine that runs a T3 server, then restart the app. Nothing can turn telemetry back on while it is set, not even `T3CODE_TELEMETRY_ENABLED=true`.

- Windows: `[Environment]::SetEnvironmentVariable("DO_NOT_TRACK", "1", "User")` in PowerShell.
- WSL or Linux: `export DO_NOT_TRACK=1` in `~/.profile`. The desktop app reads it from the login shell.

## WSL environment

Run the Linux suites from a checkout under `~` in Ubuntu 24.04 WSL, not from `/mnt/c`.

- Run scripts from a login shell (`wsl -- bash -l script.sh` or `bash -lc`) so `~/.profile` runs.
- From PowerShell, don't pass `$VARS` inline, because PowerShell expands them first. Don't put a complex inline `bash -lc '…'` in a script file either: Windows PowerShell 5.1 mangles double quotes inside arguments to native commands.

### System packages

This is the union of every package the suites need:

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  libnss3 libnspr4 libasound2t64 libsecret-1-dev pkg-config \
  fonts-liberation fonts-noto-color-emoji xvfb xauth jq python3
```

If `sudo` needs a password you can't type, run it as root from PowerShell: `wsl -d Ubuntu -u root -- bash -c 'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y …'`.

### Linux npm and npx

The pinned tools are installed with npm, and the tests need a Linux `npx`. Without one, `AcpRegistrySupport.test.ts > refreshes stale disk indexes…` reports `missing_runner`. The pinned `node` package ships no npm or npx. WSL's `/usr/bin/node` may be too old or have no npm, and the `npm` on `PATH` may be the Windows one through interop. If there is no real Linux npm, unpack a Node tarball:

```bash
mkdir -p ~/.local/node-bootstrap
curl -fsSL https://nodejs.org/dist/v24.11.1/node-v24.11.1-linux-x64.tar.xz | tar -xJ -C ~/.local/node-bootstrap --strip-components=1
```

### Git 2.46.1 or later

With Ubuntu 24.04's Git 2.43, the 17 MiB UTF-16 case in `apps/server/src/vcs/GitVcsDriverCore.test.ts` hits Vitest's 120-second limit. A small UTF-16 case with the same test name passes quickly. Git 2.43 formats encoding diagnostics even when encoding tracing is disabled, and Git 2.46.1 includes the fix. [Upstream Git change](https://github.com/git/git/commit/63ad8dbf16)

Install Git 2.56.1 without root: unpack the `git` and `git-man` `.deb`s for noble from the [git-core PPA](https://launchpad.net/~git-core/+archive/ubuntu/ppa) pool (`https://ppa.launchpadcontent.net/git-core/ppa/ubuntu/pool/main/g/git/`) with `dpkg-deb -x` into `~/.local/share/git-2.56.1`. Then add a launcher at `~/.local/git-2.56.1-bin/git`, using your own home directory:

```sh
#!/bin/sh
export GIT_EXEC_PATH="$HOME/.local/share/git-2.56.1/usr/lib/git-core"
export GIT_TEMPLATE_DIR="$HOME/.local/share/git-2.56.1/usr/share/git-core/templates"
exec "$HOME/.local/share/git-2.56.1/usr/bin/git" "$@"
```

Don't put the launcher in `~/.local/bin`, or anywhere else your login shell adds to `PATH` (`~/.profile`, `~/.bashrc`: nvm, bun and the like). The server rebuilds `PATH` from your login shell and puts those directories first, ahead of `$T3_HOME/bin`. A `git` there shadows the fake `git` that four web scenarios install in `$T3_HOME/bin`: `confirmed-push-uses-its-branch-divergence`, `feature-commit-keeps-its-starting-base` and both `restored-worktree-retries-interrupted-*`. The directory goes on `PATH` only through the test `PATH` below.

Check with `~/.local/git-2.56.1-bin/git --version`. Expect `git version 2.56.1`. To verify the fix, run `../../node_modules/.bin/vp test run --maxWorkers=1 src/vcs/GitVcsDriverCore.test.ts -t 'commit context'` from `apps/server`. All 20 commit-context tests should pass, with the large case taking about 2 seconds.

### Rust

To install without root: `curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path`. This puts `cargo` in `~/.cargo/bin`. You also need a C linker (`cc`).

### Android toolchain

You need Java 21, Gradle 9.4.1 and the Android SDK command-line tools, all of which can live in user space. Accept the licenses (`yes | sdkmanager --licenses`), then install:

```bash
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --channel=3 \
  'platforms;android-37.0' 'platforms;android-36' \
  'build-tools;37.0.0' 'build-tools;36.0.0' 'platform-tools' \
  'ndk;27.1.12297006' 'cmake;3.22.1'
```

## WSL checkout and workspace install

Clone the Windows checkout and detach at the pinned revision. The per-command `safe.directory` is needed when the Windows files are owned by a different user than the WSL user, and it does no harm otherwise.

```bash
source_repo=/mnt/c/stuff/dev/harness
revision=53ed3f092eda97592efb047460405ff4d209a1dd
test_root=$(mktemp -d "$HOME/t3-harness-wsl.XXXXXX")
git -c safe.directory="$source_repo" clone --no-hardlinks --no-checkout "$source_repo" "$test_root/repo"
git -C "$test_root/repo" checkout --detach "$revision"
git -C "$test_root/repo" rev-parse HEAD
git -C "$test_root/repo" status --short --untracked-files=no
```

Expect the pinned SHA and an empty status. Install the tool versions pinned by `package.json` and `pnpm-workspace.yaml` with a Linux npm (`vp i` needs `pnpm` on `PATH`):

```bash
npm install --prefix "$test_root/tools" --no-audit --no-fund \
  vite-plus@1.8.0 node@26.13.1 pnpm@12.14.0
```

For every test run, use a clean `PATH` with no Windows interop entries. Put the pinned tools first, then the Linux npm's `bin` (for `npx`), then `~/.local/git-2.56.1-bin` (Git) and `~/.cargo/bin`:

```bash
export TEST_ROOT=<test_root>
export PATH="$TEST_ROOT/tools/node_modules/.bin:$HOME/.local/node-bootstrap/bin:$HOME/.local/git-2.56.1-bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd "$TEST_ROOT/repo"
vp i --frozen-lockfile
node apps/web/node_modules/playwright/cli.js install --only-shell chromium
```

`command -v node pnpm vp git` should give the `tools/node_modules/.bin` copies (node v26.13.1, pnpm 12.14.0) and `~/.local/git-2.56.1-bin/git`. With no Windows dirs on `PATH`, the dev server logs `spawn powershell.exe ENOENT` from the keep-awake inhibitor. That is only a warning.

## Checking a fork branch

Edit and commit in the Windows checkout, then check the commit in the WSL clone. From Windows, put the WSL commands in a script file and run `MSYS_NO_PATHCONV=1 wsl.exe bash /mnt/c/<path to script>`. Inline `wsl.exe bash -lc '…'` from Git Bash lost its variables, so `cd "$TEST_ROOT/repo"` failed and the rest ran in the wrong directory. Start the script with `set -e` and the `PATH` line above, then:

```bash
cd "$TEST_ROOT/repo"
git -c safe.directory=/mnt/c/stuff/dev/harness fetch -q /mnt/c/stuff/dev/harness <branch>
git diff --quiet HEAD FETCH_HEAD -- pnpm-lock.yaml || vp i --frozen-lockfile
git checkout -q --detach FETCH_HEAD
vp run check:changed <main sha> </dev/null
```

Pass the Windows `main` SHA to `check:changed`. With no ref it compares against the clone's `origin/main`, which is still the fork base, so every upstream file merged since then counts as changed, about 1,200 files at the first upstream merge. With the right base, a small web change took about 3 minutes, most of it lint. Leave out `--compact` when a step fails, because compact mode can print FAIL without saying why. The typecheck step can report a cached result in under a second. To run it fresh, use `vp run typecheck` from the package.

The `test-t3-app` and `test-t3-mobile` skills drive T3's own Browser and Device panels. Their `preview_*` tools exist only for an agent running inside T3 Code, not for Claude Code in a terminal. From a terminal, run `vp run dev` in WSL and look at the change yourself.

## Test suites

Run each command from the checkout root. To get per-test results, add `--reporter=default --reporter=json --outputFile.json=…` to any Vitest run. Vitest writes the JSON report at the end, so a run that stops early leaves only its log.

| Suite                        | Command                                                                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI scripts (Python)          | `python3 -B .github/scripts/stage-preview-bundle.test.py`                                                                                                      |
| CI scripts (Node)            | `node --test .github/scripts/*.test.cjs .github/scripts/*.test.mjs` (needs `jq`)                                                                               |
| Rust (3 crates)              | `cargo test --locked --manifest-path native/<crate>/Cargo.toml` for `resource-monitor`, `kde-snap-shot`, `hyprland-snap-shot`                                  |
| `packages/*` (30 with tests) | `(cd packages/<p> && ../../node_modules/.bin/vp test run --config ../../vite.config.ts --dir .)`. `client-runtime` uses its own config (leave out `--config`). |
| marketing                    | `(cd apps/marketing && ../../node_modules/.bin/vp test run)`                                                                                                   |
| mobile                       | `(cd apps/mobile && ../../node_modules/.bin/vp test run --project unit --project react)`                                                                       |
| mobile-nitro                 | `(cd apps/mobile-nitro && ../../node_modules/.bin/vp test run)`                                                                                                |
| web unit                     | `(cd apps/web && ../../node_modules/.bin/vp test run --project unit)`                                                                                          |
| web browser                  | `(cd apps/web && ../../node_modules/.bin/vp test run --project browser --maxWorkers=2)`                                                                        |
| desktop                      | `(cd apps/desktop && ../../node_modules/.bin/vp test run --maxWorkers=2)`                                                                                      |
| server                       | `(cd apps/server && ../../node_modules/.bin/vp test run --maxWorkers=2)` (or `--maxWorkers=1` on a smaller machine)                                            |
| root workspace               | `vp test run --project root $(git ls-files 'infra/**.test.*' 'oxlint-plugin-t3code/**.test.*' 'scripts/**.test.*')`                                            |
| root evals harness           | `vp test run --project root $(git ls-files 'evals/**.test.ts')`. These are grader unit tests, not model evals.                                                 |

Notes:

- Pass the root workspace an explicit file list. Plain discovery picks up the `.github/scripts` Node tests and reports `No test suite found`. Keep `.repos/` (vendored upstream sources) out too.
- The desktop config installs the pinned Electron runtime before workers start. If that fails, run `node apps/desktop/scripts/ensure-electron-runtime.mjs` from the root to see the download or extraction error.
- If a long server run dies before writing its JSON report, use the log to find the files that completed and run the rest in batches with one worker.

### Android standalone review-diff tests

The [standalone runner](https://github.com/pingdotgg/t3code/blob/53ed3f092eda97592efb047460405ff4d209a1dd/apps/mobile/modules/t3-review-diff/tests/run-android.sh) (`apps/mobile/modules/t3-review-diff/tests/run-android.sh`) needs JDK 17+ and Gradle 9.4.1 (set `GRADLE` to the Gradle binary if it isn't on `PATH`). At this revision its compile classpath is missing `ReactFontManager`. These commands supply `classes.jar` from the exact React Native Android debug AAR through a temporary init script, and leave the checkout clean:

```bash
scratch=$(mktemp -d)
rn=$(node -p 'require("./apps/mobile/package.json").dependencies["react-native"]')
curl -fL "https://repo.maven.apache.org/maven2/com/facebook/react/react-android/$rn/react-android-$rn-debug.aar" -o "$scratch/react-android.aar"
python3 - "$scratch" <<'PY'
import sys
from pathlib import Path
from zipfile import ZipFile

scratch = Path(sys.argv[1])
with ZipFile(scratch / "react-android.aar") as aar:
    aar.extract("classes.jar", scratch)
PY
export T3_REACT_ANDROID_CLASSES="$scratch/classes.jar"
cat > "$scratch/standalone.init.gradle" <<'GRADLE'
gradle.beforeProject { project ->
  project.plugins.withId('java') {
    project.dependencies.add('testImplementation', project.files(System.getenv('T3_REACT_ANDROID_CLASSES')))
  }
  project.tasks.withType(Test).configureEach {
    systemProperty 'robolectric.dependency.repo.url', 'https://repo.maven.apache.org/maven2'
  }
}
GRADLE
bash apps/mobile/modules/t3-review-diff/tests/run-android.sh -I "$scratch/standalone.init.gradle" --console=plain
```

Expect 24 passed.

### Android module unit tests

Set `JAVA_HOME` (Java 21) and `ANDROID_HOME`. Generate the git-ignored Expo Android project, then run the seven module tasks. The memory flags keep Gradle inside a 6 GB WSL VM. The project's `gradle.properties` asks for a 4 GiB heap, and Gradle also starts out-of-process Kotlin daemons that survive a crash, so kill those first.

```bash
cd apps/mobile
EXPO_NO_GIT_STATUS=1 EXPO_NO_DOTENV=1 APP_VARIANT=development \
  ./node_modules/.bin/expo prebuild --platform android --no-install
pkill -f KotlinCompileDaemon
cd android
bash ./gradlew --no-daemon --max-workers=2 --console=plain --continue \
  -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=1g" \
  -Pkotlin.compiler.execution.strategy=in-process \
  -PreactNativeArchitectures=x86_64 \
  :t3-agent-notifications:testDebugUnitTest :t3-composer-editor:testDebugUnitTest \
  :t3-native-controls:testDebugUnitTest :t3tools-mobile-review-diff-native:testDebugUnitTest \
  :t3tools-mobile-terminal-native:testDebugUnitTest :t3-voice-transcription:testDebugUnitTest \
  :t3-widget-expiry:testDebugUnitTest
```

Check free space first (`df -h /mnt/c` and in WSL). Running out of disk crashes the JVM with `SIGBUS`.

### Web E2E scenarios

The dev memory guard defaults to half of RAM, and it counts swap. In a small VM it stops the run, so raise the limit to 6 GiB for the scenario child processes through the runner's environment allowlist. Keep one worker, because the scenarios share a dev server and test state. Kill leftover Kotlin daemons first.

```bash
T3CODE_DEV_MEMORY_LIMIT_GB=6 T3_SCENARIO_INHERIT_ENV=T3CODE_DEV_MEMORY_LIMIT_GB \
  vp run scenarios --target web [--shard 1/40]
```

- To run one scenario: `vp run scenarios --target web scenarios/<name>.e2e.ts`.
- The web target runs 381 of the 389 `.e2e.ts` files.
- Output goes to the git-ignored `scripts/.e2e/`, and the app home is recreated at `.t3/scenarios`.
- A shard of 1/40 is about ten scenarios. The full suite takes hours at one worker.
- An unsharded run in a 6 GB VM got `dev:web` OOM-killed partway through. Run in batches with a fresh app per batch: [run-e2e-web.sh](run-e2e-web.sh) does that (see [setup-pc.md](setup-pc.md#full-suite-runner)).

What can't run in this environment, and what still fails, is in [baseline.md](baseline.md).
