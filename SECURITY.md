# Reporting a security issue

Use [private vulnerability reporting](https://github.com/SMPanther/Fetch-video-downloader/security/advisories/new) to report a suspected security issue. Include the Fetch version, OS, impact and a minimal description. Remove signed URLs, personal file paths, account identifiers and all credentials.

Use the latest stable release and check the SHA-256 digest against the release checksum file. Windows builds currently have no Authenticode signature. Android releases use the Fetch signing certificate with this SHA-256 fingerprint.

```
54ac238b0d638b344ee628fb98db6aecee0721957e3fff2e02414f6c54747e8e
```

Only enable browser session access for sites and material you trust. This passes the browser choice to yt-dlp. Disable it when finished. Use the app only with links you trust. Local network destinations can be reached from the downloader.

The release workflow uses a local signing key. Keep the key, its password and any backups out of Git and issue reports. The CI workflow runs without signing material.

Non-private pending jobs include full links in on-device storage so they can be restored. Use private mode before adding sensitive links. The biometric gate on Android is a screen lock. It does not encrypt media, links or history. Exported files remain accessible through their destination folder.
