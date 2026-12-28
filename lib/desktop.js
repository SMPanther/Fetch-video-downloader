'use strict';
const { app, Menu, Tray, Notification, dialog, protocol, net, shell } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const options = { windowsHide: true, maxBuffer: 2e6 };
const extensions = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'mp3', 'wav', 'flac', 'm4a', 'opus'];
const allowed = (file) => extensions.includes(path.extname(file).slice(1).toLowerCase());
const tokens = new Map();
function register() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'fetch-media',
      privileges: { secure: true, standard: true, stream: true, supportFetchAPI: true },
    },
  ]);
}
function setup() {
  protocol.handle('fetch-media', (request) => {
    const file = tokens.get(new URL(request.url).pathname.substring(1));
    if (!file) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).href, { headers: request.headers });
  });
}
function stream(file) {
  if (!allowed(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
    throw Error('Video unavailable.');
  tokens.clear();
  const key = crypto.randomUUID();
  tokens.set(key, file);
  return 'fetch-media://local/' + key;
}
async function digest(file) {
  const hash = crypto.createHash('sha256');
  for await (const block of fs.createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}
function safe(s) {
  return String(s || '')
    .normalize()
    .replace(/[^\p{L}\p{N} _-]/gu, '_')
    .trim()
    .slice(0, 70)
    .replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '_$1');
}
function argsFor(job, files, duration) {
  const start = Number(job.start) || 0,
    end = Number(job.end) || 0;
  const args = ['-hide_banner', '-n', '-nostdin', '-protocol_whitelist', 'file,pipe'];
  if (job.op === 'merge') {
    if (files.length < 2) throw Error('Select at least two clips.');
    return [...args, '-f', 'concat', '-safe', '1', '-i', 'list.txt', '-c', 'copy'];
  }
  if (start) args.push('-ss', String(start));
  args.push('-i', files[0]);
  if (end > start) args.push('-t', String(end - start));
  switch (job.op) {
    case 'convert':
      if (job.ext === 'webm') return [...args, '-c:v', 'libvpx-vp9', '-c:a', 'libopus'];
      return [...args, '-c:v', 'libx264', '-preset', 'fast', '-c:a', 'aac'];
    case 'compress': {
      const rate = Math.floor((+(job.mb || 20) * 8192 * 0.96) / Math.max(1, duration) - 96);
      if (!Number.isFinite(rate) || rate < 50) throw Error('Choose a larger target size.');
      return [...args, '-c:v', 'libx264', '-b:v', rate + 'k', '-c:a', 'aac', '-b:a', '96k'];
    }
    case 'frame':
      return [...args, '-frames:v', '1', '-q:v', '2'];
    case 'trim':
      return [...args, '-c', 'copy'];
    case 'strip':
      return [...args, '-sn', '-c', 'copy'];
    case 'repair':
      return [...args, '-fflags', '+genpts', '-c', 'copy'];
    case 'subtitle':
      return [
        ...args,
        '-i',
        files[1],
        '-map',
        '0:v',
        '-map',
        '0:a?',
        '-map',
        '1:0',
        '-c',
        'copy',
        '-c:s',
        'srt',
      ];
    default:
      throw Error('Unknown operation.');
  }
}
function controls({ window, find, folder, converter, emit, busy }) {
  let tray = null;
  const pick = async (multiple = false, subs = false) => {
    const result = await dialog.showOpenDialog(window(), {
      properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        { name: subs ? 'Subtitles' : 'Media', extensions: subs ? ['srt', 'vtt', 'ass'] : extensions },
      ],
    });
    if (result.canceled) return [];
    return result.filePaths;
  };
  async function media(job) {
    let files = job.id ? [find(job.id).filepath] : await pick(job.op === 'merge');
    if (!files.length) return;
    if (!files.every(allowed)) throw Error('Unsupported file.');
    if (job.op === 'play') return { stream: stream(files[0]) };
    if (job.op === 'subtitle') {
      const [sub] = await pick(false, true);
      if (!sub) return;
      files.push(sub);
    }
    const ff = await converter.ensure();
    if (!ff) throw Error('FFmpeg required. Use Repair in Settings.');
    const info = await run(
      ff,
      ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe', '-i', files[0]],
      options,
    ).catch((e) => e);
    const details = (info.stderr || '')
      .split('\n')
      .filter((l) => /Duration:|Stream #/.test(l))
      .map((l) => l.trim())
      .join('\n');
    if (job.op === 'info') return { message: details || 'No metadata available.' };
    const match = details.match(/Duration: (\d+):(\d+):([\d.]+)/);
    const seconds = match ? +match[1] * 3600 + +match[2] * 60 + +match[3] : 0;
    if (job.op === 'compress' && !seconds) throw Error('Duration unavailable.');
    const ext =
      job.op === 'frame'
        ? 'png'
        : ['subtitle', 'merge', 'strip', 'repair', 'trim'].includes(job.op)
          ? 'mkv'
          : job.op === 'convert' && ['webm', 'mp4', 'mkv'].includes(job.ext)
            ? job.ext
            : 'mp4';
    const target = path.join(
      folder(),
      safe(path.parse(files[0]).name) + '-' + job.op + '-' + Date.now() + '.' + ext,
    );
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'fetch-media-'));
    try {
      if (job.op === 'merge') {
        const names = [];
        for (const [index, f] of files.entries()) {
          const name = index + path.extname(f);
          await fs.promises.copyFile(f, path.join(dir, name));
          names.push('file ' + name);
        }
        fs.writeFileSync(path.join(dir, 'list.txt'), names.join('\n'));
      }
      const temp = path.join(dir, 'output.' + ext);
      await run(ff, [...argsFor(job, files, seconds), '-loglevel', 'error', temp], {
        ...options,
        cwd: dir,
        timeout: 4 * 3600000,
      });
      await fs.promises.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
      return { message: 'Saved ' + path.basename(target) + ' in ' + folder() };
    } catch {
      throw Error('Could not process the file. Check space and compatible tracks.');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return {
    media,
    minimize: () => {
      if (!tray) {
        tray = new Tray(path.join(__dirname, '../renderer/logo.png'));
        const show = () => {
          window().show();
          window().focus();
        };
        tray.on('click', show);
        tray.setToolTip('Fetch');
        tray.setContextMenu(
          Menu.buildFromTemplate([
            { label: 'Show Fetch', click: show },
            { label: 'Quit', click: () => app.quit() },
          ]),
        );
      }
      window().hide();
    },
    shutdown: async () => {
      if (process.platform !== 'win32' || busy()) return;
      window().show();
      const ans = await dialog.showMessageBox(window(), {
        message: 'Downloads finished. Shut down Windows?',
        detail: 'Save your work before continuing.',
        buttons: ['Keep running', 'Shut down'],
        cancelId: 0,
        defaultId: 0,
      });
      if (ans.response === 1 && !busy())
        await run(
          path.join(process.env.SystemRoot, 'System32', 'shutdown.exe'),
          ['/s', '/t', '0'],
          options,
        );
    },
    notify: ({ sound }) => {
      if (Notification.isSupported())
        new Notification({ title: 'Fetch', body: 'Download completed', silent: !sound }).show();
    },
    report: () =>
      shell.openExternal('https://github.com/SMPanther/Fetch-video-downloader/issues/new/choose'),
    verify: async ({ id }) => {
      const entry = find(id);
      const hash = await digest(entry.filepath);
      return (
        (entry.sha256 ? (hash === entry.sha256 ? 'Verified' : 'File changed') : 'SHA-256') + ' · ' + hash
      );
    },
    policy: () => ({ wifi: true, free: space(folder()) }),
    historyTrim: () => {},
    releaseNotes: () =>
      shell.openExternal('https://github.com/SMPanther/Fetch-video-downloader/releases/latest'),
  };
}
function space(dir) {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return 0;
  }
}
module.exports = { register, setup, controls, safe, digest, space };
