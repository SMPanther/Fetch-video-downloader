'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mediaUrl, newer, preferences, options, entries, downloadArgs, progress } = require('../lib/core');
const { validateAsset } = require('../lib/tools');
const link = 'https://example.org/video?v=112&list=5';
test('accept only media web links without inline credentials', () => {
  assert.equal(mediaUrl(link), link);
  for (const bad of ['file:///doc', '--help', 'https://me@example.org', 'a\nb', null, 'ftp://a'])
    assert.throws(() => mediaUrl(bad));
});
test('compare numeric stable release tags, including optional fourth field', () => {
  assert.equal(newer('2026.12.01', '2026.9.20'), true);
  assert.equal(newer('2026.12.01', '2026.12.1'), false);
  assert.equal(newer('v1.10.1', '1.9.0'), true);
  assert.equal(newer('1.0.2', '1.0.2.1'), false);
  assert.throws(() => newer('latest', '1.0.0'));
});
test('preferences cannot set download targets or pass arbitrary browser names', () => {
  const next = preferences(
    { autoApp: true },
    { autoApp: false, autoEngine: 42, folder: 'elsewhere', cookiesBrowser: 'unknown' },
  );
  assert.deepEqual(next, { autoApp: false });
  assert.equal(options(next).includes('--cookies-from-browser'), false);
});
test('single videos retain the original page and playlists omit unavailable items', () => {
  assert.equal(entries({ title: 'A', url: 'https://example.org/temporary' }, link)[0].url, link);
  assert.deepEqual(entries({ entries: [null, { title: 'B', url: link }, { url: 'bad' }] }, link), [
    { title: 'B', url: link },
  ]);
});
test('downloads isolate one video, use the selected quality and separate options from links', () => {
  const args = downloadArgs({ url: link, format: '720p', subtitles: true }, {}, 'ffmpeg', 'work');
  assert.deepEqual(args.slice(-2), ['--', link]);
  for (const flag of [
    '--ignore-config',
    '--no-playlist',
    '--no-overwrites',
    '--write-subs',
    'bv[height<=720]+ba/b[height<=720]',
  ])
    assert.ok(args.includes(flag));
  assert.throws(() => downloadArgs({ url: link, format: 'audio' }, {}, null, 'work'));
});
test('progress handles unknown size and caps the displayed percent', () => {
  assert.deepEqual(progress('FETCH_PROGRESS: 42.0%| 8MiB/s| 00:10|NA'), {
    percent: 42,
    speed: '8MiB/s',
    eta: '00:10',
    total: '',
  });
  assert.equal(progress('FETCH_PROGRESS:101%|||').percent, 100);
});
test('engine updates require matching upstream, size limit and SHA-256 metadata', () => {
  const asset = {
    browser_download_url: 'https://github.com/yt-dlp/yt-dlp/releases/download/1.0.0/yt-dlp',
    digest: 'sha256:' + 'a'.repeat(64),
    size: 1000,
  };
  validateAsset('yt-dlp/yt-dlp', asset, 1001);
  for (const variant of [
    { digest: null },
    { browser_download_url: 'https://example.org/' },
    { size: 2000 },
  ])
    assert.throws(() => validateAsset('yt-dlp/yt-dlp', { ...asset, ...variant }, 1001));
});
