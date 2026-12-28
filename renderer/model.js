'use strict';
const FetchModel = (() => {
  const defaults = {
    channel: 'auto',
    quality: 'best',
    format: 'auto',
    codec: 'auto',
    fallback: true,
    language: '',
    subLang: 'en',
    embed: false,
    speed: 0,
    limit: 3,
    autoRetry: true,
    private: false,
    days: 0,
    skip: true,
    number: true,
    group: true,
    clipboard: false,
    theme: 'system',
    accent: 'orange',
    compact: false,
    sound: false,
    notify: true,
    tray: false,
    scheduled: '',
    wifi: false,
    battery: false,
    budget: 0,
    verify: true,
    autoTools: true,
  };
  function parseTime(text) {
    if (!text) return 0;
    if (!/^\d{1,7}(?::[0-5]?\d){0,2}$/.test(text)) throw Error('Use seconds, mm:ss or hh:mm:ss.');
    return text.split(':').reduce((a, v) => a * 60 + Number(v), 0);
  }
  function formatTime(seconds) {
    const n = Math.max(0, Math.floor(seconds || 0)),
      pad = (v) => String(v).padStart(2, '0');
    return (n >= 3600 ? Math.floor(n / 3600) + ':' : '') + pad(Math.floor(n / 60) % 60) + ':' + pad(n % 60);
  }
  function size(bytes) {
    if (!(bytes > 0)) return 'Size unknown';
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
    return (bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i];
  }
  function range(text, count) {
    const indices = new Set();
    if (!text.trim()) return indices;
    for (const part of text.split(',')) {
      const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) throw Error('Choose numbers or ranges like 1, 3-8.');
      const from = +m[1],
        to = +(m[2] || m[1]);
      if (!from || to > count || to < from) throw Error('Select numbers between 1 and ' + count + '.');
      for (let n = from; n <= to; n++) indices.add(n - 1);
    }
    return indices;
  }
  function estimate(item, quality) {
    const map = item.sizes || {};
    if (quality === 'audio') return map.audio || 0;
    const best = Object.keys(map)
      .map(Number)
      .filter((n) => n > 0 && (quality === 'best' || n <= parseInt(quality)))
      .sort((a, b) => b - a)[0];
    return (best && map[best]) || item.bytes || 0;
  }
  function youtube(url) {
    try {
      return /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(new URL(url).hostname);
    } catch {
      return false;
    }
  }
  function kind(err) {
    const msg = String(err?.message || err);
    if (
      /sign.in|restricted|unavailable in|permission|unsupported|private video|storage|invalid|folder|500 items|metered|data limit|space|access denied|removed|FFmpeg required|age.restrict|cancelled/i.test(
        msg,
      )
    )
      return 'permanent';
    if (/network|offline|connection|timed out|429|rate.limit|try again in/i.test(msg)) return 'network';
    if (/quality|requested format/i.test(msg)) return 'format';
    return 'engine';
  }
  // Each operation closes over its original URL. Re-reading metadata and transferring use the same recovery policy.
  async function recover(run, { url, options, update, offer, wait, status, stopped = () => false }) {
    let retries = 0,
      checked = false,
      offered = false,
      fallback = false;
    for (;;) {
      if (stopped()) return { stopped: true };
      try {
        return await run(fallback);
      } catch (error) {
        if (stopped()) return { stopped: true };
        const cause = kind(error);
        if (cause === 'permanent' || !options.autoRetry) throw error;
        if (cause === 'network' && retries < 3) {
          const delay = [2, 5, 15][retries++];
          status('Network interrupted · retrying in ' + delay + 's');
          await wait(delay * 1000);
          continue;
        }
        if (cause === 'format' && options.fallback && !fallback) {
          fallback = true;
          status('Trying available formats…');
          continue;
        }
        if (!checked && options.autoEngine && cause !== 'network') {
          checked = true;
          status('Checking yt-dlp before retrying…');
          const channel = options.channel === 'nightly' ? 'nightly' : 'stable';
          let ok = false;
          try {
            ok = await update(channel);
          } catch {}
          status(ok ? 'Retrying original link…' : 'Update unavailable · retrying current engine…');
          await wait(350);
          continue;
        }
        if (checked && !offered && options.channel === 'auto' && youtube(url) && cause === 'engine') {
          offered = true;
          if (await offer()) {
            status('Verifying nightly build…');
            if (await update('nightly')) continue;
          }
        }
        throw error;
      }
    }
  }
  function restore(rows) {
    return (Array.isArray(rows) ? rows : [])
      .filter(
        (x) =>
          x &&
          /^[0-9a-f-]{36}$/.test(x.id) &&
          /^https?:\/\//.test(x.url) &&
          !x.private &&
          x.status !== 'done',
      )
      .map(({ ui, progress, discard, ...x }) => ({
        ...x,
        status: ['paused', 'error'].includes(x.status) ? x.status : 'queued',
      }));
  }
  return { defaults, parseTime, formatTime, size, range, estimate, youtube, kind, recover, restore };
})();
if (typeof module !== 'undefined') module.exports = FetchModel;
