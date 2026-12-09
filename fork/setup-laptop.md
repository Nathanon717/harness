# Laptop

The laptop-specific part of [setup.md](setup.md): where things are on this machine, and what happened here.

## This machine

- WSL user `nathan`. The test checkout is `~/t3-harness-wsl.ecohcI/repo`, and the Gradle 9.4.1, Java 21 and Android SDK installs are under `~/t3-harness-wsl.ecohcI`.
- A Linux `npm` was already on `PATH`, so no bootstrap Node was needed.
- Git 2.56.1 is in `~/.local/share/git-2.56.1`, with the launcher at `/home/nathan/.local/bin/git`.
- The Windows checkout has helper scripts that rerun the Android suites from PowerShell:

  ```powershell
  wsl -d Ubuntu -- bash /mnt/c/stuff/dev/harness/.t3/android-native/clean.sh standalone
  wsl -d Ubuntu -- bash /mnt/c/stuff/dev/harness/.t3/android-native/clean.sh test
  ```

- Fork remotes (see setup.md) are not set up here yet.

## Results

- The broad WSL run recorded 19,409 passes, 1 failure and 9 skips across the JavaScript, browser, CI-script and Rust suites. The only failure was the UTF-16 merge timeout, which passed in a targeted rerun once Git was upgraded (20 commit-context tests passed, with the large case taking 1.96 s). That run did not include E2E scenarios or model evals.
- Web browser: 778 passed. Desktop: 644 passed. `DesktopShellEnvironment.test.ts` passed all 18 cases in WSL with the original fixture, after hitting path and shell differences on Windows.
- CI scripts: 69 passed with `jq` installed. Rust: 49 passed.
- The server run stopped before writing its JSON report. The remaining files were run in four batches with one worker each.
- The workspace file list used is `.t3/wsl-test-run-20261207-155607/workspace.files`. Local results are under `.t3/wsl-test-run-20261207-155607/` and `.t3/all-tests-wsl-shell.log` in the Windows checkout.
- Android standalone: 24 passed (`.t3/android-native/standalone-clean.log` in the laptop's Windows checkout).
- Android modules: **unverified.** The run started with about 7 GiB free on `C:` and reached test execution, then the host ran out of space and the JVM crashed with `SIGBUS` (`.t3/android-native/module-tests-clean.log` in the laptop's Windows checkout). The PC has since run this suite successfully.

## Web E2E

The default memory guard stopped the run at 4.3 GiB against a 3.8 GiB limit, which is why setup.md sets 6 GiB.

Two bounded samples ran nine scenarios in about six and a half minutes of combined wall time: seven passed and two hit browser timeouts. App startup took 17 to 19 seconds per sample once the Vite dependency cache was warm. Completed scenarios averaged 35.9 s each, or 30.6 s leaving out the first scenario of each batch. Estimate about four hours for all 381 web scenarios at one worker, plus time to investigate and rerun failures. A `--shard 1/40` run takes roughly five to seven minutes.

The timing reports are `scripts/.e2e/benchmark-memory6/summary.md` and `scripts/.e2e/benchmark-late/summary.md` in the WSL checkout, about 15 MiB together with default video and trace capture. Both checkouts were clean at the pinned revision after the benchmark.
