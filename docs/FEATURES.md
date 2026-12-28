# Fetch 2.0 feature guide

## Recovering a link

Both the first metadata request and each queued transfer use the same recovery function. The engine runs with the original URL and the same job identifier. If an extractor fails, **Automatic** checks the stable release and retries. If YouTube extraction still fails you can accept a nightly engine. **Stable** and **Nightly** stay on their chosen channel. Automatic can return to stable on the next launch. A recent successful check may be reused for 20 seconds. There is no endless retry loop.

An update is accepted after matching the upstream release hash and version. Fetch keeps its previous engine if a download fails. Server errors, content access rules, changing sites, unsupported codecs and unavailable media can still prevent a download. A new version cannot guarantee YouTube compatibility. Only use an optional browser session for media you are allowed to save.

**Tools → Check all** checks the runtime, FFmpeg and release information. **Repair components** refreshes yt-dlp, checks Deno and can reinstall missing Windows FFmpeg. Android native runtime components are delivered with the app. Reinstalling the signed APK can restore packaged files. Review a short, local diagnostic log before opening the bug form. Avoid putting tokens or sensitive URLs in reports.

## Reviewing links

- Enter up to 100 links at once. One playlist can return up to 500 items. Choose all, none, individual rows or ranges such as `2, 5-12`. Duplicate detection uses media identifiers when available. The duplicate skip option applies to batches.
- Single-video previews show details supplied by the extractor. YouTube thumbnails may appear in previews, queue and history. Some playlists provide only flat metadata, so sizes, language lists and individual resolution estimates can be missing. Size and ETA displays are estimates. Common quality caps extend to 8K.
- Choose a container, an available codec preference and an audio language. Audio-only mode supports MP3, M4A, Opus, WAV and FLAC. Codec filtering selects an existing track. The conversion tool handles local transcoding.
- Choose subtitles and whether to embed them. Thumbnail sidecars support PNG and JPG when provided by the source. The file name field applies to individual videos. Use chapter checkboxes for separate clips or enter start and end times for a single range.
- Enable grouping and numbering for playlists. Files are created separately. Available storage is checked against the estimate before transfers when size data exists. External storage providers can have different quotas.

## Queue and display

Use status filters for active, queued, paused, completed and failed jobs. Pause all, resume all, retry failed or change an individual item's priority. Drag rows on desktop to reorder. Scheduling applies to pending jobs, with a single local start time. Fetch must remain running. The speed setting is a per-item limit in KB/s. The graph summarizes reported rates from active jobs.

Non-private queue entries survive a restart. Partial files can resume where the server supports it. Old temporary folders can be reclaimed after seven days, earlier through Settings or by Android cache management. History retains up to 500 entries. Clearing it leaves exported files intact. Record SHA-256 to compare a file with the version first recorded locally. This identifies subsequent changes and does not authenticate the source.

Select light, dark, system or AMOLED with an accent and list density. Copy the exported settings text to transfer preferences. Browser session selection, device lock, schedule, clipboard access and shutdown are device-specific. Private mode applies to new jobs, skips persistent history and does not remove completed files. Existing saved jobs can contain source URLs.

## Platform controls

**Windows** supports Ctrl+L for the link field, Ctrl+Enter to review, and Ctrl+1 through Ctrl+4 to change sections. Choose the tray option for minimized windows. Shutdown requires a confirmation after the queue completes. FFmpeg is detected or downloaded on demand. Updates can be checked in Settings.

**Android** receives text from Share, supports optional clipboard link detection at launch, and can use a folder or SD card granted through the Android file picker. Notifications control a transfer and the in-app indicator returns to Downloads. Battery saver limits concurrency. The Wi-Fi switch and daily mobile limit use periodic connectivity and app traffic samples. These controls are approximate and can overshoot, especially while backgrounded. Android can limit or terminate background activity. Force-stop ends the current session. Reopen Fetch to restore saved work.

Device lock uses the system biometric or device credential prompt. Keep WebView updated. In-app APK updates compare hashes, package identity, version and the installed signing certificate, then request Android installation approval. FFmpeg and QuickJS updates on Android arrive through signed app releases.

## Local media

Preview media supported by the operating system or desktop player. Select **Tools** to view metadata, convert containers, target an approximate size, trim, merge compatible streams, extract a PNG, attach or remove subtitles and attempt container repair. Trim boundaries can snap to keyframes. Repair requires readable streams. Keep enough space for working copies and exports. Source files remain in place.
