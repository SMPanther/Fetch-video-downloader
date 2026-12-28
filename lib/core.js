'use strict';

const formats = [
  'best',
  '4320p',
  '2160p',
  '1440p',
  '360p',
  '240p',
  '144p',
  '1080p',
  '720p',
  '480p',
  'audio',
];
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
  if (settings.runtime) args.push('--js-runtimes', 'deno:' + settings.runtime);
  return args;
}
function entries(info, original) {
  const items = info.entries || [info];
  const result = [];
  for (const item of items) {
    if (!item) continue;
    try {
      const url = mediaUrl(info.entries ? item.webpage_url || item.url : original);
      const row = { title: String(item.title || new URL(url).hostname).slice(0, 250), url };
      const sizes = {},
        audio = new Set();
      let track = 0;
      for (const f of item.formats || []) {
        const bytes =
          f.filesize || f.filesize_approx || Math.round((f.tbr || 0) * 125 * (item.duration || 0));
        if (f.language && f.acodec !== 'none') audio.add(f.language);
        if (f.vcodec === 'none') track = Math.max(track, bytes);
        else if (f.height && f.vcodec !== 'none') sizes[f.height] = Math.max(sizes[f.height] || 0, bytes);
      }
      for (const h of Object.keys(sizes)) if (sizes[h]) sizes[h] += track;
      if (track) sizes.audio = track;
      if (item.id || item.duration || item.formats)
        Object.assign(row, {
          key: (item.extractor_key || item.ie_key || 'video') + ':' + String(item.id || '').slice(0, 120),
          duration: item.duration || 0,
          by: item.uploader || item.channel || '',
          image: item.thumbnail || item.thumbnails?.at(-1)?.url || '',
          playlist: info.entries ? String(info.title || 'Playlist').slice(0, 75) : '',
          position: item.playlist_index || result.length + 1,
          sizes,
          bytes: item.filesize || item.filesize_approx || 0,
          audio: [...audio],
          subs: [
            ...new Set([
              ...Object.keys(item.subtitles || {}),
              ...Object.keys(item.automatic_captions || {}),
            ]),
          ],
          chapters: (item.chapters || []).slice(0, 500).map((c) => [c.title, c.start_time, c.end_time]),
        });
      result.push(row);
    } catch {
      /* Unavailable playlist items have no usable link. */
    }
  }
  if (!result.length) throw Error('No playable entries found.');
  return result;
}
function downloadArgs(job, settings, ffmpeg, work) {
  const { format, subtitles, url } = job;
  if (!formats.includes(format) && !/^[1-9]\d{1,3}p$/.test(format)) throw Error('Unknown format.');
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
  const code = { h264: 'avc1', h265: 'hev1', vp9: 'vp', av1: 'av01' }[job.codec];
  const video = code ? '[vcodec^=' + code + ']' : '';
  const lang = /^[\w-]{2,30}$/.test(job.language || '') ? '[language=' + job.language + ']' : '';
  const audio = ['mp3', 'm4a', 'flac', 'opus', 'wav'].includes(job.container) ? job.container : 'mp3';
  if (
    !ffmpeg &&
    (format === 'audio' ||
      job.start ||
      job.end ||
      job.embed ||
      job.thumbnail ||
      ['mp4', 'mkv', 'webm'].includes(job.container))
  )
    throw Error('FFmpeg required. Use Repair in Settings.');
  if (format === 'audio') args.push('-f', 'ba' + lang + '/b' + lang, '-x', '--audio-format', audio);
  else {
    args.push('-f', (ffmpeg ? 'bv' + cap + video + '+ba' + lang + '/' : '') + 'b' + cap + video + lang);
    if (['mp4', 'mkv', 'webm'].includes(job.container))
      args.push('--merge-output-format', job.container, '--remux-video', job.container);
  }
  if (subtitles === true) {
    const sub = /^[\w-]{2,30}$/.test(job.subLang) ? job.subLang : 'en';
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', sub + '.*,' + sub);
    if (ffmpeg) args.push('--convert-subs', 'srt');
    if (job.embed && format !== 'audio') args.push('--embed-subs');
  }
  if (job.thumbnail)
    args.push('--write-thumbnail', '--convert-thumbnails', job.thumbnail === 'png' ? 'png' : 'jpg');
  if (job.start || job.end)
    args.push(
      '--download-sections',
      '*' + Math.max(0, Number(job.start) || 0) + '-' + (Number(job.end) || 'inf'),
    );
  if (+job.speed > 0) args.push('--limit-rate', Math.min(1000000, Math.ceil(+job.speed)) + 'K');
  args.push('--continue', '--retries', '3', '--fragment-retries', '3');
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
  if (/429|too many requests/i.test(raw)) return 'Rate limited. Try again in a few minutes.';
  if (/not available in|geo.restricted/i.test(raw)) return 'Unavailable in your region.';
  if (/removed by|video unavailable/i.test(raw)) return 'Video removed or unavailable.';
  if (/challenge|signature extraction|nsig|javascript runtime|EJS/i.test(raw))
    return 'YouTube compatibility error. Check the engine and JavaScript runtime in Settings.';
  if (/403|forbidden|unable to extract/i.test(raw))
    return 'The site rejected this request. Check access and the engine version.';
  if (/disk full|no space left|ENOSPC/i.test(raw)) return 'Out of storage. Free some space and retry.';
  if (/cookie|sign in|private video/i.test(raw)) return 'Sign-in required or browser session unavailable.';
  if (/unsupported url/i.test(raw)) return 'This link is unsupported. Try a direct video or playlist page.';
  if (/requested format/i.test(raw)) return 'That quality is unavailable. Try Best available.';
  if (/timed out|network|resolve host/i.test(raw)) return 'Check your connection and retry.';
  if (/ffmpeg/i.test(raw)) return 'Media conversion failed. Check FFmpeg in Settings.';
  return 'Could not read this video. Check access, the link and your yt-dlp version.';
}
module.exports = { mediaUrl, newer, preferences, options, entries, downloadArgs, progress, failure };
