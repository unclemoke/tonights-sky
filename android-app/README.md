# Tonight's Sky App (Android)

The Tonight's Sky page (`../site/`) as a sideloaded Android app, plus one thing the website can't do: **notifications for
rare sights**, worked out on the phone itself. No server, no account, no app store.

- **Evening digest:** one notification about an hour before sunset, listing the night's sights (through the next dawn)
  if there are any.
- **Moment of:** a heads-up shortly before each sight.
- **Sights:** twilight "jellyfish" launches and other night launches from nearby sites, bright high ISS passes,
  Starlink trains, and aurora (naked eye overhead likely / camera at the horizon possible, from the Kp your geomagnetic
  latitude needs). Each one can be picked for the digest, the moment-of alert, or both, at dusk and/or dawn.
- About every 30 minutes (Android's WorkManager) a background job finds where the phone is, fetches from the same
  sources as the page, decides with the page's own code, and sets exact-time local notifications. The rules are in
  `runner/alerts.js` (its header comment lists them) and are tested by `npm test`.
- The home-screen icon shows tonight's Moon phase (30 steps). It can be switched off in the panel.
- Android 8.0 (API 26) and up; built for API 37. Phones only (ARM).

The page is the site's own files, copied at build time; nothing of the page is forked. The only app-only code is
`web/` (the Notifications panel and a native location helper), linked into the copy's `index.html` by the build and
inert anywhere but inside the app (`window.Capacitor`).

## Files

| Path | What |
|---|---|
| `build.ps1` | Builds the APK (debug, or `-Release`), optionally installs it (`-Install`) |
| `capacitor.config.json` | App id and name; the background job's settings (`BackgroundRunner`) |
| `tools/build_www.mjs` | `www/` = `../site/` (minus `sw.js`, `precache.json`) + darkness tiles + `web/` + `runner.js` bundled |
| `runner/runner.js` | The background job: where, fetch, decide, schedule (bundled with esbuild into `www/runner.js`) |
| `runner/alerts.js` | The alert rules, using the page's `sky.js`, `merit.js`, `events.js`, `sgp4lite.js`, `online.js` |
| `runner/shims.js` | What the page's code expects from a browser, for the runner's QuickJS engine |
| `web/notify.js`, `web/notify.css`, `web/geo.js` | The Notifications panel, and device location through Android's own location service |
| `android/` | The Android project (Capacitor 9). Hand-made parts: `app/src/main/AndroidManifest.xml`, `java/.../{MainActivity, SkyApplication, SkyAppPlugin, MoonIcon}.java`, `res/` icons |
| `tools/make_app_icons.py` | The launcher icons: the site's Moon photo at 30 phases |
| `tools/dry_run.mjs` | Runs the bundled job under Node against the live sources: what would the phone schedule now? |
| `test/test_alerts.mjs` | The alert rules with canned data (`npm test`) |

## Building

Needs Node.js, **JDK 21** (`JAVA_HOME`) and the **Android SDK** (`ANDROID_HOME`) with SDK Platform 37 and Build-Tools
37. Gradle comes from the project's wrapper. Optional: a `build.local.ps1` next to `build.ps1` (git-ignored) can set
`$tools` (a folder holding `jdk-21*` and `sdk\`) and `$dark` (a folder with built sky-darkness tiles, see the main
README). Without tiles the app's darkness map stays empty.

```powershell
cd android-app
.\build.ps1 -Install
```

That builds the debug app (`...tonightssky.debug`, "Sky App (test)", which installs next to the release one) and
installs it on a phone plugged in over USB with USB debugging on. Or copy `dist\tonights-sky-app-debug.apk` to the
phone and open it.

By hand: `node tools\build_www.mjs [--dark <tiles folder>]`, `npx cap sync android`, then in `android\`:
`.\gradlew.bat :app:assembleDebug` (**`:app:` only**: a bare `assembleDebug` also tries to package the background runner
as an .aar, which the Android Gradle plugin refuses).

## Release builds and your own copy

Android only installs an update signed with the **same key** as the installed app, so a fork can't update the
published app, and vice versa. For your own release:

1. Change the app id (`appId` in `capacitor.config.json`, `applicationId` and `namespace` in
   `android/app/build.gradle`, the strings in `android/app/src/main/res/values/strings.xml`, and the background
   job's label in `capacitor.config.json` and `web/notify.js`) and `SITE` in `web/notify.js` (where *Check for
   update* looks for `download/version.json`, and where "Add to calendar" links go).
2. Make a key with the JDK's keytool (keep it out of git, and back it up: lose it and the app can't be updated):
   `keytool -genkeypair -v -keystore my-release.jks -alias my-app -keyalg RSA -keysize 4096 -validity 36500`
3. Put `storeFile`, `storePassword`, `keyAlias` and `keyPassword` in `android\keystore.properties` (git-ignored).
4. `.\build.ps1 -Release` → `dist\tonights-sky-app.apk` and `dist\version.json`. Bump `versionCode` in
   `android\app\build.gradle` for every release, or phones refuse the update.

To offer it on your site, put both files in `site/download/` (git-ignored): `about.html#app` shows the download link
on Android phones once the APK is there, and the app's *Check for update* reads `version.json`.

Google is rolling out developer verification for apps installed outside the Play Store (globally in 2027): adb
installs stay exempt; installs from a website will need a verified developer or the phone owner's "advanced flow".
See developer.android.com/developer-verification.

## Making the alerts reliable on a phone

The panel checks notifications, exact alarms, location ("Allow all the time", or pick a fixed place) and battery
optimization, and takes you to each setting. Some makers stop background apps anyway: Samsung's "sleeping apps",
MediaTek's DuraSpeed (Ulefone and others). The panel flags DuraSpeed; for others see
[dontkillmyapp.com](https://dontkillmyapp.com).
