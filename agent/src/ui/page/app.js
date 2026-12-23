'use strict';
// The window. Everything from Windows or the phone goes in with textContent; the QR code is shown as an image.
const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const LOCKED = 'Open Dashy from the icon beside the clock.';
const GONE = "Dashy isn't running.";

// #k=<key>, or #k=<key>/phones to start on that page
const given = /[#&]k=([^&/]+)(?:\/(phones))?/.exec(location.hash);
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
  if (!ended) timer = setTimeout(poll, document.hidden ? 10000 : 2000); // out of sight it still has to hear "close"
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
    autoPair = phones === 0;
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
  if (!ok && state && !ended) settings(state.settings); // back to what the laptop says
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
document.addEventListener('visibilitychange', poll);
addEventListener('pagehide', () => {
  if (key) fetch('/api/bye', { method: 'POST', keepalive: true, headers: { 'X-Dashy-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: me }) }).catch(() => {});
});

if (key) poll();
else stop(LOCKED);
