# Third-party components

Fetch retains its original MIT license. The following upstream projects supply the tools and runtimes used by the releases.

| Component | Where used | Upstream code and notices |
| --- | --- | --- |
| yt-dlp 2026.12.12 | Windows executable and portable Python script for Android and Linux | [Release assets](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12) · [Source and licensing notes](https://github.com/yt-dlp/yt-dlp/tree/2026.12.12#license) |
| Deno 2.9.10 | Bundled Windows JavaScript runtime | [Source and MIT license](https://github.com/denoland/deno/tree/v2.9.10) |
| Electron | Desktop application runtime | [Electron](https://github.com/electron/electron/tree/v45.8.2) and accompanying Chromium notices in the distribution |
| electron-builder and electron-updater | Windows installation and updates | [Source](https://github.com/electron-userland/electron-builder) |
| youtubedl-android 0.18.1 | Android bridge, Python, QuickJS and FFmpeg packages | [Project](https://github.com/yausername/youtubedl-android) · [Native build sources](https://github.com/yausername/youtubedl-android/tree/master) |
| FFmpeg | Audio extraction, merging and subtitle conversion | [FFmpeg](https://ffmpeg.org/) · [Windows build releases](https://github.com/GyanD/codexffmpeg/releases) |
| Gradle Wrapper | Android builds | [Gradle 8.11](https://github.com/gradle/gradle/tree/v8.11.0) |

Windows can fetch a verified FFmpeg essentials build on demand. Android ships the native dependencies in the APK. Desktop npm dependencies and Android dependencies are recorded in the package lock and Gradle files.
