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
const desktop = require('./lib/desktop');
desktop.register();
let runtime = app.isPackaged
  ? path.join(process.resourcesPath, 'runtime', 'deno.exe')
  : path.join(__dirname, 'build/runtime/node_modules/@deno/win32-x64/deno.exe');
const data = app.getPath('userData');
if (fs.existsSync(path.join(data, 'tools', 'deno.exe'))) runtime = path.join(data, 'tools', 'deno.exe');
const tasks = path.join(data, 'transfers');
const effective = () => ({ ...settings, runtime: fs.existsSync(runtime) ? runtime : undefined });
function cleanup(days = 7) {
  if (!fs.existsSync(tasks)) return;
  for (const f of fs.readdirSync(tasks, { withFileTypes: true })) {
    if (!f.isDirectory() || !/^task-[a-zA-Z0-9-]+$/.test(f.name)) continue;
    const p = path.join(tasks, f.name);
    if ([...jobs.values()].some((j) => j.work === p)) continue;
    if (fs.statSync(p).mtimeMs < Date.now() - days * 86400000)
      fs.rm(p, { recursive: true, force: true }, () => {});
  }
}
const home = path.join(__dirname, 'renderer', 'index.html');
const jobs = new Map();
const children = new Set();
let trayPref = false;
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
  return history.map(({ id, title, format, timestamp, filepath, key, image, sha256 }) => ({
    id,
    title,
    format,
    timestamp,
    key,
    image,
    sha256,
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
    child.once('close', async (code) => {
      clearTimeout(timer);
      children.delete(child);
      if (job) job.child = null;
      if (terminated) reject(Error('Playlist too large or timed out. Try a smaller playlist.'));
      else if (
        (code === null || code > 127) &&
        !job?.stopped &&
        (await engine.recoverCrash().catch(() => false))
      )
        reject(Error('Engine crashed. Previous version restored.'));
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
      ...core.options(effective()),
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
async function publish(work, selected, dest, item) {
  // Only export regular files created inside this request's private staging directory.
  if (!selected || path.dirname(path.resolve(selected)) !== work || !fs.lstatSync(selected).isFile())
    throw Error('Missing media output.');
  if (item.group && item.playlist) {
    const group = desktop.safe(item.playlist);
    if (group) {
      const dir = path.join(dest, group);
      fs.mkdirSync(dir, { recursive: true });
      if (fs.lstatSync(dir).isSymbolicLink()) throw Error('Invalid group folder.');
      dest = dir;
    }
  }
  const outputs = [
    selected,
    ...fs
      .readdirSync(work)
      .filter((n) => /\.(srt|vtt|ass|ttml|jpg|png|webp)$/i.test(n))
      .map((n) => path.join(work, n)),
  ];
  const written = [];
  try {
    for (const file of outputs) {
      if (!fs.lstatSync(file).isFile()) continue;
      const { name, ext } = path.parse(file);
      for (let n = 0; ; n++) {
        const prefix =
          item.number && item.playlist ? String(parseInt(item.position) || 1).padStart(3, '0') + ' - ' : '';
        const base = desktop.safe(item.filename) || name;
        const target = path.join(dest, prefix + base + (n ? ' (' + n + ')' : '') + ext);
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
    jobs.get(id)?.running ||
    [...jobs.values()].filter((j) => j.running).length >= 6
  )
    throw Error('Transfer unavailable. Retry shortly.');
  let job = jobs.get(id);
  if (!job) {
    core.mediaUrl(item.url);
    const root = path.join(data, 'transfers');
    fs.mkdirSync(root, { recursive: true });
    const work = path.join(root, 'task-' + id);
    fs.mkdirSync(work, { recursive: true });
    if (fs.lstatSync(work).isSymbolicLink()) throw Error('Invalid transfer folder.');
    job = { id, work, item, folder };
    jobs.set(id, job);
  }
  job.item = item;
  job.stopped = false;
  job.running = true;
  try {
    const required = Number(item.bytes);
    const free = desktop.space(job.work),
      destFree = desktop.space(job.folder);
    if (required > 0 && ((free && free < required * 1.2) || (destFree && destFree < required)))
      throw Error('Insufficient storage.');
    const ffmpeg = await converter.ensure();
    if (job.stopped) return { stopped: true };
    let selected;
    await execute(core.downloadArgs(job.item, effective(), ffmpeg, job.work), job, (line) => {
      const values = core.progress(line);
      if (values) emit('progress', { id, ...values });
      if (line.startsWith('FETCH_FILE:')) {
        try {
          selected = JSON.parse(line.slice(11));
        } catch {}
      }
    });
    if (job.stopped) return { stopped: true };
    const { filepath, warning } = await publish(job.work, selected, job.folder, job.item);
    if (item.private) {
      clean(job);
      return { saved: true, warning };
    }
    const sha256 = item.verify ? await desktop.digest(filepath).catch(() => null) : null;
    const entry = {
      id,
      filepath,
      sha256,
      key: String(item.key || '').slice(0, 200),
      image: /^https:\/\/i\.ytimg\.com\/vi/.test(item.image)
        ? String(item.image).split('?')[0].slice(0, 1500)
        : '',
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
  ...desktop.controls({ window: () => win, find, folder: () => folder, converter, emit, busy }),
  trayPref: ({ value }) => {
    trayPref = value === true;
  },
  historyTrim: ({ days }) =>
    record(history.filter((i) => !(+days > 0) || i.timestamp > Date.now() - days * 86400000)),
  clean: () => cleanup(1),
  rollback: () => engine.rollback(),
  toolsCheck: ({ install }) => converter.inspect(install === true),
  health: async ({ repair }) => {
    if (repair === true && process.platform === 'win32') runtime = await tools.repairRuntime(data, runtime);
    let js = 'Deno unavailable';
    if (fs.existsSync(runtime))
      js = await new Promise((r) =>
        execFile(runtime, ['--version'], { windowsHide: true, timeout: 10000 }, (e, v) =>
          r(e ? 'Deno unavailable' : v.split('\n')[0]),
        ),
      );
    return { runtime: js, free: desktop.space(folder) };
  },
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
    else if (!job && /^[0-9a-f-]{36}$/.test(id))
      fs.rm(path.join(tasks, 'task-' + id), { recursive: true, force: true }, () => {});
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
  checkEngine: ({ install, channel, force }) => engine.check(install === true, channel, force === true),
  checkApp: ({ auto }) => checkApp(auto === true),
  installApp,
  setup: async () => {
    await converter.ensure();
  },
};
async function start() {
  fs.mkdirSync(data, { recursive: true });
  desktop.setup();
  cleanup();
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
  win.on('minimize', () => {
    if (trayPref) requests.minimize();
  });
  win.on('close', (e) => {
    if (closing) return;
    if (
      busy() &&
      dialog.showMessageBoxSync(win, {
        message: 'Pause active transfers and quit?',
        buttons: ['Stay', 'Quit'],
        cancelId: 0,
        defaultId: 0,
      }) !== 1
    ) {
      e.preventDefault();
      return;
    }
    for (const proc of children) kill(proc);
    for (const job of jobs.values()) if (job.item.private) clean(job);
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
