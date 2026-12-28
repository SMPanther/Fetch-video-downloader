# Fetch

<p align="center"><img alt="Fetch logo" width="94" src="build/icon.png"></p>
<p align="center"><strong>Download videos and playlists, recover interrupted transfers and work with local media.</strong></p>
<p align="center">
<a href="https://github.com/SMPanther/Fetch-video-downloader/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/SMPanther/Fetch-video-downloader?color=f9824b"></a>
<a href="https://github.com/SMPanther/Fetch-video-downloader/actions/workflows/ci.yml"><img alt="Build and test" src="https://github.com/SMPanther/Fetch-video-downloader/actions/workflows/ci.yml/badge.svg"></a>
<a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/Fetch_source-MIT-584c95"></a>
</p>

## Download Fetch 2.0

| Device | Installer |
| --- | --- |
| Windows x64 | [Windows setup](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/Fetch.Setup.2.0.0.exe) · unsigned |
| Android 10+ · all supported CPUs | [Universal signed APK](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/Fetch-Android.apk) |
| Recent Android phones | [Smaller ARM64 APK](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/Fetch-arm64-v8a.apk) |
| Older 32-bit ARM devices | [ARMv7 APK](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/Fetch-armeabi-v7a.apk) |
| Android x86-64 | [x86-64 APK](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/Fetch-x86_64.apk) |

Choose the universal APK if you are unsure which processor your phone uses. Android requires confirmation to install. Check [SHA-256 digests](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v2.0.0/SHA256SUMS.txt) before installing. [All releases](https://github.com/SMPanther/Fetch-video-downloader/releases) · [Changelog](CHANGELOG.md)

<p align="center">
<img width="71%" src="docs/desktop.png" alt="Fetch desktop download screen">
<img width="22%" src="docs/android.png" alt="Fetch narrow mobile layout">
</p>

## If a link fails

Keep **Settings → Auto-update yt-dlp on startup** and **Retry failed links automatically** enabled. Fetch can recover while reading the link and after it enters the download queue. When extraction fails, Fetch checks the official engine release, verifies downloaded files and retries the same link. An interrupted transfer keeps its job ID and temporary directory. Actual byte resumption depends on the host and format.

| Situation | How Fetch responds |
| --- | --- |
| Extractor error | Check the selected yt-dlp channel, install a newer version if available and retry once. Recent checks can be reused. |
| YouTube still fails in Automatic mode | Offer a verified nightly build. Retry once more if you accept. |
| Network interruption | Retry after 2, 5 and 15 seconds. An offline queue waits for connectivity. |
| Requested format missing | Offer automatic fallback through the quality setting. When enabled, Fetch can choose best available and drop incompatible codec or language preferences. |
| Sign-in required, inaccessible content or insufficient space | Show the reason. Resolve it before retrying. |
| An update fails | Keep the previous working version. Use **Restore previous engine** when a prior release exists. |

**Tools → Engine health** checks the runtime, FFmpeg, storage and connectivity. The YouTube indicator reports your last successful request. **Settings → Updates** separates Fetch, yt-dlp and FFmpeg. Automatic is the default engine channel. Select Nightly to continue receiving development builds. Website changes and access restrictions can still prevent downloads.

## Using Fetch

1. Paste one or more links or share text to Fetch on Android. Choose **Review links**. Use content you own or have permission to save.
2. Choose available quality, container, language, optional subtitles and thumbnail. Use a chapter or a time range for a clip. For playlists, select checkboxes or a range such as `1, 3-8`. Size estimates depend on source metadata.
3. Add the selection to the queue. Click a priority label to change it, drag rows on desktop, schedule pending work, pause all or retry failed items. Scheduled starts require Fetch to be running.
4. **History** supports search, playback, opening files, SHA-256 comparison and separate file and record removal. **Tools** can process files already on your device.

| Capability | Windows | Android |
| --- | --- | --- |
| Concurrent items | Up to 6 | Up to 3, or one in battery saver |
| File location | Choose a folder | Downloads/Fetch or a folder granted through the Android picker |
| JavaScript | Deno included | QuickJS included |
| FFmpeg | Installed on demand, or use an existing installation | Included and updated with the APK |
| App updates | Download and restart | Verify the APK and open the system installer |
| Device features | System tray, shortcuts, optional shutdown prompt | Share menu, transfer notification, Wi-Fi policy, device lock |

[Full feature guide and limitations](docs/FEATURES.md) · [Build and contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Testing](docs/REVIEW.md)

## Local storage and privacy

Standard unfinished jobs, including their URLs, are saved locally to restore the queue. Treat pending links as sensitive. Enable private mode **before** adding a link to keep new jobs out of the persistent queue and history. This does not erase files you export. Up to 500 history entries are kept locally. Enable time-based history cleanup or clear it manually.

The engine connects to media sites, GitHub hosts update checks and the interface may load YouTube thumbnails. Desktop browser sessions are optional and off by default. Fetch has no account service or analytics backend.

Fetch source retains the [MIT license](LICENSE). See [third-party notices](docs/THIRD_PARTY.md) and [branding details](docs/BRANDING.md).
