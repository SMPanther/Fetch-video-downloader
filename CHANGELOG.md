# Changelog

## 2.0.0

- Retry failed link resolution and downloads using the same link and job. Check stable or nightly releases, verify files and retain a rollback option.
- Add Deno on Windows, runtime health checks, FFmpeg checks, network backoff and quality fallback.
- Review batches, choose playlist ranges, output settings, languages, subtitles, chapter clips and thumbnails.
- Restore unfinished jobs, filter by status, change priorities, schedule downloads and monitor transfer speed.
- Add local playback, conversion, approximate compression, trimming, merging, frame extraction, subtitle changes, metadata and container repair.
- Add themes, private mode, history cleanup, settings transfer and local file hash comparison.
- Add Android sharing, storage picker, network preferences, notification controls, device lock, verified app updates and per-architecture APKs.
- Add Windows tray support, keyboard navigation and optional shutdown confirmation.

## 1.2.0

- Added an Android app with a phone layout, bottom navigation, local file export and transfer notification.
- Redesigned desktop navigation, download controls, queue, searchable history and settings.
- Added a new Fetch logo and launcher icons.
- Added separate startup preferences and manual update checks for Fetch and yt-dlp.
- Bundled yt-dlp 2026.12.12. Engine updates verify the published digest and installed version.
- Isolated partial files, protected existing output names and added confirmation for file removal.
- Updated Electron, the package lock and Windows installer generation. Added tests and continuous integration.

## Earlier versions

See [1.1.0](https://github.com/SMPanther/Fetch-video-downloader/releases/tag/v1.1.0) and [1.0.0](https://github.com/SMPanther/Fetch-video-downloader/releases/tag/v1.0.0).
