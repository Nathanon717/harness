# Android dev app on the user's phone

The user often drives this PC from their Android phone (Tailscale node `poco-x4-pro-5g`) and has no physical access to the PC. To ship `apps/mobile` changes to them, they run a development build, **T3 Code Dev** (`com.t3tools.t3code.dev`), next to the store app. It loads its JavaScript from Metro on this PC over Tailscale (PC: `100.101.71.59`).

- JavaScript/TypeScript changes need no new APK. Metro hot-reloads them; if the app shows a red screen, the user shakes the phone and taps Reload.
- Native changes need a new APK: Kotlin, native modules, `app.config.ts`, plugins, permissions or dependency bumps. Installing over the old APK keeps the app's data.

## Build the APK (PC, WSL)

Build in the WSL test checkout (see [setup-pc.md](setup-pc.md)). The Windows build can install its SDK and NDK dependencies, but Ninja fails on native module paths in the Windows checkout. Bring the checkout to the commit you want first (its `origin` is the Windows checkout), and keep its `git status` clean afterwards.

The 6 GB WSL VM gets OOM-killed with the project's 4 GiB Gradle heap plus 16 parallel C++ compiles. `taskset` caps the cores Ninja sees. Check that no other session is using WSL before you change `.wslconfig` or restart the VM.

```bash
export TEST_ROOT=$HOME/t3-harness-wsl.op3DQ8
export PATH="$TEST_ROOT/tools/node_modules/.bin:$HOME/.local/node-bootstrap/bin:$HOME/.local/git-2.56.1-bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export JAVA_HOME=$TEST_ROOT/android/jdk-21 ANDROID_HOME=$TEST_ROOT/android/sdk
cd "$TEST_ROOT/repo" && vp i --frozen-lockfile
cd apps/mobile
EXPO_NO_GIT_STATUS=1 EXPO_NO_DOTENV=1 APP_VARIANT=development \
  ./node_modules/.bin/expo prebuild --platform android --no-install
cd android
taskset -c 0-3 bash ./gradlew --no-daemon --max-workers=1 --console=plain \
  -Dorg.gradle.jvmargs="-Xmx2g -XX:MaxMetaspaceSize=768m" \
  -Pkotlin.compiler.execution.strategy=in-process \
  -PreactNativeArchitectures=arm64-v8a app:assembleDebug
# → app/build/outputs/apk/debug/app-debug.apk (~170 MB; ~5 min warm)
```

## Standalone app (no Metro)

Metro dies with the agent session that started it, so for daily use the user runs **T3 Code Preview** (`com.t3tools.t3code.preview`): a release build with the JS bundle embedded. It installs next to the dev app and works with the PC asleep. Ship it a new APK after each finished feature.

Same setup as above, with these changes. `T3CODE_MOBILE_UPDATES_ENABLED=0` stops it pulling upstream's OTA updates over fork code. R8 (`minifyReleaseWithR8`) runs out of heap at `-Xmx2g`; `-Xmx3g` works. Prebuild with `--clean`, since the dev variant's project has a different package; rebuild the dev app with a clean prebuild afterwards too.

```bash
export APP_VARIANT=preview T3CODE_MOBILE_UPDATES_ENABLED=0 EXPO_NO_GIT_STATUS=1 EXPO_NO_DOTENV=1 NODE_OPTIONS=--max-old-space-size=3072
./node_modules/.bin/expo prebuild --clean --platform android --no-install
cd android
taskset -c 0-3 bash ./gradlew --no-daemon --max-workers=1 --console=plain \
  -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m" \
  -Pkotlin.compiler.execution.strategy=in-process \
  -PreactNativeArchitectures=arm64-v8a app:assembleRelease
# → app/build/outputs/apk/release/app-release.apk (~110 MB; ~17 min cold, ~6 min warm)
```

## Signing key

Both builds are signed with WSL's `~/.android/debug.keystore` (cert SHA-256 `fac61745…3b9c`). Android installs an update only over an APK signed with the same key, so keep that file: losing it means uninstalling the apps, and their data, to update. Check with `apksigner verify --print-certs` before sending an APK.

## Deliver it

Taildrop (`tailscale file cp`) timed out because the phone didn't answer. Instead, serve the APK over HTTP on the Tailscale address with Node. `node.exe` already has an inbound firewall rule for the Private profile, which the Tailscale interface uses. Send the user `http://100.101.71.59:8765/<name>.apk` with `notify.mjs`. A ~15-line `http.createServer` that streams the file with `content-type: application/vnd.android.package-archive` is enough. It stops when the session ends, so tell the user to download promptly.

## Run Metro (PC, Windows checkout)

Run Metro from the Windows checkout so edits there reload on the phone:

```bash
cd apps/mobile
APP_VARIANT=development REACT_NATIVE_PACKAGER_HOSTNAME=100.101.71.59 EXPO_OFFLINE=1 \
  ./node_modules/.bin/expo start --dev-client --scheme t3code-dev --port 8081 --host lan --max-workers 2
```

- Never set `CI=1`: it turns off reloads.
- For emulator checks, put `%LOCALAPPDATA%\Android\Sdk\platform-tools` before WinGet on PATH so shell commands and the Device panel use the same ADB version.
- If startup stalls at `Starting Metro Bundler` before opening the port, use the two-worker command above. Allow about a minute for the initial file crawl.
- Start it detached so it survives the agent session and T3 Code restarting (the user asked for this). `~/t3-metro/metro.cmd` holds the command above and logs to `~/t3-metro/metro.log`; run it as a one-off scheduled task: `schtasks /create /tn t3-metro /sc once /st 23:59 /f /tr "cmd /c \"%USERPROFILE%\t3-metro\metro.cmd\""` then `schtasks /run /tn t3-metro`.
- A stale Metro can keep the port but fail: the phone shows "Failed to download remote update", and the manifest (`curl -H 'expo-platform: android' -H 'accept: application/expo+json' http://100.101.71.59:8081/`) hangs or returns 500. Kill the port's owner (from `netstat -ano`) and start it again.
- It can log `EMFILE: too many open files` during a burst of edits; a reload on the phone recovers.
- In the dev launcher, the user enters `http://100.101.71.59:8081` by hand. Fetching dev servers and scanning the QR code only work on a shared LAN. Give the URL on its own line so no punctuation gets typed into the port.

## Pair the dev app with the PC's server

Use the desktop install's CLI, which matches the running server's protocol:

```powershell
& "$env:USERPROFILE\.t3\bin\t3.cmd" pair --label "T3 Code Dev phone" --ttl 15m
```

Give the user the `http://100.101.71.59:3773/pair#token=…` URL. The `t3code://` app link opens the store app, not the dev or preview one, whose schemes are `t3code-dev` and `t3code-preview`.

## Checks

`vp` on Windows is set up only for desktop builds (see setup-pc.md). Copy the changed files into the WSL checkout and run `vp run typecheck`, `vp test run <files>` and `vp lint <files>` there, then restore that checkout to a clean state.
