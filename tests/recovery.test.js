'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../renderer/model');
const { downloadArgs, entries } = require('../lib/core');
const url = 'https://www.youtube.com/watch?v=local-fixture';
function recovery(patch = {}) {
  return {
    url,
    options: { ...M.defaults, autoEngine: true },
    status: () => {},
    update: async () => true,
    wait: async () => {},
    offer: async () => false,
    ...patch,
  };
}
for (const stage of ['metadata', 'download']) {
  test(stage + ' failure updates stable then retries exactly the original URL and ID', async () => {
    const spec = { url, id: '123', format: '1080p' };
    const events = [];
    const result = await M.recover(
      async () => {
        events.push([stage, spec.url, spec.id, spec.format]);
        if (events.length === 1) throw Error('Extractor compatibility error');
        return 'success';
      },
      recovery({
        update: async (channel) => {
          events.push(channel);
          return true;
        },
      }),
    );
    assert.equal(result, 'success');
    assert.deepEqual(events, [[stage, url, '123', '1080p'], 'stable', [stage, url, '123', '1080p']]);
  });
}
test('nightly requires explicit consent and retries are bounded', async () => {
  let attempts = 0;
  const checks = [];
  await assert.rejects(
    M.recover(
      async () => {
        attempts++;
        throw Error('Extractor failed');
      },
      recovery({
        offer: async () => true,
        update: async (channel) => {
          checks.push(channel);
          return true;
        },
      }),
    ),
    /Extractor failed/,
  );
  assert.deepEqual(checks, ['stable', 'nightly']);
  assert.equal(attempts, 3);
});
test('retry still uses installed engine when release feed fails', async () => {
  let attempts = 0;
  const result = await M.recover(
    async () => {
      if (!attempts++) throw Error('Site changed');
      return 42;
    },
    recovery({
      update: async () => {
        throw Error('offline');
      },
    }),
  );
  assert.equal(result, 42);
});
test('no unnecessary update for sign-in or disk space', async () => {
  for (const message of ['Sign-in required', 'Insufficient storage']) {
    let attempts = 0;
    await assert.rejects(
      M.recover(async () => {
        attempts++;
        throw Error(message);
      }, recovery()),
    );
    assert.equal(attempts, 1);
  }
});
test('pausing the item while checking prevents a retry', async () => {
  let stop = false,
    attempts = 0;
  const result = await M.recover(
    async () => {
      attempts++;
      throw Error('Extractor failed');
    },
    recovery({
      stopped: () => stop,
      update: async () => {
        stop = true;
      },
    }),
  );
  assert.ok(result.stopped);
  assert.equal(attempts, 1);
});
test('network retries back off and stop', async () => {
  const waits = [];
  await assert.rejects(
    M.recover(
      async () => {
        throw Error('Connection lost');
      },
      recovery({ wait: async (n) => waits.push(n) }),
    ),
  );
  assert.deepEqual(waits, [2000, 5000, 15000]);
});
test('quality fallback is tried once', async () => {
  const result = await M.recover(async (fallback) => {
    if (!fallback) throw Error('Quality unavailable');
    return 'best';
  }, recovery());
  assert.equal(result, 'best');
});
test('preview carries sizes, language, chapter and subtitle metadata', () => {
  const [item] = entries(
    {
      title: 'Test',
      duration: 50,
      id: 'A',
      formats: [
        { height: 720, filesize: 4000 },
        { vcodec: 'none', language: 'en', filesize: 500 },
      ],
      subtitles: { de: [] },
      chapters: [{ title: 'Start', start_time: 0, end_time: 10 }],
    },
    url,
  );
  assert.equal(M.estimate(item, '720p'), 4500);
  assert.deepEqual(item.audio, ['en']);
  assert.deepEqual(item.subs, ['de']);
  assert.deepEqual(item.chapters, [['Start', 0, 10]]);
});
test('advanced yt-dlp options preserve the link and selected clip', () => {
  const args = downloadArgs(
    {
      url,
      format: '2160p',
      container: 'mkv',
      codec: 'av1',
      language: 'en',
      subtitles: true,
      subLang: 'es',
      embed: true,
      start: 10,
      end: 80,
      speed: 512,
      thumbnail: 'jpg',
    },
    { runtime: 'deno.exe' },
    'ffmpeg',
    'work',
  );
  for (const arg of [
    '--js-runtimes',
    'deno:deno.exe',
    '--embed-subs',
    '--download-sections',
    '*10-80',
    '512K',
    '--remux-video',
    '--write-thumbnail',
  ])
    assert.ok(args.includes(arg));
  assert.deepEqual(args.slice(-2), ['--', url]);
});
test('playlist ranges are unique, bounded and one-based', () => {
  assert.deepEqual([...M.range('1,3-5,4', 6)], [0, 2, 3, 4]);
  assert.throws(() => M.range('5-1', 10));
  assert.throws(() => M.range('1-99', 10));
  assert.equal(M.parseTime('1:04:12'), 3852);
  assert.throws(() => M.parseTime('60:76'));
});
test('queue restoration excludes private and finished items', () => {
  const id = 'a'.repeat(36);
  const rows = M.restore(
    ['active', 'done', 'paused', 'error']
      .map((status) => ({ id, status, url }))
      .concat({ id, status: 'queued', private: true, url }),
  );
  assert.deepEqual(
    rows.map((j) => j.status),
    ['queued', 'paused', 'error'],
  );
});
