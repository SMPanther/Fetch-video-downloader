'use strict';
const $ = (id) => document.getElementById(id);
const paths = {
  tools: 'M3 7h6m5 0h7M12 4a3 3 0 1 0 .1 0M3 17h10m5 0h3m-5-3a3 3 0 1 0 .1 0',
  up: 'm5 15 7-7 7 7',
  check: 'm4 12 5 5L20 6',
  tray: 'M12 3v11m-4-4 4 4 4-4M4 13l-2 4v3h20v-3l-2-4M2 17h6l1 1h6l1-1h6',
  history: 'M3 11a9 9 0 1 1 2 7M3 4v7h6m3-4v5l3 2',
  gear: 'M10 2h4l.5 2.3 2.3 1.3 2.2-.7 2 3.5-1.7 1.7v3.8l1.7 1.7-2 3.5-2.2-.7-2.3 1.3L14 22h-4l-.5-2.3-2.3-1.3-2.2.7-2-3.5 1.7-1.7v-3.8L3 8.4l2-3.5 2.2.7 2.3-1.3ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  link: 'm9 15 6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9zm0 9h6m-6 4h4',
  video: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM10 9l5 3-5 3Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  folder: 'M2 7V4h7l3 3h10v12H2Zm0 3h20',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  refresh: 'M3 10a9 9 0 0 1 15-5l3 4m0-6v6h-6m6 5a9 9 0 0 1-15 5l-3-4m0 6v-6h6',
  close: 'M6 6l12 12M6 18 18 6',
  play: 'M7 4l13 8-13 8Z',
  pause: 'M8 5v14m8-14v14',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  music: 'M10 17V5l10-2v12M10 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Zm10-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z',
};
function icon(key) {
  const i = document.createElement('i');
  i.setAttribute('aria-hidden', 'true');
  // Only paths from the fixed, local icon set enter the SVG template.
  i.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + paths[key] + '"/></svg>';
  return i;
}
document.querySelectorAll('[data-icon]').forEach((i) => i.replaceWith(icon(i.dataset.icon)));

const pending = new Map();
let sequence = 0;
const mobile = !!window.FetchAndroid;
window.receiveFetch = (message) => {
  if (message.key) {
    pending.get(message.key)?.(message);
    pending.delete(message.key);
  } else eventFromHost(message.type, message.result);
};
async function call(op, payload = {}) {
  const response = mobile
    ? await new Promise((resolve) => {
        const key = ++sequence;
        pending.set(key, resolve);
        window.FetchAndroid.post(JSON.stringify({ key, op, payload }));
      })
    : await window.fetchHost.request(op, payload);
  if (response.error) throw Error(response.error);
  return response.result;
}
let state,
  page = 'queue',
  resolving = false,
  timer,
  autoStarted = false;
const jobs = [];
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($('toast').hidden = true), 4500);
}
function listen(el, task, type = 'click') {
  el.addEventListener(type, async (e) => {
    try {
      await task(e);
    } catch (error) {
      toast(error.message);
    }
  });
}
function navigate(name) {
  page = name;
  for (const section of document.querySelectorAll('main section')) section.hidden = section.id !== name;
  for (const btn of document.querySelectorAll('nav button')) {
    const active = btn.dataset.page === name;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  if (name === 'history' && state) renderHistory();
  window.scrollTo(0, 0);
}
document.querySelectorAll('[data-page]').forEach((b) => listen(b, () => navigate(b.dataset.page)));
window.goBack = () => {
  const open = document.querySelector('dialog[open]');
  if (open) {
    open.close('no');
    return true;
  }
  if ($('modal').open) {
    $('modal').close('no');
    return true;
  }
  if (page === 'queue') return false;
  navigate('queue');
  return true;
};
function confirmAction(question, detail, verb) {
  const modal = $('modal');
  $('question').textContent = question;
  $('detail').textContent = detail;
  $('confirm').textContent = verb;
  modal.returnValue = 'no';
  modal.showModal();
  return new Promise((resolve) =>
    modal.addEventListener('close', () => resolve(modal.returnValue === 'yes'), { once: true }),
  );
}
function eventFromHost(type, value) {
  if (!state) return;
  if (type === 'control') {
    remote(value);
    return;
  }
  if (type === 'shared') {
    getShared();
    return;
  }
  if (type === 'progress') {
    const job = jobs.find((j) => j.id === value.id);
    if (job && job.status === 'active') {
      job.progress = value;
      updateProgress(job);
    }
    return;
  }
  if (['app', 'engine', 'tools'].includes(type)) {
    state[type] = value;
    renderStatus();
    healthView();
    if (type === 'engine' && !value.busy) {
      autoCheck();
      pump();
    }
  }
}
if (!mobile) window.fetchHost.subscribe(eventFromHost);
function renderStatus() {
  const { app, engine, tools } = state;
  $('ver').textContent = engine.version ? 'yt-dlp ' + engine.version : 'Starting engine…';
  document.querySelector('.led').classList.toggle('ready', !!engine.version && !engine.busy);
  $('dot').hidden = !app.action && !engine.available;
  $('engineVersion').textContent = engine.version;
  $('engineStatus').textContent = engine.status;
  $('checkEngine').disabled = !!engine.busy;
  $('setup').textContent = tools.ready ? 'Update' : 'Install';
  $('updateEngine').hidden = !engine.available || !!engine.busy;
  $('appVersion').textContent = 'v' + app.version;
  $('appStatus').textContent = app.status;
  $('appLabel').textContent = state.windows
    ? 'Auto-download Fetch updates on startup'
    : 'Check for releases on startup';
  $('checkApp').disabled = !!app.busy || app.action === 'Restart & install';
  $('installApp').hidden = !app.action || !!app.busy;
  $('installApp').textContent = app.action || '';
  $('toolsStatus').textContent = tools.status;
  $('setup').hidden = !state.windows || (tools.ready && !tools.available) || !!tools.busy;
  $('add').disabled = resolving || !engine.version;
  $('add').lastElementChild.textContent = resolving ? 'Reading…' : 'Review links';
  const message = tools.busy
    ? tools.status
    : !engine.version || /failed/i.test(engine.status)
      ? engine.status
      : app.action
        ? 'Fetch update available · Open Settings'
        : '';
  $('banner').hidden = !message;
  $('banner').textContent = message;
}
async function autoCheck() {
  if (autoStarted || state.engine.busy) return;
  autoStarted = true;
  if (state.settings.autoEngine) await updateOnce(selectedChannel()).catch((e) => log(e.message));
  if (prefs.autoTools && (!mobile || !state.settings.autoApp)) call('toolsCheck').catch(() => {});
  if (state.settings.autoApp) await call('checkApp', { auto: true }).catch((e) => toast(e.message));
}
function element(name, cls, text) {
  const e = document.createElement(name);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
function control(label, key, task) {
  const b = element('button');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(icon(key));
  listen(b, task);
  return b;
}
function details(job) {
  const row = element('article', 'item'),
    media = element('div', 'media'),
    copy = element('div', 'copy'),
    actions = element('div', 'icons');
  if (!thumbnail(media, job.image)) media.append(icon(job.format === 'audio' ? 'music' : 'video'));
  const title = element('h3', '', job.title),
    sub = element('p');
  title.title = job.title;
  copy.append(title, sub);
  row.append(media, copy, actions);
  return { row, actions, sub, copy };
}
const quality = (f) => (f === 'best' ? 'Best' : f === 'audio' ? 'Audio' : f);
function renderHistory() {
  const query = $('search').value.toLowerCase();
  const list = state.history.filter((x) => String(x.title).toLowerCase().includes(query));
  $('noRecords').hidden = !!list.length;
  $('clearHistory').hidden = !state.history.length;
  $('records').replaceChildren(
    ...list.map((item) => {
      const { row, actions, sub } = details(item);
      sub.textContent = [quality(item.format), new Date(item.timestamp).toLocaleDateString()].join(' · ');
      const id = item.id;
      actions.append(
        control('Play', 'play', () => play(id)),
        control('Verify file', 'check', async () => {
          await confirmAction('File integrity', await call('verify', { id }), 'Done');
        }),
        control(mobile ? 'Open file' : 'Show in folder', 'folder', () => call('open', { id })),
        control('Delete file', 'trash', async () => {
          if (
            mobile &&
            !(await confirmAction(
              'Delete this file?',
              item.name + ' will be permanently deleted.',
              'Delete',
            ))
          )
            return;
          state.history = await call('delete', { id });
          renderHistory();
        }),
        control('Remove from history', 'close', async () => {
          state.history = await call('remove', { id });
          renderHistory();
        }),
      );
      return row;
    }),
  );
}
listen($('search'), renderHistory, 'input');
listen($('clearHistory'), async () => {
  if (
    await confirmAction(
      'Clear download history?',
      'Your downloaded files will stay on the device.',
      'Clear',
    )
  ) {
    state.history = await call('clear');
    renderHistory();
  }
});
function updateProgress(job) {
  if (!job.ui) return;
  const p = job.progress || {};
  const pct = Math.min(100, Math.max(0, p.percent || 0));
  const { bar, sub } = job.ui;
  if (pct) bar.value = pct;
  else bar.removeAttribute('value');
  sub.textContent =
    job.message ||
    [
      quality(job.format),
      pct ? pct.toFixed(1) + '%' : 'Preparing…',
      p.total,
      p.speed,
      p.eta ? 'ETA ' + p.eta : '',
    ]
      .filter(Boolean)
      .join(' · ');
}
function renderQueue() {
  persistQueue();
  dashboard();
  $('count').textContent = jobs.length;
  $('empty').hidden = !!jobs.length;
  $('clearDone').hidden = !jobs.some((j) => j.status === 'done');
  const pending = jobs.filter((j) => j.status !== 'done').length;
  $('badge').hidden = !pending;
  $('badge').textContent = pending;
  $('jobs').replaceChildren(
    ...jobs.filter(visible).map((job) => {
      const { row, actions, sub, copy } = details(job);
      const { id, status } = job;
      sub.textContent =
        quality(job.format) +
        ' · ' +
        { queued: 'Queued', paused: 'Paused', stopping: 'Stopping…', done: 'Completed', error: job.error }[
          status
        ];
      if (status === 'error') sub.className = 'bad';
      reorder(job, row, actions);
      if (status === 'done' && !job.private) {
        sub.className = 'good';
        actions.append(
          control(mobile ? 'Open file' : 'Show in folder', mobile ? 'play' : 'folder', () =>
            call('open', { id }),
          ),
        );
      }
      if (status === 'active') {
        const bar = element('progress');
        bar.max = 100;
        bar.setAttribute('aria-label', 'Download progress');
        copy.append(bar);
        job.ui = { bar, sub };
        updateProgress(job);
        actions.append(control('Pause', 'pause', () => stop(job, false)));
      }
      if (status === 'paused' || status === 'error') {
        actions.append(
          control(
            status === 'paused' ? 'Resume' : 'Retry',
            status === 'paused' ? 'play' : 'refresh',
            () => {
              job.status = 'queued';
              job.discard = false;
              pump();
            },
          ),
        );
      }
      if (status !== 'stopping')
        actions.append(control(status === 'active' ? 'Cancel' : 'Remove', 'close', () => stop(job, true)));
      return row;
    }),
  );
}
function remove(job) {
  const index = jobs.indexOf(job);
  if (index >= 0) jobs.splice(index, 1);
}
async function stop(job, discard) {
  if (job.status === 'active') {
    job.status = 'stopping';
    job.discard = discard;
    renderQueue();
    await call('stop', { id: job.id });
    if (mobile && !discard) await call('paused');
  } else {
    remove(job);
    renderQueue();
    if (job.status !== 'done') await call('discard', { id: job.id });
  }
}
listen($('clearDone'), () => {
  for (const job of jobs.slice()) if (job.status === 'done') remove(job);
  renderQueue();
});
async function transfer(job) {
  const { id, title, url, format, subtitles } = job;
  job.status = 'active';
  job.message = '';
  job.discard = false;
  job.progress = null;
  const { ui, progress, chapters, audio, subs, sizes, ...spec } = job;
  try {
    if (mobile) await call('dismiss');
    const result = await withRecovery(
      url,
      (fallback) => {
        job.message = '';
        return call('download', {
          ...spec,
          speed: prefs.speed,
          verify: prefs.verify,
          ...(fallback
            ? {
                codec: 'auto',
                language: '',
                format: format === 'audio' ? 'audio' : 'best',
                container: 'auto',
              }
            : {}),
        });
      },
      job,
    );
    if (result?.saved) {
      job.status = 'done';
      job.message = '';
      lastWorked(url);
      if (prefs.notify) call('notify', { sound: prefs.sound }).catch(() => {});
      if (!job.private) persistQueue();
      if (result.warning) toast(result.warning);
      state.history = await call('history');
      if (page === 'history') renderHistory();
    } else if (job.discard) {
      remove(job);
      await call('discard', { id });
    } else job.status = 'paused';
  } catch (error) {
    if (job.status === 'done') toast(error.message);
    else {
      job.status = 'error';
      job.error = error.message;
      log(error.message);
    }
  } finally {
    pump();
    if (prefs.shutdown && jobs.length && jobs.every((j) => j.status === 'done')) {
      prefs.shutdown = false;
      call('shutdown').catch(() => {});
    }
  }
}
function pump() {
  if (!state || !started) return;
  if (!state.engine.busy && !policyBlock() && !updating && !reviewing) {
    const slots =
      Math.min(mobile ? 3 : 6, mobile && prefs.battery ? 1 : prefs.limit) -
      jobs.filter((j) => ['active', 'stopping'].includes(j.status)).length;
    const ready = jobs
      .filter((j) => j.status === 'queued')
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
    for (const job of ready.slice(0, Math.max(0, slots))) transfer(job);
  }
  renderQueue();
}
listen(
  $('form'),
  async (e) => {
    e.preventDefault();
    if (resolving || $('add').disabled) return;
    const urls = Array.from(new Set($('link').value.match(/https?:\/\/[^\s<>"']+/gi) || []));
    if (!urls.length || urls.length > 100) {
      toast('Paste 1 to 100 web links.');
      return;
    }
    resolving = true;
    $('error').hidden = true;
    renderStatus();
    const items = [],
      failed = [];
    try {
      for (const url of urls) {
        try {
          const entries = await withRecovery(url, () => call('resolve', { url }));
          items.push(...entries);
          lastWorked(url);
        } catch (err) {
          failed.push(url);
          $('error').textContent = err.message;
          $('error').hidden = false;
          log(err.message);
        }
      }
      if (items.length && (await preview(items))) {
        $('link').value = failed.join('\n');
        if (failed.length) toast(failed.length + ' failed links kept for retry.');
      }
    } finally {
      resolving = false;
      renderStatus();
      pump();
    }
  },
  'submit',
);
listen($('paste'), async () => {
  $('link').value = (await call('paste')).trim();
  $('link').focus();
});
listen($('select'), async () => {
  $('folder').textContent = await call('select');
});
listen($('checkEngine'), () => call('checkEngine', { channel: selectedChannel() }));
listen($('updateEngine'), () => updateOnce(selectedChannel(), true));
listen($('checkApp'), () => call('checkApp'));
listen($('installApp'), async () => {
  $('installApp').disabled = true;
  toast(mobile ? 'Downloading and verifying APK…' : 'Preparing update…');
  try {
    await call('installApp');
  } finally {
    $('installApp').disabled = false;
  }
});
listen($('setup'), () => call('toolsCheck', { install: true }));
async function init() {
  state = await call('init');
  $('browser').hidden = mobile;
  $('folder').textContent = state.folder;
  $('subtitles').checked = state.settings.subtitlesDefault;
  for (const [key, val] of Object.entries(state.settings)) {
    const el = $(key),
      field = typeof val === 'boolean' ? 'checked' : 'value';
    el[field] = val;
    listen(
      el,
      async () => {
        state.settings = await call('settings', { [key]: el[field] });
        if (key === 'subtitlesDefault') $('subtitles').checked = el.checked;
      },
      'change',
    );
  }
  await boot();
  renderStatus();
  renderQueue();
  renderHistory();
  document.body.dataset.ready = 'true';
  await autoCheck();
  pump();
}
window.addEventListener('DOMContentLoaded', () =>
  init().catch((error) => {
    $('error').textContent = error.message;
    $('error').hidden = false;
  }),
);
