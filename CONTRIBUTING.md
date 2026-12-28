# Working on Fetch

The shared HTML, CSS and JavaScript live in `renderer/`. Electron calls typed operations through the preload bridge. Android serves the same local assets in a WebView and handles native requests in `android/app/src/main/java/com/umer/fetch/`.

## Desktop

Use Node.js 24 with npm. On Linux install Python 3.12, FFmpeg and the usual Electron runtime libraries.

```sh
npm ci
npm test
npm audit
npm run predist   # Windows only, installs the pinned Deno package
npm start
```

Run `npm run dist` on Windows to build the x64 NSIS installer, blockmap and updater YAML in `dist/`. On Linux, use `npm run dist:linux`. Both commands disable automatic publishing. The Windows release process expects the original application ID and GitHub provider to stay stable.

## Android

Use JDK 17 or 21, Android SDK platform 35, build tools 34.0.0, and set ANDROID_HOME to the SDK directory.

```sh
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease
```

On Windows run `gradlew.bat` instead. Debug builds are in `app/build/outputs/apk/debug/`. The release task produces unsigned universal, ARM64, ARMv7 and x86-64 APKs. Use Android SDK apksigner with your own keystore for private builds. Only the maintainer's original signing identity can update installed official builds. Keep all credentials outside version control.

## Sending changes

- Keep links and remote titles out of HTML templates. Use text nodes and the native operation allowlist.
- Test video, playlist, empty queue, pause, retry, history and update controls with local or authorized material.
- Check shared layouts at 320 px, 390 px, tablet and desktop sizes. Include the OS and WebView or Electron version in a bug report.
- For a release, update the npm version and Android version code together. Verify Android signatures, Windows updater metadata, asset checksums and CI before publishing. Never attach signing material or private working files.

See [security reporting](SECURITY.md) for confidential reports.
