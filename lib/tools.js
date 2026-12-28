'use strict';

const fs = require('node:fs');
const { join, dirname, delimiter, isAbsolute } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { newer } = require('./core');
const run = promisify(execFile);
const win = process.platform === 'win32';
const program = win ? 'yt-dlp.exe' : 'yt-dlp';
const github = 'https://github.com/';

async function latest(repo) {
  const r = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
    headers: { 'User-Agent': 'Fetch-video-downloader' },
    signal: AbortSignal.timeout(16000),
  });
  if (!r.ok) throw Error('Release check failed (' + r.status + '). Try again later.');
  return r.json();
}
function validateAsset(repo, asset, limit) {
  if (
    !asset ||
    !asset.browser_download_url?.startsWith(github + repo + '/releases/download/') ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > limit
  )
    throw Error('Missing release verification information.');
}
async function verified(repo, asset, output, limit, update) {
  validateAsset(repo, asset, limit);
  const r = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(900000) });
  if (!r.ok || !r.url.startsWith('https://')) throw Error('Download failed.');
  const hash = createHash('sha256');
  let size = 0,
    last = -1;
  await pipeline(
    r.body,
    async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > asset.size) throw Error('Size mismatch.');
        hash.update(chunk);
        const pct = Math.floor((size * 100) / asset.size);
        if (pct !== last) update(pct);
        last = pct;
        yield chunk;
      }
    },
    fs.createWriteStream(output, { flags: 'wx', mode: 0o700 }),
  );
  if (size !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest)
    throw Error('Failed integrity check.');
}
async function unpack(zip, tmp, name) {
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$z=[IO.Compression.ZipFile]::OpenRead($env:FETCH_ZIP)',
    'try { $e=$z.Entries | Where-Object Name -eq $env:FETCH_BIN | Select-Object -First 1',
    "if (!$e -or $e.Length -gt 450000000) { throw 'Invalid archive' }",
    '[IO.Compression.ZipFileExtensions]::ExtractToFile($e,$env:FETCH_OUT) } finally { $z.Dispose() }',
  ].join('\n');
  await run(
    join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 90000,
      env: { ...process.env, FETCH_ZIP: zip, FETCH_OUT: tmp, FETCH_BIN: name },
    },
  );
}
async function repairRuntime(data, binary) {
  const repo = 'denoland/deno',
    rel = await latest(repo),
    tag = rel.tag_name;
  const installed = await run(binary, ['--version'], { windowsHide: true, timeout: 12000 })
    .then((r) => r.stdout.split(/\s+/)[1])
    .catch(() => null);
  if (installed && !newer(tag, installed)) return binary;
  const root = join(data, 'tools');
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(join(root, 'deno-'));
  try {
    const tmp = join(dir, 'deno.exe'),
      zip = join(dir, 'deno.zip'),
      dest = join(root, 'deno.exe');
    await verified(
      repo,
      rel.assets.find((a) => a.name === 'deno-x86_64-pc-windows-msvc.zip'),
      zip,
      150e6,
      () => {},
    );
    await unpack(zip, tmp, 'deno.exe');
    const result = await run(tmp, ['--version'], { windowsHide: true, timeout: 15000 });
    if ('v' + result.stdout.split(/\s+/)[1] !== tag) throw Error('Runtime verification failed.');
    fs.renameSync(tmp, dest);
    return dest;
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}
async function version(binary) {
  const { stdout } = await run(binary, ['--ignore-config', '--version'], {
    windowsHide: true,
    timeout: 30000,
  });
  const v = stdout.trim();
  newer(v, v);
  return v;
}
function engine(base, data, emit) {
  const bundled = join(base, 'bin', win ? 'win' : 'linux', program);
  const root = join(data, 'yt-dlp-bin'),
    cache = join(root, program),
    active = join(root, 'active.json');
  const state = { version: '', status: 'Starting…', busy: true };
  let binary = bundled,
    previous,
    current,
    candidate;
  const report = (patch) => emit('engine', Object.assign(state, patch));
  const channelFor = (v) => (v?.split('.').length === 4 ? 'nightly' : 'stable');
  function save() {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(active + '.tmp', JSON.stringify({ current, previous }));
    fs.renameSync(active + '.tmp', active);
  }
  function location(v) {
    if (v === 'included') return bundled;
    if (v === 'legacy') return cache;
    newer(v, v);
    return join(root, v, program);
  }
  async function init() {
    try {
      ({ current, previous } = JSON.parse(fs.readFileSync(active, 'utf8')));
    } catch {}
    let installed;
    for (const id of [current, previous, 'included', 'legacy']) {
      if (!id) continue;
      try {
        const file = location(id);
        installed = await version(file);
        binary = file;
        current = id;
        break;
      } catch {}
    }
    report({
      version: installed || '',
      channel: channelFor(installed),
      busy: false,
      status: installed ? 'Ready' : 'Engine unavailable. Use Repair.',
    });
  }
  async function rollback() {
    if (!previous || state.busy) return false;
    const file = location(previous),
      v = await version(file);
    current = previous;
    previous = null;
    candidate = null;
    binary = file;
    save();
    report({ version: v, channel: channelFor(v), available: '', status: 'Restored previous engine' });
    return true;
  }
  async function check(install, channel = 'stable', force = false) {
    if (state.busy) return false;
    report({ busy: true, status: 'Checking…' });
    try {
      const repo = channel === 'nightly' ? 'yt-dlp/yt-dlp-nightly-builds' : 'yt-dlp/yt-dlp';
      const release = await latest(repo),
        tag = release.tag_name;
      const change = newer(tag, state.version || '0.0.0') || channel !== state.channel;
      if (!change && !force) {
        report({ available: '', status: 'Up to date' });
        return true;
      }
      if (!install) {
        report({ available: tag, status: 'Version ' + tag + ' available' });
        return true;
      }
      fs.mkdirSync(root, { recursive: true });
      const dir = fs.mkdtempSync(join(root, 'update-'));
      try {
        const tmp = join(dir, program);
        await verified(
          repo,
          release.assets.find((a) => a.name === program),
          tmp,
          64e6,
          (n) => report({ status: 'Updating · ' + n + '%' }),
        );
        if ((await version(tmp)) !== tag) throw Error('Version mismatch');
        const final = location(tag);
        fs.mkdirSync(dirname(final), { recursive: true });
        fs.renameSync(tmp, final);
        if (current !== tag) previous = current;
        current = tag;
        binary = final;
        candidate = tag;
        save();
        report({ version: tag, channel, available: '', status: 'Updated successfully' });
        return true;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      report({ status: 'Update failed. Previous version kept.' });
      return false;
    } finally {
      report({ busy: false });
    }
  }
  async function recoverCrash() {
    if (candidate === current && previous) {
      await rollback();
      return true;
    }
    return false;
  }
  return { init, check, rollback, recoverCrash, state, path: () => binary };
}
function converter(data, emit) {
  const name = win ? 'ffmpeg.exe' : 'ffmpeg';
  const target = join(data, 'tools', name);
  const dirs = (process.env.PATH || '').split(delimiter).filter(isAbsolute);
  let binary = [target, join(data, 'ffmpeg-bin', name), ...dirs.map((dir) => join(dir, name))].find((f) =>
    fs.statSync(f, { throwIfNoEntry: false })?.isFile(),
  );
  let pending;
  const state = {
    status: binary ? 'Ready' : win ? 'Installs on first download' : 'Install FFmpeg for MP3 and merging',
    ready: !!binary,
  };
  const report = (patch) => emit('tools', Object.assign(state, patch));
  async function setup() {
    report({ busy: true, status: 'Getting FFmpeg…' });
    try {
      const repo = 'GyanD/codexffmpeg';
      const rel = await latest(repo);
      const asset = rel.assets.find((a) => /^ffmpeg-[\d.]+-essentials_build\.zip$/.test(a.name));
      fs.mkdirSync(dirname(target), { recursive: true });
      const dir = fs.mkdtempSync(join(dirname(target), 'ffmpeg-'));
      try {
        const zip = join(dir, 'source.zip'),
          tmp = join(dir, name);
        await verified(repo, asset, zip, 250e6, (n) => report({ status: 'Getting FFmpeg · ' + n + '%' }));
        await unpack(zip, tmp, name);
        const probe = join(dir, 'ffprobe.exe');
        await unpack(zip, probe, 'ffprobe.exe');
        await run(probe, ['-version'], { windowsHide: true, timeout: 15000 });
        fs.renameSync(probe, join(dirname(target), 'ffprobe.exe'));
        await run(tmp, ['-version'], { windowsHide: true, timeout: 15000 });
        fs.renameSync(tmp, target);
        binary = target;
        report({ ready: true, available: false, status: 'Ready · ' + rel.tag_name });
      } finally {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    } catch {
      report({ status: 'Setup failed. Retry or install FFmpeg on PATH.' });
    } finally {
      report({ busy: false });
    }
    return binary;
  }
  function ensure() {
    if (binary || !win) return Promise.resolve(binary);
    return (pending ||= setup().finally(() => {
      pending = null;
    }));
  }
  async function inspect(install = false) {
    if (pending) return;
    if (install && win) {
      pending = setup().finally(() => {
        pending = null;
      });
      return pending;
    }
    let installed = '';
    if (binary) {
      try {
        installed =
          (await run(binary, ['-version'], { windowsHide: true, timeout: 8000 })).stdout.split(/\s+/)[2] ||
          '';
      } catch {}
    }
    let latestTag = '';
    try {
      latestTag = (await latest('GyanD/codexffmpeg')).tag_name;
    } catch {}
    const nums = (s) =>
      s
        .replace(/^n/, '')
        .split('-')[0]
        .split('.')
        .slice(0, 3)
        .map(Number)
        .reduce((s, n, i) => s + n * [1000000, 1000, 1][i], 0);
    const available = latestTag && (!installed || nums(latestTag) > nums(installed));
    report({
      ready: !!installed,
      available: !!available,
      status:
        (installed ? 'Installed ' + installed : 'FFmpeg missing') +
        (latestTag ? ' · Latest ' + latestTag : ' · Check unavailable'),
    });
  }
  return { state, ensure, inspect };
}
module.exports = { repairRuntime, engine, converter, validateAsset, latest };
