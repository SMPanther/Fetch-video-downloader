# Fetch

<p align="center"><img alt="Fetch logo" width="96" src="build/icon.png"></p>
<p align="center"><strong>A video and playlist download manager for Windows and Android</strong></p>
<p align="center">
  <a href="https://github.com/SMPanther/Fetch-video-downloader/releases/latest"><img alt="Current release" src="https://img.shields.io/github/v/release/SMPanther/Fetch-video-downloader?color=f9824b"></a>
  <a href="https://github.com/SMPanther/Fetch-video-downloader/actions/workflows/ci.yml"><img alt="Build and test" src="https://github.com/SMPanther/Fetch-video-downloader/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Fetch source license" src="https://img.shields.io/badge/Fetch_source-MIT-584c95"></a>
</p>

Paste a video or playlist link, pick a quality and add it to the queue. Fetch shows progress for each item and keeps a searchable history of completed downloads. Use Fetch only for content you own or have permission to download.

## Download Fetch 1.2.0

| Platform | Download | Installation |
| --- | --- | --- |
| Windows x64 | [Windows installer](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v1.2.0/Fetch.Setup.1.2.0.exe) | Run the installer. This build has no Windows publisher signature. |
| Android 10 and up | [Signed Android APK](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v1.2.0/Fetch-Android.apk) | Open the APK on your phone. Android may request permission for the browser or file manager to install apps. |
| Linux | [Build from source](CONTRIBUTING.md) | Install Python and FFmpeg for your distribution. |

[All releases](https://github.com/SMPanther/Fetch-video-downloader/releases) · [SHA-256 checksums](https://github.com/SMPanther/Fetch-video-downloader/releases/download/v1.2.0/SHA256SUMS.txt) · [Changes in 1.2](CHANGELOG.md)

<p align="center">
  <img width="71%" src="docs/desktop.png" alt="Desktop layout with the video link field, quality selector, subtitle control and queue">
  <img width="22%" src="docs/android.png" alt="Phone layout with the same controls and bottom navigation">
</p>

## Using Fetch

1. Use **Paste** or enter a video or playlist URL. Fetch reads up to 500 items and asks before queuing multiple videos.
2. Choose **Best quality**, a maximum of 1080p, 720p or 480p, or **MP3 audio**. English subtitles are optional and depend on the source.
3. Choose **Add to queue**. You can pause, resume, retry or remove individual items. Resuming depends on the host and format. Unfinished queues last for the current session.
4. Use **History** to search completed files. The folder button reveals a file on desktop. The play button opens it on Android. Clearing history leaves files on disk.

| Feature | Desktop | Android |
| --- | --- | --- |
| Active transfers | Up to three | One at a time |
| Destination | Choose a local folder | Downloads/Fetch |
| FFmpeg | Detected on PATH or installed on demand on Windows | Included with Python and QuickJS |
| Browser session | Optional, off by default | Unavailable |
| Delete a file | Move to trash after confirmation | Delete the selected media after confirmation |
| Fetch updates | Windows can download updates and prompt to restart. Linux opens the release page. | Opens the official release for manual installation |

## Updates and troubleshooting

Go to **Settings → Updates** to see both installed versions. Use **Check** beside **yt-dlp** to look for a stable release. When a newer one exists, choose **Update yt-dlp**. Automatic engine updates run on startup by default. Fetch verifies the upstream SHA-256 digest and checks the installed version. A failed download keeps the previous engine.

**Fetch** has its own startup switch and **Check** button. These controls work independently of yt-dlp. On Windows, finish your transfers before restarting to install an update.

- If a link fails, check access in your browser and update yt-dlp. Some sites require a supported [JavaScript runtime](https://github.com/yt-dlp/yt-dlp/wiki/EJS) or a session. Availability depends on the site.
- Windows can download FFmpeg on first use. If setup fails, check **Settings → Downloads**. MP3 and separate audio/video merging require FFmpeg.
- Android supports ARM64, ARMv7 and x86-64. Keep Android System WebView current. Use Back to minimize Fetch while a download runs. Force-stopping the app ends transfers. Keep space available for a temporary copy during export.
- The interface previews above use test data in desktop and phone-sized browser windows. The Android build needs further testing on physical devices.

## Privacy and development

The queue runs locally. Fetch stores settings and up to 500 history entries on the device. The new history format omits source links. Older history may retain URLs until cleared. The engine communicates with the sites you choose. Update checks contact GitHub. Fetch has no account service or analytics backend.

Read the [build and contribution guide](CONTRIBUTING.md), [security policy](SECURITY.md), [review notes](docs/REVIEW.md) and [branding details](docs/BRANDING.md). Fetch source is available under the [MIT license](LICENSE). Bundled components retain their own licenses and are listed in [third-party notices](docs/THIRD_PARTY.md).
