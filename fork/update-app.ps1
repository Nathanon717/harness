# Builds this checkout as the Windows desktop app and installs it over the installed one,
# background service included. Only committed work is built.
#   powershell -ExecutionPolicy Bypass -File fork\update-app.ps1
#   ... -BuildOnly                                      # build, don't install
#   ... -Installer <path to an older T3-Code-x64.exe>   # roll back to a kept build
#   ... -Restart                                        # only restart the app on the service's server
param([string]$Installer, [switch]$BuildOnly, [switch]$Restart)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$builds = Join-Path $env:USERPROFILE 't3-fork-builds'
New-Item -ItemType Directory -Force $builds | Out-Null

if ($Restart) {
  $version = (& "$env:USERPROFILE\.t3\bin\t3.cmd" --version 2>$null) -replace '^t3 v', ''
} elseif ($Installer) {
  $Installer = (Resolve-Path $Installer).Path
  $version = Split-Path (Split-Path $Installer -Parent) -Leaf
  $runtimeZip = Join-Path (Split-Path $Installer -Parent) "t3-$version-win32-x64.zip"
  $serviceArgs = @('service', 'install', '--allow-downgrade')
} else {
  Set-Location $repo
  if (git status --porcelain --untracked-files=no) {
    throw 'Commit or stash your changes first: only committed work is built.'
  }
  # The background service only switches runtimes when the version changes, so every build
  # gets its own version, above the merged upstream release.
  $base = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
  $core = $base.Split('-')[0].Split('.')
  $version = '{0}.{1}.{2}-fork.{3}' -f $core[0], $core[1], ([int]$core[2] + 1), (Get-Date -Format 'yyyyMMddHHmm')
  $out = Join-Path $builds $version

  . "$env:APPDATA\vite-plus\env.ps1"
  # vp prefers the system Node when there is one; the t3.exe build needs the pinned version.
  $nodeVersion = (Get-Content package.json -Raw | ConvertFrom-Json).engines.node
  $nodeExe = (vp env exec --node $nodeVersion node -e 'console.log(process.execPath)').Trim()
  $env:Path = "$(Split-Path $nodeExe);$env:USERPROFILE\.cargo\bin;$env:Path"
  # Skips the server bytecode cache: its ~75 files exceed the installer's file limit.
  $env:T3CODE_DESKTOP_UNTRUSTED_BUNDLE = 'true'
  Write-Host "Building T3 Code $version from $(git rev-parse --short HEAD)..."
  node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64 --build-version $version --output-dir $out
  $buildExit = $LASTEXITCODE
  # The build regenerates this file with different bytes on Windows.
  git checkout -- apps/desktop/src/preview/AnnotationStyles.generated.ts
  if ($buildExit) { throw "Build failed (exit $buildExit). The installed app is untouched." }
  $Installer = (Get-ChildItem $out -Filter '*.exe' | Select-Object -First 1).FullName
  if (-not $Installer) { throw "Build finished but no installer is in $out." }

  # The background service runs a standalone t3.exe, which `t3 service install` would download
  # from the official releases. Build this version's archive the way release CI does.
  node scripts/update-release-package-versions.ts $version | Out-Null
  node apps/server/scripts/cli.ts build-exe
  $exeExit = $LASTEXITCODE
  git diff --name-only -- '*package.json' | ForEach-Object { git checkout -- $_ }
  if ($exeExit) { throw "Building t3.exe failed (exit $exeExit). The installed app is untouched." }
  $monitor = Join-Path $out 'resource-monitor'
  New-Item -ItemType Directory -Force $monitor | Out-Null
  Copy-Item native/resource-monitor/target/x86_64-pc-windows-msvc/release/t3-resource-monitor.exe $monitor
  node scripts/build-cli-archive.ts --platform win --arch x64 --version $version --resource-monitor-dir $monitor --output-dir $out
  if ($LASTEXITCODE) { throw "Building the CLI archive failed (exit $LASTEXITCODE). The installed app is untouched." }
  $runtimeZip = Join-Path $out "t3-$version-win32-x64.zip"
  if (-not (Test-Path $runtimeZip)) { throw "No CLI archive at $runtimeZip." }

  Get-ChildItem $builds -Directory | Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 3 | Remove-Item -Recurse -Force
  $serviceArgs = @('service', 'install')
  if ($BuildOnly) { Write-Host "Built $Installer"; return }
}

# Installing restarts the app and the background service, which ends whatever ran this
# script (often an agent inside T3 Code). So the install runs as a one-off scheduled task.
$stage2 = Join-Path $builds 'install-stage.ps1'
$log = Join-Path $builds 'update.log'
@"
`$ErrorActionPreference = 'Continue'
Start-Transcript -Path '$log' -Append | Out-Null
try {
  Start-Sleep -Seconds 5
  `$exe = Join-Path `$env:LOCALAPPDATA 'Programs\t3code\T3 Code (Beta).exe'
  `$app = Get-Process | Where-Object { `$_.Path -eq `$exe }
  `$app | ForEach-Object { [void]`$_.CloseMainWindow() }
  `$app | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
  Get-Process | Where-Object { `$_.Path -eq `$exe } | Stop-Process -Force
  if (`$$(-not $Restart)) {
    Start-Process -FilePath '$Installer' -ArgumentList '/S' -Wait
    # Pre-place the service runtime so `service install` finds it instead of downloading it.
    `$runtime = Join-Path `$env:USERPROFILE '.t3\runtime\versions\$version'
    if (-not (Test-Path (Join-Path `$runtime '.install-complete'))) {
      `$unpack = "`$runtime.unpack"
      Remove-Item -Recurse -Force `$runtime, `$unpack -ErrorAction SilentlyContinue
      New-Item -ItemType Directory -Force `$unpack | Out-Null
      & "`$env:SystemRoot\System32\tar.exe" -xf '$runtimeZip' -C `$unpack
      Move-Item (Get-ChildItem `$unpack -Directory | Select-Object -First 1).FullName `$runtime
      Remove-Item -Recurse -Force `$unpack
      Set-Content -Path (Join-Path `$runtime '.install-complete') -Value '$version' -NoNewline
    }
    & "`$env:USERPROFILE\.t3\bin\t3.cmd" $($serviceArgs -join ' ')
  }
  # Open the app only once the service's server owns ~/.t3. An app that starts first runs its
  # own server, and the service then waits, reported as "needs an update or repair".
  `$runtimeJson = Join-Path `$env:USERPROFILE '.t3\userdata\server-runtime.json'
  for (`$i = 0; `$i -lt 90; `$i++) {
    try {
      `$owner = Get-Process -Id (Get-Content `$runtimeJson -Raw | ConvertFrom-Json).pid -ErrorAction Stop
      if (`$owner.Path -like '*\.t3\runtime\versions\*') { break }
    } catch {}
    Start-Sleep -Seconds 1
  }
  Start-Process -FilePath `$exe
  Start-Sleep -Seconds 5
  `$status = (& "`$env:USERPROFILE\.t3\bin\t3.cmd" service status) -join ' '
  `$msg = if (`$status -match 'needs') { 'T3 Code $version installed, but the service needs attention: see t3-fork-builds\update.log' } else { 'T3 Code $version installed and running' }
  Write-Host `$msg
  node 'C:/Users/Nathan/agentfiles/notify.mjs' `$msg
} finally {
  Stop-Transcript | Out-Null
  schtasks /delete /tn t3-fork-update /f | Out-Null
}
"@ | Set-Content -Path $stage2 -Encoding UTF8

schtasks /create /tn t3-fork-update /sc once /st 23:59 /f /tr "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$stage2`"" | Out-Null
schtasks /run /tn t3-fork-update | Out-Null
Write-Host "Installing $version in the background: T3 Code will close and reopen in a few seconds. Log: $log"
