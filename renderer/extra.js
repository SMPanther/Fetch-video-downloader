'use strict';
const M = FetchModel,
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    toast('Device storage full. Changes may not persist.');
  }
}
const prefs = { ...M.defaults, ...read('preferences', {}), shutdown: false };
let started = false,
  reviewing = false,
  updating = null,
  offerPending = null,
  lockUntil = 0,
  policy = {},
  health = {},
  worked = read('youtubeOK', 0);
const diagnostics = [];
function log(message) {
  if (prefs.private) return;
  const safe = String(message)
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/[A-Za-z]:[\\/]\S+/g, '[path]');
  diagnostics.unshift(new Date().toLocaleTimeString() + ' · ' + safe.slice(0, 150));
  diagnostics.length = Math.min(30, diagnostics.length);
  $('logs').textContent = diagnostics.join('\n');
}
function lastWorked(url) {
  if (M.youtube(url) && !prefs.private) {
    worked = Date.now();
    write('youtubeOK', worked);
    healthView();
  }
}
function selectedChannel() {
  return prefs.channel === 'nightly' ? 'nightly' : 'stable';
}
let lastCheck = 0;
async function updateOnce(channel, manual = false, force = false) {
  if (updating) return updating;
  if (!manual && channel === state.engine.channel && Date.now() - lastCheck < 20000) return true;
  const promise = call('checkEngine', { install: true, channel, force }).then((ok) => {
    if (ok) lastCheck = Date.now();
    log('yt-dlp ' + channel + ' · ' + state.engine.status);
    return ok;
  });
  updating = promise;
  try {
    return await promise;
  } finally {
    updating = null;
    pump();
  }
}
async function withRecovery(url, run, job) {
  while (state.engine.busy || updating) await wait(200);
  const tell = (message) => {
    log(message);
    if (job) {
      job.message = message;
      updateProgress(job);
    } else {
      $('banner').textContent = message;
      $('banner').hidden = false;
    }
  };
  return M.recover(run, {
    url,
    options: { ...prefs, autoEngine: state.settings.autoEngine },
    status: tell,
    stopped: () => job?.status === 'stopping',
    wait: async (ms) => {
      for (let n = 0; n < ms && job?.status !== 'stopping'; n += 250) await wait(Math.min(250, ms - n));
    },
    update: async (channel) => {
      if (state.engine.channel === 'nightly' && channel === 'stable' && prefs.channel === 'auto')
        channel = 'nightly';
      return updateOnce(channel, channel === 'nightly');
    },
    offer: async () => {
      if (offerPending) return offerPending;
      if (Date.now() < lockUntil || state.engine.channel === 'nightly') return false;
      while (document.querySelector('dialog[open]')) await wait(400);
      if (job?.status === 'stopping') return false;
      offerPending = confirmAction(
        'Try the nightly engine?',
        'Stable could not read this YouTube link. Nightly may include newer fixes. Fetch will verify it and retry this same link.',
        'Try nightly',
      );
      try {
        return await offerPending;
      } finally {
        lockUntil = Date.now() + 120000;
        offerPending = null;
      }
    },
  });
}
function thumbnail(target, url) {
  if (!url || prefs.private || !/^https:\/\/i\.ytimg\.com\/vi/.test(url)) return false;
  const img = element('img', 'thumb');
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.alt = '';
  img.onerror = () => img.replaceWith(icon('video'));
  img.src = url;
  target.append(img);
  return true;
}
function opts(id, entries, value) {
  const el = $(id);
  el.replaceChildren(...entries.map(([v, label]) => new Option(label, v)));
  if (entries.some(([v]) => v === value)) el.value = value;
}
function persistQueue() {
  if (!started) return;
  const current = jobs
    .filter((j) => !j.private && j.status !== 'done' && !j.discard)
    .map(({ ui, progress, audio, subs, chapters, sizes, ...row }) => row);
  write('queue2', current);
}
function scheduleTime() {
  return Date.parse(prefs.scheduled) || 0;
}
function policyBlock() {
  if (scheduleTime() > Date.now()) return 'Scheduled for ' + new Date(prefs.scheduled).toLocaleString();
  if (policy.online === false || !navigator.onLine) return 'Waiting for connection';
  if (mobile && !policy.wifi && prefs.wifi) return 'Waiting for Wi-Fi';
  if (mobile && !policy.wifi && prefs.budget && policy.used >= prefs.budget * 1048576)
    return 'Mobile data limit reached';
  return '';
}
async function policyCheck() {
  const previous = policyBlock();
  policy = (await call('policy')) || {};
  if (!started) return;
  if (policyBlock() && mobile && !policyBlock().startsWith('Scheduled')) {
    for (const j of jobs.filter((j) => j.status === 'active')) {
      j.held = true;
      stop(j, false);
    }
  } else if (!policyBlock()) {
    for (const j of jobs)
      if (j.held && j.status === 'paused') {
        j.held = false;
        j.status = 'queued';
      }
  }
  if (previous !== policyBlock() || jobs.some((j) => j.status === 'queued')) pump();
}
let filter = 'All',
  dragId = null;
const filters = ['All', 'Active', 'Queued', 'Paused', 'Completed', 'Failed'];
const match = { Active: 'active', Queued: 'queued', Paused: 'paused', Completed: 'done', Failed: 'error' };
function visible(j) {
  return filter === 'All' || j.status === match[filter];
}
function reorder(job, row, actions) {
  row.draggable = job.status !== 'done';
  row.ondragstart = () => (dragId = job.id);
  row.ondragover = (e) => e.preventDefault();
  row.ondrop = (e) => {
    e.preventDefault();
    const i = jobs.findIndex((j) => j.id === dragId),
      end = jobs.indexOf(job);
    if (i < 0 || end < 0 || i === end) return;
    const [moving] = jobs.splice(i, 1);
    moving.priority = job.priority || 0;
    jobs.splice(end, 0, moving);
    renderQueue();
  };
  if (!['queued', 'paused', 'error'].includes(job.status)) return;
  const priority = element(
    'button',
    'priority',
    job.priority === 1 ? 'High' : job.priority === -1 ? 'Low' : 'Normal',
  );
  priority.title = 'Change priority';
  priority.onclick = () => {
    job.priority = job.priority === 1 ? -1 : job.priority === -1 ? 0 : 1;
    jobs.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    renderQueue();
  };
  actions.append(priority);
}
function dashboard() {
  $('board').hidden = !jobs.length;
  $('filters').replaceChildren(
    ...filters.map((label) => {
      const count = jobs.filter((j) => label === 'All' || j.status === match[label]).length;
      const b = element('button', filter === label ? 'chip on' : 'chip', label + ' ' + count);
      b.onclick = () => {
        filter = label;
        renderQueue();
      };
      return b;
    }),
  );
  $('retryAll').disabled = !jobs.some((j) => j.status === 'error');
  $('resumeAll').disabled = !jobs.some((j) => j.status === 'paused');
  $('pauseAll').disabled = !jobs.some((j) => ['queued', 'active'].includes(j.status));
  tick(false);
}
const samples = [];
function tick(sample = true) {
  if (!started) return;
  const active = jobs.filter((j) => j.status === 'active');
  const float = $('float');
  float.hidden = !mobile || !active.length || page === 'queue';
  float.textContent = '↓ ' + active.length + ' · ' + Math.round(active[0]?.progress?.percent || 0) + '%';
  if (!jobs.length) return;
  let speed = 0,
    remain = 0;
  for (const job of jobs) {
    if (job.status === 'active') {
      const m = String(job.progress?.speed).match(/([\d.]+)\s*([KMGT]?)i?B/i);
      if (m) speed += Number(m[1]) * 1024 ** ' KMGT'.indexOf(m[2].toUpperCase() || ' ');
    }
    if (['active', 'queued'].includes(job.status))
      remain += (job.bytes || 0) * (1 - (job.progress?.percent || 0) / 100);
  }
  $('totals').textContent =
    policyBlock() ||
    active.length +
      ' active · ' +
      (speed ? M.size(speed) + '/s' : '0 KB/s') +
      (remain && speed ? ' · ~' + M.formatTime(remain / speed) + ' left' : '');
  if (!sample) return;
  samples.push(speed);
  if (samples.length > 35) samples.shift();
  const canvas = $('graph'),
    ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 150, 34);
  ctx.beginPath();
  samples.forEach((n, i) => ctx.lineTo(i * 4.3, 32 - (n / Math.max(1, ...samples)) * 28));
  ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--accent');
  ctx.lineWidth = 2;
  ctx.stroke();
}
listen($('pauseAll'), async () => {
  for (const j of jobs) if (j.status === 'queued') j.status = 'paused';
  await Promise.all(jobs.filter((j) => j.status === 'active').map((j) => stop(j, false)));
  renderQueue();
});
function restart(status) {
  for (const j of jobs)
    if (j.status === status) {
      j.status = 'queued';
      j.held = false;
    }
  filter = 'All';
  pump();
}
listen($('resumeAll'), () => restart('paused'));
listen($('retryAll'), () => restart('error'));
listen($('float'), () => navigate('queue'));
listen($('schedule'), () => {
  $('date').value = prefs.scheduled || '';
  $('plan').showModal();
});
listen($('later'), () => {
  prefs.scheduled = $('date').value;
  savePrefs();
  $('plan').close();
  pump();
});
listen($('unschedule'), () => {
  prefs.scheduled = '';
  savePrefs();
  $('plan').close();
  pump();
});
function remote(action) {
  const job =
    jobs.find((j) => j.status === (action === 'resume' ? 'paused' : 'active')) ||
    jobs.find((j) => j.status === 'paused');
  if (!job) return;
  if (action === 'resume') {
    job.status = 'queued';
    pump();
  } else stop(job, action === 'cancel');
  if (action !== 'pause') call('dismiss');
}
function savePrefs() {
  const { shutdown, ...safe } = prefs;
  write('preferences', safe);
  document.body.dataset.theme = prefs.theme;
  document.body.dataset.accent = prefs.accent;
  document.body.classList.toggle('compact', prefs.compact);
}
function progressLog() {
  healthView();
  toast('Checks finished');
}
function healthView() {
  if (!state) return;
  const items = {
    'yt-dlp': (state.engine.version || 'Starting') + ' · ' + state.engine.status,
    FFmpeg: state.tools.status,
    JavaScript: health.runtime || 'Run checks',
    Connection: navigator.onLine ? (policy.wifi && mobile ? 'Wi-Fi' : 'Online') : 'Offline',
    YouTube: worked ? 'Last success ' + new Date(worked).toLocaleDateString() : 'No successful links yet',
    Storage: M.size(health.free || policy.free) + ' free',
  };
  if (mobile) items['Mobile use today'] = policy.used ? M.size(policy.used) : '0 MB';
  $('health').replaceChildren(
    ...Object.entries(items).map(([key, v]) => {
      const line = element('div', 'row');
      line.append(element('strong', '', key), element('span', '', v));
      return line;
    }),
  );
}
async function doctor(repair) {
  $('doctor').disabled = $('repair').disabled = true;
  try {
    health = (await call('health')) || {};
    await updateOnce(selectedChannel(), true, repair);
    await call('toolsCheck', { install: repair && state.windows && !state.tools.ready });
    if (repair && state.windows) {
      health = await call('health', { repair: true });
      healthView();
    }
    if (repair && (/unavailable/.test(health.runtime) || (mobile && !state.tools.ready)))
      toast('Reinstall Fetch from the release page to restore bundled components.');
    else progressLog();
  } finally {
    $('doctor').disabled = $('repair').disabled = false;
    healthView();
  }
}
listen($('doctor'), () => doctor(false));
listen($('repair'), () => doctor(true));
listen($('rollback'), async () =>
  toast((await call('rollback')) ? 'Previous engine restored' : 'No previous engine available'),
);
listen($('toolCheck'), () => call('toolsCheck'));
listen($('report'), () => call('report'));
listen($('notes'), () => call('releaseNotes'));
listen($('clean'), async () => {
  await call('clean');
  toast('Cleaned inactive temporary files older than a day.');
});

async function preview(items) {
  reviewing = true;
  const single = items.length === 1,
    first = items[0];
  const existing = new Set([...jobs, ...state.history].map((x) => x.key || x.url).filter(Boolean));
  const duplicates = new Set();
  items.forEach((x, i) => {
    const key = x.key || x.url;
    if (existing.has(key)) duplicates.add(i);
    existing.add(key);
  });
  const chapters = new Set();
  const chosen = new Set(items.map((_, i) => i).filter((i) => single || !prefs.skip || !duplicates.has(i)));
  $('previewError').textContent = '';
  $('summary').replaceChildren();
  $('multi').hidden = single;
  $('nameRow').hidden = $('clip').hidden = !single;
  $('fileName').value = $('clipStart').value = $('clipEnd').value = $('range').value = '';
  if (single) thumbnail($('summary'), first.image);
  const box = element('div');
  box.append(
    element('h3', '', single ? first.title : first.playlist || items.length + ' videos'),
    element(
      'p',
      '',
      single
        ? [first.by, first.duration && M.formatTime(first.duration)].filter(Boolean).join(' · ')
        : items.length + ' items · choose any range',
    ),
  );
  $('summary').append(box);
  $('duplicate').textContent = duplicates.size
    ? single
      ? 'Already downloaded or queued. Add again to keep another copy.'
      : duplicates.size + ' duplicate items marked.'
    : '';
  const heights = Object.keys(first.sizes || {})
    .map(Number)
    .filter((n) => n > 0)
    .sort((a, b) => b - a);
  const available =
    single && heights.length
      ? heights.map((n) => [n + 'p', n + 'p' + (first.sizes[n] ? ' · ~' + M.size(first.sizes[n]) : '')])
      : Array.from($('format').options)
          .filter((o) => !['best', 'audio'].includes(o.value))
          .map((o) => [o.value, o.text]);
  const q = $('format').value;
  if (!['best', 'audio'].includes(q) && !available.some(([v]) => v === q))
    available.push([q, 'Up to ' + q]);
  opts('quality', [['best', 'Best available'], ...available, ['audio', 'Audio only']], q);
  opts('language', [['', 'Default'], ...(first.audio || []).map((v) => [v, v])], prefs.language);
  const languages = new Set([...(first.subs || []), 'en', 'es', 'de', 'fr', 'ar', 'hi', 'ur', 'pt', 'ja']);
  opts(
    'subLang',
    [['', 'Off'], ...[...languages].map((v) => [v, v === 'en' ? 'English' : v])],
    $('subtitles').checked ? prefs.subLang : '',
  );
  $('codec').value = prefs.codec;
  $('embed').checked = prefs.embed;
  $('thumbnail').value = '';
  $('chapters').replaceChildren(
    ...(first.chapters || []).map(([title, from, to], i) => {
      const row = element('label', 'pick'),
        b = element('input');
      b.type = 'checkbox';
      b.onchange = () => {
        if (b.checked) chapters.add(i);
        else chapters.delete(i);
        $('clipStart').disabled = $('clipEnd').disabled = !!chapters.size;
        refresh();
      };
      row.append(b, element('span', '', i + 1 + '. ' + title + ' · ' + M.formatTime(from)));
      return row;
    }),
  );
  $('clipStart').disabled = $('clipEnd').disabled = false;
  function refresh() {
    let seconds = 0,
      total = 0,
      unknown = 0;
    for (const i of chosen) {
      const entry = items[i],
        bytes = M.estimate(entry, $('quality').value);
      if (!bytes) unknown++;
      total += bytes;
      seconds += entry.duration || 0;
    }
    if (chapters.size) {
      const duration = [...chapters].reduce((n, i) => n + first.chapters[i][2] - first.chapters[i][1], 0);
      if (seconds) total = (total * duration) / seconds;
      seconds = duration;
    }
    $('estimate').textContent =
      (chapters.size || chosen.size) +
      ' selected' +
      (seconds ? ' · ' + M.formatTime(seconds) : '') +
      (total ? ' · ~' + M.size(total) + (unknown ? ' + unknown' : '') : ' · Size unknown');
    $('accept').disabled = !chosen.size;
  }
  function changeQuality() {
    const audio = $('quality').value === 'audio';
    const choices = audio ? ['mp3', 'm4a', 'opus', 'flac', 'wav'] : ['auto', 'mp4', 'mkv', 'webm'];
    opts(
      'container',
      choices.map((v) => [v, v === 'auto' ? 'Original' : v.toUpperCase()]),
      prefs.format,
    );
    $('codec').disabled = audio;
    $('embedRow').hidden = audio;
    refresh();
  }
  $('quality').onchange = changeQuality;
  changeQuality();
  $('embed').disabled = !$('subLang').value;
  $('subLang').onchange = () => {
    $('embed').disabled = !$('subLang').value;
  };
  function list() {
    $('list').replaceChildren(
      ...(single
        ? []
        : items.map((x, i) => {
            const row = element('label', 'pick');
            const b = element('input');
            b.type = 'checkbox';
            b.checked = chosen.has(i);
            b.onchange = () => {
              if (b.checked) chosen.add(i);
              else chosen.delete(i);
              refresh();
            };
            row.append(
              b,
              element(
                'span',
                '',
                String(i + 1) + '. ' + x.title + (duplicates.has(i) ? ' · duplicate' : ''),
              ),
              element('small', '', x.duration ? M.formatTime(x.duration) : ''),
            );
            return row;
          })),
    );
    refresh();
  }
  list();
  $('all').onclick = () => {
    items.forEach((_, i) => chosen.add(i));
    list();
  };
  $('none').onclick = () => {
    chosen.clear();
    list();
  };
  $('chooseRange').onclick = () => {
    try {
      const selected = M.range($('range').value, items.length);
      chosen.clear();
      selected.forEach((i) => chosen.add(i));
      list();
      $('previewError').textContent = '';
    } catch (e) {
      $('previewError').textContent = e.message;
    }
  };
  let queued = false;
  $('cancelPreview').onclick = () => $('preview').close();
  $('accept').onclick = () => {
    try {
      const start = M.parseTime($('clipStart').value),
        end = M.parseTime($('clipEnd').value);
      if (
        !chapters.size &&
        ((end && end <= start) || (single && first.duration && start >= first.duration))
      )
        throw Error('Select a time range inside the video.');
      const format = $('quality').value,
        container = $('container').value;
      if (prefs.scheduled && scheduleTime() <= Date.now()) prefs.scheduled = '';
      for (const index of [...chosen].sort((a, b) => a - b)) {
        const item = items[index];
        const { sizes, chapters, audio, subs, ...base } = item;
        const cuts = chapters.size
          ? [...chapters]
              .sort((a, b) => a - b)
              .map((i) => ({ i, ...{ start: first.chapters[i][1], end: first.chapters[i][2] } }))
          : [{ start, end }];
        for (const cut of cuts) {
          const suffix = chapters.size ? ' - ' + (cut.i + 1) + ' ' + first.chapters[cut.i][0] : '';
          const filename = $('fileName').value.trim() || (suffix ? item.title.slice(0, 32) : '');
          jobs.push({
            ...base,
            title: item.title + suffix,
            bytes: M.estimate(item, format),
            id: crypto.randomUUID(),
            priority: 0,
            status: 'queued',
            start: cut.start,
            end: cut.end,
            filename: filename + suffix,
            group: prefs.group,
            number: prefs.number,
            private: prefs.private,
            format,
            container,
            codec: $('codec').value,
            language: $('language').value,
            subtitles: !!$('subLang').value,
            subLang: $('subLang').value,
            embed: $('embed').checked,
            thumbnail: $('thumbnail').value,
          });
        }
      }
      Object.assign(prefs, {
        quality: format,
        format: container,
        codec: $('codec').value,
        language: $('language').value,
        subLang: $('subLang').value || 'en',
        embed: $('embed').checked,
      });
      rememberQuality();
      savePrefs();
      filter = 'All';
      queued = true;
      $('preview').close();
    } catch (e) {
      $('previewError').textContent = e.message;
    }
  };
  $('preview').showModal();
  await new Promise((resolve) => $('preview').addEventListener('close', resolve, { once: true }));
  reviewing = false;
  return queued;
}
function rememberQuality() {
  if (
    /^[1-9]\d{1,3}p$/.test(prefs.quality) &&
    !Array.from($('format').options).some((o) => o.value === prefs.quality)
  )
    $('format').add(new Option('Up to ' + prefs.quality, prefs.quality));
  $('format').value = prefs.quality;
  if (!$('format').value) $('format').value = 'best';
}
function settingsPanel() {
  const groups = [
    [
      'Queue & recovery',
      [
        ['limit', 'Simultaneous downloads', mobile ? ['1', '2', '3'] : ['1', '2', '3', '4', '5', '6']],
        ['speed', 'Speed per item · KB/s (0 = unlimited)', 1000000],
        ['autoRetry', 'Retry failed links automatically'],
        ['fallback', 'Try best available if quality fails'],
        ['number', 'Keep playlist numbering'],
        ['group', 'Group each playlist in a folder'],
        ['skip', 'Skip duplicate playlist items'],
        ['verify', 'Record file checksums'],
        ['autoTools', 'Check FFmpeg on startup'],
      ],
    ],
    [
      'Appearance & alerts',
      [
        ['theme', 'Theme', ['dark', 'light', 'amoled', 'system']],
        ['accent', 'Accent', ['orange', 'blue', 'mint', 'pink']],
        ['compact', 'Compact lists'],
        ['notify', 'Completion alerts'],
        ['sound', 'Notification sound'],
      ],
    ],
    [
      mobile ? 'Android' : 'Desktop',
      mobile
        ? [
            ['wifi', 'Download on Wi-Fi only'],
            ['budget', 'Mobile limit in MB/day · 0 = off', 1000000],
            ['battery', 'Battery saver · one at a time'],
            ['clipboard', 'Look for links at startup'],
          ]
        : [
            ['tray', 'Minimize to tray on minimize'],
            ...(state.windows ? [['shutdown', 'Offer shutdown after queue finishes']] : []),
          ],
    ],
    [
      'Privacy',
      [
        ['private', 'Private mode for new downloads'],
        ['days', 'Clear history after days · 0 = never', 3650],
      ],
    ],
  ];
  const root = $('preferences');
  root.replaceChildren();
  for (const [title, fields] of groups) {
    const card = element('div', 'card setting');
    for (const [key, label, values] of fields) {
      const row = element('label', 'row'),
        input = element(Array.isArray(values) ? 'select' : 'input');
      row.append(element('span', '', label), input);
      card.append(row);
      if (Array.isArray(values)) {
        for (const name of values) input.add(new Option(name[0].toUpperCase() + name.slice(1), name));
        input.value = String(prefs[key]);
      } else if (values) {
        input.type = 'number';
        input.min = '0';
        input.max = String(values);
        input.value = prefs[key];
      } else {
        input.type = 'checkbox';
        input.checked = prefs[key];
        row.classList.add('switch');
      }
      listen(
        input,
        async () => {
          prefs[key] =
            input.type === 'checkbox'
              ? input.checked
              : typeof prefs[key] === 'number'
                ? Math.min(+input.max || 6, Math.max(0, +input.value || 0))
                : input.value;
          if (key === 'limit') prefs.limit = +input.value;
          if (key === 'tray') await call('trayPref', { value: prefs.tray });
          if (key === 'private' && prefs.private) {
            diagnostics.length = 0;
            $('logs').textContent = '';
          }
          savePrefs();
          await policyCheck();
          pump();
        },
        'change',
      );
    }
    if (mobile && title === 'Android') {
      const lock = element(
        'button',
        'text',
        state.lock ? 'Turn off app lock' : 'Enable biometric or device lock',
      );
      listen(lock, async () => {
        state.lock = await call('lock');
        settingsPanel();
      });
      card.append(lock);
    }
    if (!mobile && title === 'Desktop') {
      const b = element('button', 'text', 'Send to tray');
      listen(b, () => call('minimize'));
      card.append(b);
      card.append(
        element('p', '', 'Ctrl+L focuses links. Ctrl+Enter reviews links. Ctrl+1–4 switches sections.'),
      );
    }
    if (title === 'Privacy')
      card.append(
        element(
          'p',
          '',
          'Private jobs stay out of saved queues and history. Other pending links are stored on this device until finished or removed.',
        ),
      );
    root.append(element('h2', '', title), card);
  }
  $('channel').value = prefs.channel;
}
listen(
  $('channel'),
  async () => {
    prefs.channel = $('channel').value;
    savePrefs();
    await call('checkEngine', { channel: selectedChannel() });
  },
  'change',
);
function configDialog(importing) {
  $('configTitle').textContent = importing ? 'Import settings' : 'Copy these settings';
  $('prefsText').value = importing
    ? ''
    : JSON.stringify({ ...prefs, shutdown: false, ...state.settings, cookiesBrowser: undefined }, null, 2);
  $('applyPrefs').hidden = !importing;
  $('prefsText').readOnly = !importing;
  $('config').showModal();
  $('prefsText').select();
}
listen($('configClose'), () => $('config').close());
listen($('exportConfig'), () => configDialog(false));
listen($('importConfig'), () => configDialog(true));
listen($('applyPrefs'), async () => {
  let data;
  try {
    data = JSON.parse($('prefsText').value);
    if (!data || typeof data !== 'object') throw Error();
  } catch {
    $('configTitle').textContent = 'Invalid JSON';
    return;
  }
  for (const [key, value] of Object.entries(M.defaults)) {
    if (typeof data?.[key] === typeof value && key !== 'scheduled' && key !== 'clipboard')
      prefs[key] = data[key];
  }
  prefs.limit = Math.min(mobile ? 3 : 6, Math.max(1, Math.round(prefs.limit)));
  prefs.speed = Math.max(0, prefs.speed);
  prefs.days = Math.max(0, Math.min(3650, prefs.days));
  const changes = {};
  for (const key of ['autoEngine', 'autoApp', 'subtitlesDefault'])
    if (typeof data[key] === 'boolean') changes[key] = data[key];
  state.settings = await call('settings', changes);
  for (const key of Object.keys(changes)) $(key).checked = changes[key];
  $('subtitles').checked = state.settings.subtitlesDefault;
  savePrefs();
  settingsPanel();
  rememberQuality();
  $('config').close();
  toast('Settings imported');
});

let operation = 'play';
function chooseTool(op) {
  operation = op;
  for (const b of $('mediaTools').children) b.classList.toggle('on', b.dataset.op === op);
  $('targetSize').hidden = op !== 'compress';
  $('targetFormat').hidden = op !== 'convert';
  $('startTime').hidden = !['trim', 'frame'].includes(op);
  $('endTime').hidden = op !== 'trim';
  $('toolNote').textContent =
    {
      merge: 'Select compatible clips in playback order.',
      compress: 'Target sizes are estimates.',
      trim: 'Cuts may snap to a nearby keyframe.',
      subtitle: 'Select the video first, then the subtitle file.',
      repair: 'Attempts to rebuild a container with readable streams. Missing frames cannot be recovered.',
    }[op] || '';
  $('runTool').textContent = op === 'merge' ? 'Select clips' : 'Select file';
}
for (const [key, label] of Object.entries({
  play: 'Play media',
  info: 'File details',
  convert: 'Convert',
  compress: 'Compress',
  trim: 'Trim clip',
  merge: 'Merge clips',
  frame: 'Save frame',
  subtitle: 'Add subtitles',
  strip: 'Remove subtitles',
  repair: 'Repair file',
})) {
  const b = element('button', 'soft', label);
  b.dataset.op = key;
  b.onclick = () => chooseTool(key);
  $('mediaTools').append(b);
}
chooseTool('play');
async function play(id) {
  const op = id ? 'play' : operation;
  const start = ['frame', 'trim'].includes(op) ? M.parseTime($('mediaStart').value) : 0,
    end = op === 'trim' ? M.parseTime($('mediaEnd').value) : 0;
  if (op === 'trim' && (!end || end <= start)) throw Error('Set an end time after the start.');
  $('runTool').disabled = true;
  $('result').textContent = 'Waiting for file or processing…';
  try {
    const value = await call('media', { id, op, start, end, ext: $('mediaExt').value, mb: +$('mb').value });
    $('result').textContent = value?.message || '';
    if (value?.stream) {
      $('video').src = value.stream;
      $('player').showModal();
      $('video')
        .play()
        .catch(() => {});
    }
  } catch (e) {
    $('result').textContent = e.message;
    throw e;
  } finally {
    $('runTool').disabled = false;
  }
}
listen($('runTool'), () => play());
listen($('closePlayer'), () => $('player').close());
listen(
  $('player'),
  () => {
    $('video').pause();
    $('video').removeAttribute('src');
    $('video').load();
  },
  'close',
);
async function getShared() {
  const text = await call('shared');
  if (text) {
    navigate('queue');
    $('link').value = text;
    toast('Shared link ready to review');
  }
}
window.addEventListener('keydown', (e) => {
  if (!e.ctrlKey || document.querySelector('dialog[open]')) return;
  if (e.key === 'l') {
    navigate('queue');
    $('link').focus();
  } else if (e.key === 'Enter') $('form').requestSubmit();
  else if (['1', '2', '3', '4'].includes(e.key))
    navigate(['queue', 'history', 'tools', 'settings'][Number(e.key) - 1]);
  else return;
  e.preventDefault();
});
async function boot() {
  if (mobile && !localStorage.getItem('preferences')) prefs.limit = 1;
  savePrefs();
  settingsPanel();
  rememberQuality();
  if (prefs.days > 0) state.history = await call('historyTrim', { days: prefs.days });
  jobs.push(...M.restore(read('queue2', [])).filter((j) => !state.history.some((h) => h.id === j.id)));
  await policyCheck();
  started = true;
  if (mobile) {
    await getShared();
    if (prefs.clipboard && !$('link').value) {
      const text = await call('paste');
      if (/^https?:\/\//i.test(text)) $('link').value = text;
    }
  } else if (prefs.tray) call('trayPref', { value: true });
  healthView();
  window.addEventListener('online', () => policyCheck().then(pump));
  window.addEventListener('offline', () => policyCheck());
  setInterval(() => {
    if (jobs.some((j) => j.status === 'queued' || (mobile && ['active', 'paused'].includes(j.status))))
      policyCheck().catch(() => {});
  }, 4000);
  setInterval(tick, 1000);
}
