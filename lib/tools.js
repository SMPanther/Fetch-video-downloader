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
  const r = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(300000) });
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
async function version(binary) {
  const { stdout } = await run(binary, ['--ignore-config', '--version'], {
    windowsHide: true,
    timeout: 30000,
  });
  const v = stdout.trim();
  newer(v, v);
  return v;
}
function engine(base, data, emit, busy) {
  const bundled = join(base, 'bin', win ? 'win' : 'linux', program);
  const cache = join(data, 'yt-dlp-bin', program);
  const state = { version: '', status: 'Starting…', busy: true };
  let binary = bundled;
  const report = (patch) => emit('engine', Object.assign(state, patch));
  async function init() {
    const [included, saved] = await Promise.all(
      [bundled, cache].map(async (f) => (fs.existsSync(f) ? version(f).catch(() => '') : '')),
    );
    if (saved && (!included || newer(saved, included))) binary = cache;
    const installed = binary === cache ? saved : included;
    report({
      version: installed,
      busy: false,
      status: installed ? 'Ready' : 'Engine unavailable. Check your installation.',
    });
  }
  async function check(install) {
    if (state.busy || busy()) throw Error('Finish active transfers before checking yt-dlp.');
    report({ busy: true, status: 'Checking…' });
    try {
      const release = await latest('yt-dlp/yt-dlp');
      const tag = release.tag_name;
      if (!newer(tag, state.version || '0.0.0')) return report({ available: '', status: 'Up to date' });
      if (!install) return report({ available: tag, status: 'Version ' + tag + ' available' });
      fs.mkdirSync(dirname(cache), { recursive: true });
      const dir = fs.mkdtempSync(join(dirname(cache), 'update-'));
      try {
        const tmp = join(dir, program);
        await verified(
          'yt-dlp/yt-dlp',
          release.assets.find((a) => a.name === program),
          tmp,
          64e6,
          (n) => report({ status: 'Updating · ' + n + '%' }),
        );
        if ((await version(tmp)) !== tag) throw Error('Unexpected version.');
        fs.renameSync(tmp, cache);
        binary = cache;
        report({ version: tag, available: '', status: 'Updated successfully' });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      report({ status: 'Check or update failed. Previous version kept. Try again later.' });
    } finally {
      report({ busy: false });
    }
  }
  return { init, check, state, path: () => binary };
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
        const script = [
          "$ErrorActionPreference='Stop'",
          'Add-Type -AssemblyName System.IO.Compression.FileSystem',
          '$z=[IO.Compression.ZipFile]::OpenRead($env:FETCH_ZIP)',
          "try { $e=$z.Entries | Where-Object Name -eq 'ffmpeg.exe' | Select-Object -First 1",
          "if (!$e -or $e.Length -gt 450000000) { throw 'Invalid archive' }",
          '[IO.Compression.ZipFileExtensions]::ExtractToFile($e,$env:FETCH_OUT) } finally { $z.Dispose() }',
        ].join('\n');
        await run(
          join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, timeout: 90000, env: { ...process.env, FETCH_ZIP: zip, FETCH_OUT: tmp } },
        );
        await run(tmp, ['-version'], { windowsHide: true, timeout: 15000 });
        fs.renameSync(tmp, target);
        binary = target;
        report({ ready: true, status: 'Ready' });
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
  return { state, ensure };
}
module.exports = { engine, converter, validateAsset, latest };
