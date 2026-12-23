'use strict';
// The window. Everything from Windows or the phone goes in with textContent; the QR code is shown as an image.
const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const LOCKED = 'Open Dashy from the icon beside the clock.';
const GONE = "Dashy isn't running.";

// #k=<key>, or #k=<key>/phones to start on that page
const given = /[#&]k=([^&/]+)(?:\/(phones|files))?/.exec(location.hash);
if (given) sessionStorage.setItem('dashy-key', given[1]);
let wanted = given?.[2] || null;
const me = crypto.randomUUID(); // this window, so the agent can tell an older one to close
if (location.hash) history.replaceState(null, '', location.pathname);
const key = sessionStorage.getItem('dashy-key');

let state = null, page = null, autoPair = false, ended = false, timer = 0, asking = false;
let codeAsked = 0; // goes up whenever the code is hidden, so a late answer is dropped
const busy = new Set(); // controls whose change is on its way: a poll leaves them alone

function stop(text) {
  ended = true;
  clearTimeout(timer);
  hideCode();
  dropping?.cancel();
  $('dropzone').hidden = true;
  if ($('confirm').open) $('confirm').close('no');
  $('app').hidden = true;
  $('message').hidden = false;
  $('message').textContent = text;
}

function offline(yes) {
  $('app').hidden = false;
  $('offline').hidden = !yes;
  document.querySelector('main').classList.toggle('stale', yes && !!state);
}

let toastTimer = 0;
function toast(text, bad) {
  $('toast').textContent = text;
  $('toast').className = bad ? 'bad' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, bad ? 7000 : 3000);
}

async function post(path, body) {
  try {
    const r = await fetch('/api/' + path, { method: 'POST', headers: { 'X-Dashy-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    if (r.status === 403) { stop(LOCKED); return null; }
    const a = await r.json();
    if (!a.ok) toast(a.error || "That didn't work.", true);
    return a.ok ? a : null;
  } catch {
    toast(GONE, true);
    return null;
  }
}

async function poll() {
  clearTimeout(timer);
  if (ended || asking) return;
  asking = true;
  try {
    const r = await fetch('/api/state', { headers: { 'X-Dashy-Key': key, 'X-Dashy-Window': me }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (r.status === 403) stop(LOCKED);
    else if (!r.ok) offline(true);
    else {
      const next = await r.json();
      if (!ended && next.closeWindow) {
        stop('Dashy has moved on. You can close this window.');
        window.close();
      } else if (!ended) { offline(false); render(next); }
    }
  } catch {
    if (!ended) offline(true);
  }
  asking = false;
  const moving = state?.transfers?.some((t) => t.state === 'asking' || t.state === 'running');
  if (!ended) timer = setTimeout(poll, document.hidden ? 10000 : moving ? 700 : 2000); // out of sight it still has to hear "close"
}

function go(to) {
  if (page === 'phones' && to !== 'phones') hideCode();
  page = to;
  for (const s of all('[data-view]')) s.hidden = s.dataset.view !== to;
  for (const b of all('[data-page]')) b.toggleAttribute('aria-current', b.dataset.page === to);
  document.querySelector('main').scrollTop = 0;
}

async function showCode(path) {
  const asked = ++codeAsked;
  const a = await post(path || 'code');
  if (!a || asked !== codeAsked) return false;
  $('qr').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(a.data.svg);
  $('code').value = a.data.code;
  $('qr').hidden = false;
  $('paste').hidden = false;
  $('show-code').hidden = true;
  return true;
}
function hideCode() {
  codeAsked++;
  $('qr').removeAttribute('src');
  $('code').value = '';
  $('code').hidden = true;
  $('qr').hidden = true;
  $('paste').hidden = true;
  $('show-code').hidden = false;
}

const degrees = (t) => (t == null ? null : Math.round(t) + ' °C');
const percent = (n) => Math.round(n) + '%';
const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

function tile(id, temp, load) {
  set(id, degrees(temp) || (load == null ? '–' : percent(load)));
  set(id + '-sub', load == null ? 'No reading' : temp == null ? 'busy' : percent(load) + ' busy');
}

// One bar for each half hour: its highest temperature. A half hour with no reading stays empty.
let drawn = '';
function chart(points, limit) {
  const SLOT = 30 * 60000, COUNT = 48, end = Date.now();
  const bars = new Array(COUNT).fill(null);
  for (const p of points) {
    const i = COUNT - 1 - Math.floor((end - p.t) / SLOT);
    if (p.cpu != null && i >= 0 && i < COUNT) bars[i] = Math.max(bars[i] ?? 0, p.cpu);
  }
  const has = bars.some((v) => v !== null);
  $('no-temps').hidden = has;
  $('chart-box').hidden = !has;
  const sig = bars.join() + '/' + limit;
  if (!has || sig === drawn) return;
  drawn = sig;
  const peak = Math.max(...bars.filter((v) => v !== null));
  const top = Math.max(100, peak);
  $('chart').replaceChildren(...bars.flatMap((v, i) => {
    if (v === null) return [];
    const h = Math.max(2, ((v - 20) / (top - 20)) * 96);
    const bar = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [name, value] of [['x', i * 20 + 2], ['y', 100 - h], ['width', 16], ['height', h]]) bar.setAttribute(name, value);
    if (v >= limit) bar.setAttribute('class', 'hot');
    return [bar];
  }));
  set('peak', 'Highest ' + degrees(peak));
  $('chart').setAttribute('aria-label', 'Processor temperature over the last 24 hours. Highest ' + degrees(peak) + '.');
}

const size = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(1) + ' GB');
const when = (t) => {
  const d = new Date(t), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? 'Today, ' + time : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + time;
};

const el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };
let listed = '';
function files(list) {
  $('no-files').hidden = list.length > 0;
  const sig = JSON.stringify([list, new Date().toDateString()]);
  if (sig === listed) return;
  listed = sig;
  const focused = document.activeElement?.closest('#files button');
  const was = focused && [focused.dataset.id, focused.dataset.do];
  $('files').replaceChildren(...list.map((f) => {
    const li = el('li'), text = el('div');
    text.append(el('b', f.name), el('span', size(f.size) + ', ' + when(f.at)));
    li.append(text);
    for (const [act, label] of [['open', 'Open'], ['show', 'Show in folder']]) {
      if (act === 'open' && !f.open) continue;
      const b = el('button', label);
      b.type = 'button';
      b.dataset.id = f.id;
      b.dataset.do = act;
      b.setAttribute('aria-label', label + ': ' + f.name);
      li.append(b);
    }
    return li;
  }));
  if (was) all('#files button').find((b) => b.dataset.id === was[0] && b.dataset.do === was[1])?.focus();
}

// A control the person is using is not written over.
function fill(control, prop, value) {
  if (busy.has(control) || (control !== null && control.dataset.dirty)) return;
  if (control[prop] !== value) control[prop] = value;
}

function settings(s) {
  const st = s.startup;
  fill($('startup'), 'checked', !!st?.on);
  if (!busy.has($('startup'))) $('startup').disabled = !st;
  set('startup-hint', !st ? "Dashy can't check this right now." : st.other && !st.on ? 'Another Dashy folder starts with Windows. Turn this on to use this one instead.' : 'It starts quietly, with its icon beside the clock.');
  for (const c of all('[data-alert]')) fill(c, 'checked', s.alerts[c.dataset.alert].on);
  for (const c of all('[data-limit]')) if (c !== document.activeElement) fill(c, 'value', String(s.alerts[c.dataset.limit].limit));
  const select = $('browser');
  if (select === document.activeElement || busy.has(select)) return;
  const sig = JSON.stringify([s.browsers, s.browser]);
  if (select.dataset.sig === sig) return;
  select.dataset.sig = sig;
  const options = s.browsers.map((b) => new Option(b.name, b.id));
  if (!s.browsers.some((b) => b.id === s.browser)) options.unshift(new Option(options.length ? 'Choose a browser' : 'No browser found', ''));
  select.replaceChildren(...options);
  select.value = s.browsers.some((b) => b.id === s.browser) ? s.browser : '';
  select.disabled = !s.browsers.length;
}

function render(next) {
  const had = state?.phones;
  state = next;
  const { phones, reading: r, playing: p } = next;
  if (page === null) {
    autoPair = phones === 0 && wanted !== 'files';
    const first = wanted || (autoPair ? 'phones' : 'overview');
    wanted = null;
    go(first);
    if (first === 'phones') showCode();
  } else if (autoPair && had === 0 && phones > 0) {
    autoPair = false;
    go('overview');
  }

  set('status', phones === 0 ? 'No phone connected' : phones === 1 ? 'Your phone is connected' : phones + ' phones are connected');
  $('dot').classList.toggle('on', phones > 0);
  set('phone-count', phones === 0 ? 'Connect your phone' : phones === 1 ? '1 phone connected' : phones + ' phones connected');
  tile('cpu', r?.cpuTemp, r?.cpu);
  tile('gpu', r?.gpuTemp, r?.gpu);
  const b = r?.battery;
  set('battery', b ? percent(b.percent) : '–');
  set('battery-sub', !r ? 'No reading' : !b ? 'No battery' : b.plugged === null ? '' : b.plugged ? 'Plugged in' : 'On battery');
  chart(next.temps, next.settings.alerts.hot.limit);
  $('playing').hidden = !p;
  if (p) {
    set('playing-state', /^playing$/i.test(p.status) ? 'Playing' : 'Paused');
    set('playing-title', p.title);
    set('playing-artist', p.artist ? 'by ' + p.artist : '');
  }
  files(next.files);
  transfers(next);
  reach(next);
  copies(next);
  extras(next);
  set('version', next.version);
  set('name', next.name);
  settings(next.settings);
}

async function change(control, path, body) {
  busy.add(control);
  const ok = await post(path, body);
  busy.delete(control);
  delete control.dataset.dirty;
  if (control === $('browser')) delete control.dataset.sig;
  if (!ok && state && !ended) { settings(state.settings); copies(state); extras(state); } // back to what the laptop says
  poll();
  return ok;
}

function ask(title, text, yes) {
  const d = $('confirm');
  set('confirm-title', title);
  set('confirm-text', text);
  set('confirm-yes', yes);
  d.returnValue = 'no';
  d.showModal();
  return new Promise((done) => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true }));
}

for (const b of all('[data-page]')) b.addEventListener('click', () => { autoPair = false; go(b.dataset.page); });
$('show-code').addEventListener('click', async () => { if (await showCode()) $('copy').focus(); });
$('hide-code').addEventListener('click', () => { hideCode(); $('show-code').focus(); });
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('code').value);
    toast('Code copied');
  } catch {
    $('code').hidden = false; // shown only when it can't be copied for you
    $('code').select();
    toast('Press Ctrl+C to copy the code.', true);
  }
});
$('new-code').addEventListener('click', async () => {
  if (!(await ask('Disconnect all phones?', 'Every phone has to scan the new code before it can connect again.', 'Disconnect and make a new code'))) return;
  hideCode();
  if (await showCode('new-code')) {
    autoPair = true;
    if (state) state.phones = 0;
    toast('New code made');
    poll();
  }
});
$('files').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) post('files/' + b.dataset.do, { id: b.dataset.id });
});
$('startup').addEventListener('change', (e) => change(e.target, 'startup', { on: e.target.checked }));
for (const c of all('[data-alert]')) c.addEventListener('change', () => change(c, 'alerts', { patch: { [c.dataset.alert]: { on: c.checked } } }));
for (const c of all('[data-limit]')) {
  c.addEventListener('input', () => { c.dataset.dirty = '1'; });
  c.addEventListener('change', () => {
    const n = Number(c.value);
    if (c.value !== '' && Number.isInteger(n) && n >= Number(c.min) && n <= Number(c.max)) return change(c, 'alerts', { patch: { [c.dataset.limit]: { limit: n } } });
    delete c.dataset.dirty;
    toast('Choose a number from ' + c.min + ' to ' + c.max + '.', true);
    if (state) c.value = String(state.settings.alerts[c.dataset.limit].limit);
  });
  c.addEventListener('blur', () => { if (!busy.has(c)) delete c.dataset.dirty; });
}
$('browser').addEventListener('change', (e) => { if (e.target.value) change(e.target, 'browser', { id: e.target.value }); });
$('log').addEventListener('click', () => post('log'));
$('quit').addEventListener('click', async () => {
  if (!(await ask('Quit Dashy?', 'Your phone disconnects until you start Dashy again.', 'Quit Dashy'))) return;
  if (await post('quit')) {
    stop('Dashy has quit. You can close this window.');
    window.close();
  }
});
// ---- transfers ----

const plural = (n) => (n === 1 ? '1 file' : n + ' files');
const amount = (n) => (n >= 10485760 && n < 1073741824 ? Math.round(n / 1048576) + ' MB' : size(n));
const timeLeft = (s) => (s < 60 ? Math.max(1, Math.round(s)) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min') + ' left';
const where = (room) => (room.drive ? room.drive + ' drive, ' : '') + room.folder + ', ' + size(room.free).replace('.0 ', ' ') + ' free';
const NO_FOLDER = "The folder isn't there. Pick another in Settings.";
const final = (s) => ['done', 'declined', 'cancelled', 'expired', 'failed'].includes(s);
const make = (tag, cls, text) => { const e = el(tag, text); if (cls) e.className = cls; return e; };
const press = (label, run, cls) => { const b = make('button', cls, label); b.type = 'button'; b.addEventListener('click', () => { if (!b.disabled) run(b); }); return b; };
const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

// One element for each item, kept between polls, so a focused button keeps its focus.
const kept = new WeakMap();
function sync(box, items, create, update) {
  const had = kept.get(box) || new Map(), now = new Map();
  items.forEach((item, i) => {
    const node = had.get(item.id) || create(item);
    now.set(item.id, node);
    update(node, item);
    if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null);
  });
  for (const [id, node] of had) if (!now.has(id)) node.remove();
  kept.set(box, now);
}

function title(t) {
  return t.count === 1 ? t.files[0].name : plural(t.count);
}

function names(list, t) {
  const sig = JSON.stringify(t.files);
  if (list.dataset.sig === sig) return;
  list.dataset.sig = sig;
  const rows = t.files.map((f) => {
    const li = el('li');
    const name = make('span', 'name', f.name);
    name.setAttribute('dir', 'auto');
    li.append(name, make('span', 'size', size(f.size)));
    return li;
  });
  if (t.count > t.files.length) rows.push(el('li', 'and ' + (t.count - t.files.length) + ' more'));
  list.replaceChildren(...rows);
}

function status(t) {
  if (t.state === 'running') {
    const pct = t.total ? Math.floor((t.done / t.total) * 100) : 100;
    return [pct + '%', t.rate == null ? null : amount(t.rate) + '/s', t.left == null ? null : timeLeft(t.left)].filter(Boolean).join(' · ');
  }
  if (t.state === 'asking') return (t.dir === 'in' ? 'Waiting for your answer' : 'Waiting for your phone to say yes') + (t.secondsLeft == null ? '' : ', ' + t.secondsLeft + ' s');
  return { waiting: 'Waiting for the connection', done: t.dir === 'in' ? 'Saved' : 'Sent', declined: 'Declined', cancelled: 'Cancelled', expired: 'Nobody answered in time' }[t.state] || t.error || "That didn't work.";
}

function row(t) {
  const li = make('li', 'transfer glass arrive');
  const bar = make('div', 'bar');
  bar.append(el('div'));
  const foot = make('div', 'foot');
  foot.append(make('span', 'status'), press('Cancel', () => post('transfers/cancel', { id: t.id }).then(poll), 'cancel'));
  li.append(el('b'), make('span', 'who'), make('ul', 'names'), bar, foot);
  return li;
}

function fillRow(li, t) {
  const q = (s) => li.querySelector(s);
  put(q('b'), title(t));
  q('b').setAttribute('dir', 'auto');
  put(q('.who'), (t.dir === 'in' ? 'From ' : 'To ') + (t.phone || 'your phone') + ', ' + size(t.total));
  q('.names').hidden = t.count === 1;
  names(q('.names'), t);
  q('.bar').hidden = t.state !== 'running' && t.state !== 'waiting';
  q('.bar div').style.transform = 'scaleX(' + (t.total ? Math.min(1, t.done / t.total) : 0) + ')';
  put(q('.status'), status(t));
  q('.status').classList.toggle('bad', t.state === 'failed');
  q('.cancel').hidden = final(t.state);
}

const answered = new Set(); // offers already answered here: a second click posts nothing
function offerCard(t) {
  const card = make('div', 'offer glass arrive');
  const answer = async (accept) => {
    if (answered.has(t.id)) return;
    answered.add(t.id);
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    if (!(await post('transfers/answer', { id: t.id, accept }))) {
      answered.delete(t.id);
      for (const b of card.querySelectorAll('button')) b.disabled = false;
    }
    poll();
  };
  const buttons = make('div', 'buttons');
  buttons.append(press('Decline', () => answer(false), 'no'), press('Receive', () => answer(true), 'primary yes'));
  card.append(el('h2'), make('ul', 'names'), make('p', 'hint to'), make('p', 'seconds'), buttons);
  return card;
}

function transfers(s) {
  const list = s.transfers || [], room = s.room;
  set('room', room === undefined ? '' : room ? 'Files from your phone go to ' + where(room) : NO_FOLDER);
  sync($('offers'), list.filter((t) => t.dir === 'in' && t.state === 'asking'), offerCard, (card, t) => {
    put(card.querySelector('h2'), (t.phone || 'Your phone') + ' wants to send ' + plural(t.count) + ', ' + size(t.total));
    names(card.querySelector('.names'), t);
    put(card.querySelector('.to'), room ? 'Saves to ' + where(room) : NO_FOLDER);
    put(card.querySelector('.seconds'), t.secondsLeft == null ? '' : t.secondsLeft + ' s to answer');
  });
  sync($('transfers'), list.filter((t) => !(t.dir === 'in' && t.state === 'asking')), row, fillRow);
  $('clear').hidden = !list.some((t) => final(t.state));
}

// ---- sending from this laptop ----

let dropping = null; // the drop being copied: { cancel() }

function upload(url, file, progress, hold) {
  return new Promise((done) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('X-Dashy-Key', key);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => progress(e.loaded);
    x.onload = () => {
      let a = {};
      try { a = JSON.parse(x.responseText); } catch { /* below */ }
      if (x.status === 403) stop(LOCKED);
      else if (!a.ok) toast(a.error || "That didn't work.", true);
      done(!!a.ok);
    };
    x.onerror = () => { toast(GONE, true); done(false); };
    x.onabort = () => done(false);
    hold(x);
    x.send(file);
  });
}

async function send(files) {
  let request = null, cancelled = false;
  dropping = { cancel: () => { cancelled = true; $('preparing').hidden = true; request?.abort(); } };
  const total = files.reduce((n, f) => n + f.size, 0);
  let sent = 0;
  const show = (now) => {
    const part = total ? Math.min(1, now / total) : 0;
    $('drop-fill').style.transform = 'scaleX(' + part + ')';
    set('drop-percent', Math.floor(part * 100) + '% of ' + size(total));
  };
  set('drop-name', files.length === 1 ? files[0].name : plural(files.length));
  show(0);
  $('preparing').hidden = false;
  const started = await post('send/drop', { files: files.map((f) => ({ name: f.name, size: f.size })) });
  const drop = started?.data?.drop;
  let ok = !!drop;
  for (let i = 0; ok && !cancelled && i < files.length; i++) {
    ok = await upload('/api/send/drop/' + encodeURIComponent(drop) + '/' + i, files[i], (n) => show(sent + n), (x) => { request = x; });
    sent += files[i].size;
    show(sent);
  }
  if (drop && ok && !cancelled) await post('send/drop/done', { drop });
  else if (drop) await post('send/drop/cancel', { drop });
  dropping = null;
  $('preparing').hidden = true;
  poll();
}

const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
for (const type of ['dragenter', 'dragover']) {
  addEventListener(type, (e) => {
    if (!hasFiles(e) || $('app').hidden) return;
    e.preventDefault();
    $('dropzone').hidden = false;
  });
}
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('dropzone').hidden = true; });
addEventListener('dragend', () => { $('dropzone').hidden = true; });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); // or the browser would open the file in place of this page
  $('dropzone').hidden = true;
  if (ended || !state) return;
  if ([...(e.dataTransfer.items || [])].some((i) => i.webkitGetAsEntry?.()?.isDirectory)) return toast("Dashy can't send folders. Zip it first.", true);
  if (state.can && !state.can.files) return toast(state.can.why?.files || "Dashy can't send files right now.", true);
  if (dropping) return toast('Wait until the first files are ready.', true);
  const files = [...e.dataTransfer.files];
  if (files.length > 100) return toast('Dashy can send up to 100 files at once.', true);
  if (files.length) { go('files'); send(files); }
});
$('drop-cancel').addEventListener('click', () => dropping?.cancel());
let picking = false;
$('send-files').addEventListener('click', async () => {
  if (picking || $('send-files').disabled) return;
  picking = $('send-files').disabled = true;
  await post('send/pick'); // answers when Windows' file window closes
  picking = false;
  if (state) reach(state);
  poll();
});
$('clear').addEventListener('click', () => post('transfers/clear').then(poll));

// ---- ring and links ----

function reach(s) {
  const can = s.can || { files: false, link: false, ring: false, why: {} }, ringing = s.ring === 'ringing';
  $('send-files').disabled = picking || !can.files;
  set('files-why', can.files ? '' : can.why.files || '');
  put($('ring'), ringing ? 'Stop ringing' : 'Ring my phone');
  $('ring').classList.toggle('primary', ringing);
  $('ring').disabled = !ringing && !can.ring;
  set('ring-why', s.ring === 'found' ? 'Found it' : ringing ? 'Your phone is ringing' : can.ring ? '' : can.why.ring || '');
  $('link-send').disabled = linking || !can.link;
  set('link-why', can.link ? '' : can.why.link || '');
}

let linking = false; // one link at a time, however often Enter is pressed
$('ring').addEventListener('click', async () => {
  if ($('ring').disabled) return;
  await post('ring', { on: state?.ring !== 'ringing' });
  poll();
});
$('link-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('link').value.trim();
  if (!url || linking || $('link-send').disabled) return;
  linking = $('link-send').disabled = true;
  if (await post('link', { url })) {
    $('link').value = '';
    toast('Link sent to your phone');
  }
  linking = false;
  if (state) reach(state);
});

// ---- copies ----

function clip(c) {
  const li = make('li', 'clip glass arrive');
  const body = make('div', 'body'), img = el('img'), text = el('p');
  img.alt = 'Copied picture';
  text.setAttribute('dir', 'auto');
  body.append(text, img, make('span', 'at'));
  const out = press('Send to phone', async () => { if (await post('clips/send', { id: c.id })) toast('Sent to your phone'); poll(); }, 'send');
  li.append(body, out, press('Remove', () => post('clips/remove', { id: c.id }).then(poll), 'remove'));
  return li;
}

function copies(s) {
  const c = s.clips || { on: false, items: [] }, can = s.can || { why: {} };
  fill($('clips-on'), 'checked', c.on);
  $('no-clips').hidden = !c.on || c.items.length > 0;
  $('clips-clear').hidden = !c.items.length;
  set('clips-why', !c.items.length || (can.link && can.files) ? '' : can.why.link || can.why.files || '');
  sync($('clips'), c.items, clip, (li, item) => {
    const text = li.querySelector('p'), img = li.querySelector('img');
    const picture = item.kind === 'image' && String(item.preview).startsWith('data:image/');
    text.hidden = picture;
    img.hidden = !picture;
    put(text, item.kind === 'image' ? 'Copied picture' : item.text || '');
    if (picture && img.getAttribute('src') !== item.preview) img.setAttribute('src', item.preview);
    put(li.querySelector('.at'), when(item.at));
    li.querySelector('.send').disabled = !(item.kind === 'image' ? can.files : can.link);
  });
}

$('clips-on').addEventListener('change', (e) => change(e.target, 'clips/on', { on: e.target.checked }));
$('clips-clear').addEventListener('click', () => post('clips/clear').then(poll));

// ---- folder, widget, look ----

function extras(s) {
  set('folder', s.room ? (s.room.drive ? s.room.drive + ' drive, ' : '') + s.room.folder : NO_FOLDER);
  $('folder-reset').hidden = !s.folderChanged;
  fill($('widget'), 'checked', !!s.widget);
  if (s.look && !looking) applyLook(s.look);
}

let look = { theme: 'mint', mode: 'system', photo: null }, looking = 0, wallVersion = null;
const system = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

function applyLook(next) {
  look = next;
  const root = document.documentElement;
  const photo = next.photo != null;
  root.setAttribute('data-theme', next.theme);
  root.setAttribute('data-mode', photo || next.mode === 'dark' || (next.mode === 'system' && system?.matches) ? 'dark' : 'light');
  root.toggleAttribute('data-photo', photo);
  for (const r of all('[name=theme]')) r.checked = r.value === next.theme;
  for (const r of all('[name=mode]')) {
    r.checked = r.value === next.mode;
    r.disabled = photo; // over a photo the dark set is used
  }
  $('photo-remove').hidden = !photo;
  if (typeof localStorage !== 'undefined') localStorage.setItem('dashy-look', JSON.stringify(next));
  wall(next.photo);
}

// The key is needed to read the photo, so it can't just be an address in the page.
async function wall(version) {
  if (version === wallVersion) return;
  wallVersion = version;
  if (version == null) {
    if ($('wall').src) URL.revokeObjectURL($('wall').src);
    $('wall').removeAttribute('src');
    $('wall').hidden = true;
    return;
  }
  if (!key) return;
  try {
    const r = await fetch('/api/photo', { headers: { 'X-Dashy-Key': key }, cache: 'no-store' });
    if (!r.ok) throw new Error();
    const blob = await r.blob();
    if (wallVersion !== version) return;
    if ($('wall').src) URL.revokeObjectURL($('wall').src);
    $('wall').src = URL.createObjectURL(blob);
    $('wall').hidden = false;
  } catch {
    if (wallVersion === version) wallVersion = null; // the next poll tries again
  }
}

async function choose(part) {
  looking++;
  applyLook({ ...look, ...part });
  const a = await post('look', part);
  looking--;
  if (!a) applyLook(state?.look || look);
  poll();
}

// Smaller, a little blurred, and shaded where bright: no channel ends above 100 of 255, so light text can be read over it.
async function prepare(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const g = canvas.getContext('2d');
  g.filter = 'blur(6px)';
  g.drawImage(picture, -12, -12, canvas.width + 24, canvas.height + 24); // past the edges, so they don't fade
  picture.close();
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height), px = pixels.data, top = 100 / 255;
  const dim = Array.from({ length: 256 }, (_, v) => (v ? (top * (1 - (1 - v / 255) ** (1 / top))) / (v / 255) : 1));
  for (let i = 0; i < px.length; i += 4) {
    const k = dim[Math.max(px[i], px[i + 1], px[i + 2])];
    px[i] *= k; px[i + 1] *= k; px[i + 2] *= k;
  }
  g.putImageData(pixels, 0, 0);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error())), 'image/jpeg', 0.85));
}

$('photo-pick').addEventListener('click', () => $('photo-file').click());
$('photo-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  $('photo-pick').disabled = true;
  try {
    const body = await prepare(file);
    const r = await fetch('/api/photo', { method: 'PUT', headers: { 'X-Dashy-Key': key, 'Content-Type': 'image/jpeg' }, body });
    if (r.status === 403) stop(LOCKED);
    const a = await r.json();
    if (a.ok) applyLook(a.data);
    else toast(a.error || "That didn't work.", true);
  } catch {
    toast("That photo couldn't be used. Try another one.", true);
  }
  $('photo-pick').disabled = false;
  poll();
});
$('photo-remove').addEventListener('click', async () => {
  const a = await post('photo/remove');
  if (a?.data) applyLook(a.data);
  poll();
});
for (const r of all('[name=theme]')) r.addEventListener('change', () => choose({ theme: r.value }));
for (const r of all('[name=mode]')) r.addEventListener('change', () => choose({ mode: r.value }));
system?.addEventListener('change', () => applyLook(look));
$('folder-pick').addEventListener('click', async () => {
  $('folder-pick').disabled = true;
  await post('folder/pick');
  $('folder-pick').disabled = false;
  poll();
});
$('folder-reset').addEventListener('click', () => post('folder/reset').then(poll));
$('widget').addEventListener('change', (e) => change(e.target, 'widget', { on: e.target.checked }));

document.addEventListener('visibilitychange', poll);
addEventListener('pagehide', () => {
  if (key) fetch('/api/bye', { method: 'POST', keepalive: true, headers: { 'X-Dashy-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: me }) }).catch(() => {});
});

// the look from last time, at once, so the page doesn't flash
let before = null;
try { before = JSON.parse(typeof localStorage === 'undefined' ? 'null' : localStorage.getItem('dashy-look')); } catch { /* the usual look */ }
applyLook(before?.theme ? before : look);
if (key) poll();
else stop(LOCKED);
