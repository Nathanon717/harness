# Builds this checkout as the Windows desktop app and installs it over the installed one.
# Only committed work is built. The desktop app runs its own server and refuses to open while
# the background service owns ~/.t3, so this also removes the service if one is installed.
#   powershell -ExecutionPolicy Bypass -File fork\update-app.ps1
#   ... -BuildOnly                                      # build, don't install
#   ... -Installer <path to an older T3-Code-x64.exe>   # roll back to a kept build
param([string]$Installer, [switch]$BuildOnly)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$builds = Join-Path $env:USERPROFILE 't3-fork-builds'
New-Item -ItemType Directory -Force $builds | Out-Null

if ($Installer) {
  $Installer = (Resolve-Path $Installer).Path
} else {
  Set-Location $repo
  if (git status --porcelain --untracked-files=no) {
    throw 'Commit or stash your changes first: only committed work is built.'
  }
  # Every build gets its own version, above the merged upstream release.
  $base = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
  $core = $base.Split('-')[0].Split('.')
  $version = '{0}.{1}.{2}-fork.{3}' -f $core[0], $core[1], ([int]$core[2] + 1), (Get-Date -Format 'yyyyMMddHHmm')
  $out = Join-Path $builds $version

  . "$env:APPDATA\vite-plus\env.ps1"
  # vp prefers the system Node when there is one; the build needs the pinned version.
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

  Get-ChildItem $builds -Directory | Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 3 | Remove-Item -Recurse -Force
  if ($BuildOnly) { Write-Host "Built $Installer"; return }
}

# Installing restarts the app, which ends whatever ran this script (often an agent inside
# T3 Code). So the install runs as a one-off scheduled task.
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
  Start-Process -FilePath '$Installer' -ArgumentList '/S' -Wait
  `$t3 = Join-Path `$env:USERPROFILE '.t3\bin\t3.cmd'
  if (((& `$t3 service status) -join ' ') -notmatch 'not installed') { & `$t3 service uninstall }
  Start-Process -FilePath `$exe
  `$msg = 'T3 Code installed and running'
  Write-Host `$msg
  node 'C:/Users/Nathan/agentfiles/notify.mjs' `$msg
} finally {
  Stop-Transcript | Out-Null
  schtasks /delete /tn t3-fork-update /f | Out-Null
}
"@ | Set-Content -Path $stage2 -Encoding UTF8

schtasks /create /tn t3-fork-update /sc once /st 23:59 /f /tr "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$stage2`"" | Out-Null
schtasks /run /tn t3-fork-update | Out-Null
Write-Host "Installing in the background: T3 Code will close and reopen in a few seconds. Log: $log"
