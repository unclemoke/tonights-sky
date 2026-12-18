# Builds Tonight's Sky App.  From export\astro-web\android-app:
#   .\build.ps1              debug APK  -> dist\tonights-sky-app-debug.apk   (package ...tonightssky.debug, "Sky App (test)")
#   .\build.ps1 -Release     release APK -> dist\tonights-sky-app.apk        (signed if android\keystore.properties exists)
#   .\build.ps1 -Install     ...and install it on the phone plugged in over USB (adb)
# Needs JDK 21 (JAVA_HOME) and the Android SDK (ANDROID_HOME), and Node.js. The sky-darkness tiles come from ..\site\dark,
# else from $env:TONIGHTS_SKY_DARK (without them the app's darkness map is empty).
# This machine's defaults can go in build.local.ps1 (git-ignored, optional), which may set $tools (a folder holding a
# jdk-21* folder and sdk\) and $dark.
param([switch]$Release, [switch]$Install)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$tools = $null; $dark = $env:TONIGHTS_SKY_DARK
if (Test-Path "$PSScriptRoot\build.local.ps1") { . "$PSScriptRoot\build.local.ps1" }
if ($tools -and (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\javac.exe"))) { $env:JAVA_HOME = (Get-ChildItem "$tools\jdk-21*" -Directory | Select-Object -First 1).FullName }
if ($tools -and -not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$tools\sdk" }
if (-not $env:ANDROID_HOME -or -not $env:JAVA_HOME) { Write-Error "Set JAVA_HOME (JDK 21) and ANDROID_HOME (Android SDK), or `$tools in build.local.ps1" }
if (-not (Test-Path "android\local.properties")) { "sdk.dir=$($env:ANDROID_HOME -replace '\\', '\\' -replace ':', '\:')" | Set-Content -Encoding ascii "android\local.properties" }
if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund; if ($LASTEXITCODE) { exit 1 } }

if ($dark) { node tools\build_www.mjs --dark $dark } else { node tools\build_www.mjs }; if ($LASTEXITCODE) { exit 1 }
npx cap sync android; if ($LASTEXITCODE) { exit 1 }

Push-Location android
# :app only: assembling every module would also try to package the background runner as an .aar, which AGP refuses
$task = if ($Release) { ":app:assembleRelease" } else { ":app:assembleDebug" }
.\gradlew.bat $task --console=plain
$code = $LASTEXITCODE
Pop-Location
if ($code) { exit 1 }

New-Item -ItemType Directory -Force dist | Out-Null
if ($Release) {
  $apk = Get-ChildItem android\app\build\outputs\apk\release\*.apk | Sort-Object LastWriteTime | Select-Object -Last 1
  $out = if ($apk.Name -match "unsigned") { "dist\tonights-sky-app-unsigned.apk" } else { "dist\tonights-sky-app.apk" }
} else {
  $apk = Get-Item android\app\build\outputs\apk\debug\app-debug.apk
  $out = "dist\tonights-sky-app-debug.apk"
}
Copy-Item $apk.FullName $out -Force
if ($out -eq "dist\tonights-sky-app.apk") {        # for the app's "Check for update": publish next to the APK
  $g = Get-Content android\app\build.gradle -Raw
  $v = [ordered]@{ versionCode = [int][regex]::Match($g, 'versionCode (\d+)').Groups[1].Value
    versionName = [regex]::Match($g, 'versionName "([^"]+)"').Groups[1].Value; apk = "tonights-sky-app.apk" }
  $v | ConvertTo-Json -Compress | Set-Content -Encoding ascii dist\version.json
  Write-Host "dist\version.json: $($v.versionName) ($($v.versionCode))"
}
$mb = [math]::Round((Get-Item $out).Length / 1MB, 1)
Write-Host "$out ($mb MiB)"
if ((Get-Item $out).Length -gt 25MB) { Write-Warning "over Cloudflare's 25 MiB per-file limit: it can't be served from the site as is" }
if ($Install) { & "$env:ANDROID_HOME\platform-tools\adb.exe" install -r $out }
