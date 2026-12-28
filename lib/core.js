'use strict';

const formats = ['best', '1080p', '720p', '480p', 'audio'];
const browsers = ['none', 'chrome', 'edge', 'brave', 'firefox'];
function mediaUrl(value) {
  if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x20\\]/.test(value))
    throw Error('Invalid link.');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Use an HTTP or HTTPS link without embedded credentials.');
  return url.href;
}
function newer(tag, installed) {
  function parts(v) {
    if (typeof v !== 'string' || !/^v?\d{1,6}(\.\d{1,6}){2,3}$/.test(v))
      throw Error('Unrecognized version.');
    return v.replace(/^v/, '').split('.').map(Number);
  }
  const a = parts(tag),
    b = parts(installed);
  for (let i = 0; i < 4; i++) {
    const n = (a[i] || 0) - (b[i] || 0);
    if (n) return n > 0;
  }
  return false;
}
function preferences(saved, changes) {
  const out = { ...saved };
  for (const key of ['autoEngine', 'autoApp', 'subtitlesDefault']) {
    if (typeof changes?.[key] === 'boolean') out[key] = changes[key];
  }
  if (browsers.includes(changes?.cookiesBrowser)) out.cookiesBrowser = changes.cookiesBrowser;
  return out;
}
function options(settings) {
  const args = ['--ignore-config', '--no-plugin-dirs', '--socket-timeout', '25'];
  if (settings.cookiesBrowser !== 'none' && browsers.includes(settings.cookiesBrowser)) {
    args.push('--cookies-from-browser', settings.cookiesBrowser);
  }
  return args;
}
function entries(info, original) {
  const items = info.entries || [info];
  const result = [];
  for (const item of items) {
    if (!item) continue;
    try {
      const url = mediaUrl(info.entries ? item.webpage_url || item.url : original);
      result.push({ title: String(item.title || new URL(url).hostname).slice(0, 250), url });
    } catch {
      /* Unavailable playlist items have no usable link. */
    }
  }
  if (!result.length) throw Error('No playable entries found.');
  return result;
}
function downloadArgs(job, settings, ffmpeg, work) {
  const { format, subtitles, url } = job;
  if (!formats.includes(format)) throw Error('Unknown format.');
  const args = [
    ...options(settings),
    '--no-playlist',
    '--no-overwrites',
    '--newline',
    '--progress',
    '--progress-delta',
    '0.4',
    '--no-simulate',
    '--windows-filenames',
    '--paths',
    work,
    '--output',
    '%(title).115B [%(id).32B] [' + format + '].%(ext)s',
    '--print',
    'after_move:FETCH_FILE:%(filepath)j',
    '--progress-template',
    'download:FETCH_PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._total_bytes_str)s',
  ];
  if (ffmpeg) args.push('--ffmpeg-location', ffmpeg);
  const cap = format === 'best' ? '' : '[height<=' + parseInt(format, 10) + ']';
  if (format === 'audio') {
    if (!ffmpeg) throw Error('Install FFmpeg to export MP3.');
    args.push('-x', '--audio-format', 'mp3');
  } else args.push('-f', (ffmpeg ? 'bv' + cap + '+ba/' : '') + 'b' + cap);
  if (subtitles === true) {
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'en.*,en');
    if (ffmpeg) args.push('--convert-subs', 'srt');
  }
  return args.concat('--', mediaUrl(url));
}
function progress(line) {
  if (!line.startsWith('FETCH_PROGRESS:')) return;
  const [p, speed, eta, total] = line
    .slice(15)
    .split('|')
    .map((s) => s.trim().replace(/^NA$/, ''));
  return { percent: Math.max(0, Math.min(100, parseFloat(p) || 0)), speed, eta, total };
}
function failure(raw) {
  if (/disk full|no space left|ENOSPC/i.test(raw)) return 'Out of storage. Free some space and retry.';
  if (/cookie|sign in|private video/i.test(raw)) return 'Sign-in required or browser session unavailable.';
  if (/unsupported url/i.test(raw)) return 'This link is unsupported. Try a direct video or playlist page.';
  if (/requested format/i.test(raw)) return 'That quality is unavailable. Try Best available.';
  if (/timed out|network|resolve host/i.test(raw)) return 'Check your connection and retry.';
  if (/ffmpeg/i.test(raw)) return 'Media conversion failed. Check FFmpeg in Settings.';
  return 'Could not read this video. Check access, the link and your yt-dlp version.';
}
module.exports = { mediaUrl, newer, preferences, options, entries, downloadArgs, progress, failure };
