# Release checks

## Fetch 2.0

- Ran the Node suite for link validation, playlist and format behavior, metadata, version comparison, update policy, backoff, cancellation, original URL and ID reuse, and queue restoration.
- Simulated each native bridge with failed metadata and transfer requests. Verified that retries retained the original URL and download identifier. These tests use controlled data without requesting a third-party video.
- Installed official stable and nightly yt-dlp executables in an isolated Windows directory. Verified the rollback and restarted engine selection.
- Used a locally generated silent video to exercise the Windows queue, repeated downloads and media operations. Browser layout checks cover 320, 390, 768, 850 and 1140 pixel widths.
- Built and checked Android JVM tests and lint. Verified each APK's signature, version, architecture, alignment and bundled interface files.
- No Android phone or emulator was connected. Physical-device downloads, background restrictions, lock, SD cards, update installation and notification actions still need device tests. Live YouTube extraction was not exercised. Windows publisher signing was unavailable. Linux has no release build in this version.
- Dependency audits are a snapshot of reported findings. They cannot establish that the app is free from all defects.

## Fetch 1.2 review

The review covered the 1.1.0 desktop project, routine dependency checks, data handling, update behavior and the new Android build. This is a maintenance review with scoped tests. It does not certify the absence of security issues.

| Area | Finding and change |
| --- | --- |
| Updates | The previous startup routine could show success despite a failed engine update. Check and install now have distinct controls, failure states, a digest check and a version check. |
| File handling | The old cancellation path accepted destination lists from the interface. The host now owns the temporary directory and looks up completed files by history ID. Desktop exports use exclusive creation. |
| Input | The host validates web links, formats and browser choices. Single jobs explicitly disable playlist expansion. |
| App boundary | Electron uses a sandboxed renderer, restricted IPC sender, local content policy and blocked navigation. Android loads a small allowlist of packaged assets and rejects external navigation. |
| History | New history records omit original links. Clearing history and deleting a file are separate actions. |
| Dependencies | The previous production audit reported two moderate findings. The refreshed local npm audit returned zero at release preparation. |

## Validation and limits

- Tested version comparisons, URL validation, settings, playlist resolution, progress, format arguments and release metadata validation.
- Ran a Windows Electron startup check and verified a silent local video transfer against the original bytes.
- Checked the shared UI at 320, 390, 768, 850 and 1140 pixels wide with simulated host responses.
- Built Android debug and release packages. Ran JVM tests and Android lint, checked the signed APK and compared the packaged interface assets to source.
- Further checks should cover real phones, interrupted background transfers, large playlists and an installed upgrade between signed releases. Live third-party media sites, Linux packages and all browser-session combinations were outside this test run.
