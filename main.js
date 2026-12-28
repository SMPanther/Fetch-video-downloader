'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { createInterface } = require('node:readline');
const core = require('./lib/core');
const tools = require('./lib/tools');

const smoke = !app.isPackaged && process.argv.includes('--smoke-test');
if (smoke) app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'fetch-test-')));
const data = app.getPath('userData');
const home = path.join(__dirname, 'renderer', 'index.html');
const jobs = new Map();
const children = new Set();
let win,
  resolving = false,
  closing = false;
const busy = () => resolving || [...jobs.values()].some((j) => j.running);
function emit(type, value) {
  if (win && !win.isDestroyed()) win.webContents.send('event', type, value);
}
function load(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(data, name + '.json'), 'utf8'));
  } catch {
    return fallback;
  }
}
function save(name, value) {
  const file = path.join(data, name + '.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
const saved = load('settings', {});
const settings = core.preferences(
  { autoEngine: true, autoApp: true, subtitlesDefault: false, cookiesBrowser: 'none' },
  saved,
);
let folder =
  typeof saved?.folder === 'string' &&
  path.isAbsolute(saved.folder) &&
  fs.statSync(saved.folder, { throwIfNoEntry: false })?.isDirectory()
    ? saved.folder
    : app.getPath('downloads');
const persist = () => save('settings', { ...settings, folder });
const previous = load('history', []);
let history = Array.isArray(previous)
  ? previous
      .filter((x) => x && x.filepath && x.id)
      .slice(0, 500)
      .map((x) => ({ ...x, id: String(x.id) }))
  : [];
function view() {
  return history.map(({ id, title, format, timestamp, filepath }) => ({
    id,
    title,
    format,
    timestamp,
    name: path.basename(filepath),
  }));
}
function record(list) {
  save('history', list);
  history = list;
  return view();
}
function find(id) {
  const item = history.find((i) => i.id === id);
  if (!item) throw Error('History entry no longer exists.');
  return item;
}
function kill(proc) {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  if (process.platform === 'win32') {
    execFile(
      path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
      ['/PID', String(proc.pid), '/T', '/F'],
      { windowsHide: true },
      (err) => {
        if (err) proc.kill();
      },
    );
  } else {
    try {
      process.kill(-proc.pid, 'SIGTERM');
    } catch {
      proc.kill();
    }
  }
}
const engine = tools.engine(app.isPackaged ? process.resourcesPath : __dirname, data, emit, busy);
const converter = tools.converter(data, emit);

function execute(args, job, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(engine.path(), args, {
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });
    children.add(child);
    if (job) job.child = child;
    let error = '',
      size = 0,
      terminated = false;
    const timer = job
      ? null
      : setTimeout(() => {
          terminated = true;
          kill(child);
        }, 120000);
    child.stderr.setEncoding('utf8').on('data', (s) => {
      error = (error + s).slice(-5000);
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (terminated) return;
      if (!job && (size += line.length) > 24000000) {
        terminated = true;
        kill(child);
        return;
      }
      onLine(line);
    });
    child.on('error', () => {
      error = 'Engine unavailable';
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      children.delete(child);
      if (job) job.child = null;
      if (terminated) reject(Error('Playlist too large or timed out. Try a smaller playlist.'));
      else if (code || code === null) reject(Error(core.failure(error)));
      else resolve();
    });
  });
}
async function resolveLink({ url }) {
  if (resolving || engine.state.busy) throw Error('Please wait for the current check.');
  resolving = true;
  try {
    url = core.mediaUrl(url);
    const args = [
      ...core.options(settings),
      '--flat-playlist',
      '--playlist-end',
      '501',
      '--dump-single-json',
      '--',
      url,
    ];
    let json;
    await execute(args, null, (line) => {
      json = line;
    });
    const info = JSON.parse(json);
    if (info.entries?.length > 500) throw Error('Use playlists of up to 500 items.');
    return core.entries(info, url);
  } finally {
    resolving = false;
  }
}
function clean(job) {
  jobs.delete(job.id);
  fs.rm(job.work, { recursive: true, force: true, maxRetries: 3 }, () => {});
}
async function publish(work, selected, dest) {
  // Only export regular files created inside this request's private staging directory.
  if (!selected || path.dirname(path.resolve(selected)) !== work || !fs.lstatSync(selected).isFile())
    throw Error('Missing media output.');
  const outputs = [
    selected,
    ...fs
      .readdirSync(work)
      .filter((n) => /\.(srt|vtt|ass|ttml)$/i.test(n))
      .map((n) => path.join(work, n)),
  ];
  const written = [];
  try {
    for (const file of outputs) {
      if (!fs.lstatSync(file).isFile()) continue;
      const { name, ext } = path.parse(file);
      for (let n = 0; ; n++) {
        const target = path.join(dest, name + (n ? ' (' + n + ')' : '') + ext);
        try {
          await fs.promises.copyFile(file, target, fs.constants.COPYFILE_EXCL);
          written.push(target);
          break;
        } catch (e) {
          if (e.code !== 'EEXIST' || n >= 999) throw e;
        }
      }
    }
    return { filepath: written[0] };
  } catch (error) {
    // Leave successfully exported media intact even if a sidecar cannot be copied.
    if (written.length)
      return { filepath: written[0], warning: 'Media saved. Could not export subtitles.' };
    throw error;
  }
}
async function download(item) {
  const { id } = item;
  if (
    !/^[0-9a-f-]{36}$/.test(id) ||
    engine.state.busy ||
    jobs.get(id)?.running ||
    [...jobs.values()].filter((j) => j.running).length >= 3
  )
    throw Error('Transfer unavailable. Retry shortly.');
  let job = jobs.get(id);
  if (!job) {
    core.mediaUrl(item.url);
    const root = path.join(data, 'transfers');
    fs.mkdirSync(root, { recursive: true });
    job = { id, work: fs.mkdtempSync(path.join(root, 'task-')), item, folder };
    jobs.set(id, job);
  }
  job.stopped = false;
  job.running = true;
  try {
    const ffmpeg = await converter.ensure();
    if (job.stopped) return { stopped: true };
    let selected;
    await execute(core.downloadArgs(job.item, settings, ffmpeg, job.work), job, (line) => {
      const values = core.progress(line);
      if (values) emit('progress', { id, ...values });
      if (line.startsWith('FETCH_FILE:')) {
        try {
          selected = JSON.parse(line.slice(11));
        } catch {}
      }
    });
    if (job.stopped) return { stopped: true };
    const { filepath, warning } = await publish(job.work, selected, job.folder);
    const entry = {
      id,
      filepath,
      title: String(job.item.title).slice(0, 250),
      format: job.item.format,
      timestamp: Date.now(),
    };
    clean(job);
    try {
      record([entry, ...history].slice(0, 500));
    } catch {
      return { saved: true, warning: 'Saved, but could not write history.' };
    }
    return { saved: true, warning };
  } catch (e) {
    if (job.stopped) return { stopped: true };
    if (e.code) throw Error('Cannot write the file. Check the folder and available storage.');
    throw e;
  } finally {
    job.running = false;
  }
}
const repo = 'SMPanther/Fetch-video-downloader';
const status = { version: app.getVersion(), status: 'Ready to check' };
const nativeUpdate = app.isPackaged && process.platform === 'win32';
let updater;
function report(patch) {
  emit('app', Object.assign(status, patch));
}
function initUpdates() {
  if (!nativeUpdate) return;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.on('error', () => report({ busy: false, status: 'Update failed. Try again later.' }));
  updater.on('download-progress', (p) =>
    report({ status: 'Downloading · ' + Math.floor(p.percent) + '%' }),
  );
  updater.on('update-downloaded', () =>
    report({ busy: false, status: 'Ready to install', action: 'Restart & install' }),
  );
}
async function checkApp(auto) {
  if (status.busy || status.action === 'Restart & install') return;
  report({ busy: true, status: 'Checking…', action: '' });
  try {
    const tag = nativeUpdate
      ? (await updater.checkForUpdates())?.updateInfo.version
      : (await tools.latest(repo)).tag_name;
    if (!core.newer(tag, status.version)) return report({ busy: false, status: 'Up to date' });
    report({
      busy: false,
      status: 'Version ' + tag + ' available',
      action: nativeUpdate ? 'Download update' : 'View release',
    });
    if (auto && nativeUpdate) await installApp();
  } catch {
    report({ busy: false, status: 'Check failed. Try again later.' });
  }
}
async function installApp() {
  if (status.busy || !status.action) return;
  if (!nativeUpdate) return shell.openExternal('https://github.com/' + repo + '/releases/latest');
  if (status.action === 'Restart & install') {
    if (busy() || jobs.size) throw Error('Finish or remove pending transfers first.');
    closing = true;
    updater.quitAndInstall();
    return;
  }
  report({ busy: true, status: 'Downloading…' });
  try {
    await updater.downloadUpdate();
  } catch {
    report({ busy: false, status: 'Download failed. Try again.' });
  }
}
const requests = {
  init: () => ({
    settings,
    folder,
    history: view(),
    engine: engine.state,
    tools: converter.state,
    app: status,
    mobile: false,
    windows: process.platform === 'win32',
  }),
  settings: (changes) => {
    Object.assign(settings, core.preferences(settings, changes));
    persist();
    return settings;
  },
  paste: () => clipboard.readText().slice(0, 8192),
  select: async () => {
    const result = await dialog.showOpenDialog(win, {
      defaultPath: folder,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!result.canceled) {
      folder = result.filePaths[0];
      persist();
    }
    return folder;
  },
  resolve: resolveLink,
  download,
  stop: ({ id }) => {
    const job = jobs.get(id);
    if (job) {
      job.stopped = true;
      kill(job.child);
    }
  },
  discard: ({ id }) => {
    const job = jobs.get(id);
    if (job && !job.running) clean(job);
  },
  history: view,
  open: ({ id }) => {
    const { filepath } = find(id);
    if (!fs.existsSync(filepath)) throw Error('File moved or missing.');
    shell.showItemInFolder(filepath);
  },
  remove: ({ id }) => record(history.filter((x) => x.id !== id)),
  clear: () => record([]),
  delete: async ({ id }) => {
    const item = find(id);
    if (!fs.lstatSync(item.filepath, { throwIfNoEntry: false })?.isFile())
      throw Error('File moved or missing.');
    const result = await dialog.showMessageBox(win, {
      message: 'Move this file to the trash?',
      detail: item.filepath,
      buttons: ['Cancel', 'Move to trash'],
      cancelId: 0,
      defaultId: 0,
    });
    if (result.response === 1) {
      await shell.trashItem(item.filepath);
      return record(history.filter((x) => x !== item));
    }
    return view();
  },
  checkEngine: ({ install }) => engine.check(install === true),
  checkApp: ({ auto }) => checkApp(auto === true),
  installApp,
  setup: async () => {
    await converter.ensure();
  },
};
async function start() {
  fs.mkdirSync(data, { recursive: true });
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _p, reply) => reply(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  win = new BrowserWindow({
    width: 1140,
    height: 780,
    minWidth: 370,
    minHeight: 520,
    show: false,
    backgroundColor: '#101119',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer/logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (closing) return;
    if (
      (jobs.size || busy()) &&
      dialog.showMessageBoxSync(win, {
        message: 'Quit and discard unfinished transfers?',
        buttons: ['Stay', 'Quit'],
        cancelId: 0,
        defaultId: 0,
      }) !== 1
    ) {
      e.preventDefault();
      return;
    }
    for (const proc of children) kill(proc);
    for (const job of jobs.values()) clean(job);
  });
  ipcMain.handle('request', async (event, op, payload) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== pathToFileURL(home).href ||
      !Object.hasOwn(requests, op)
    )
      throw Error('Invalid request.');
    try {
      const result = await requests[op](payload || {});
      if (smoke && op === 'init') {
        result.settings = { ...settings, autoApp: false, autoEngine: false };
      }
      return { result };
    } catch (e) {
      return { error: e.code ? 'File operation failed. Check the path and permissions.' : e.message };
    }
  });
  initUpdates();
  await win.loadFile(home);
  if (!smoke) win.show();
  await engine.init();
  if (smoke) {
    const ready = await win.webContents.executeJavaScript("document.body.dataset.ready === 'true'");
    console.log('Fetch smoke test', ready, engine.state.version);
    app.exit(ready && engine.state.version ? 0 : 1);
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) {
      win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      console.error(e.message);
      app.exit(1);
    });
  app.on('window-all-closed', () => app.quit());
}
