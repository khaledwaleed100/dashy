'use strict';
// The window. Everything from Windows or the phone goes in with textContent; the QR code is shown as an image.
const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const LOCKED = 'Open Rabtix from the icon beside the clock.';
const GONE = "Rabtix isn't running.";

// Where the window can open straight away: #k=<key>/phones (or files, link), or just #phones once it has the key.
// "link" is Home with the Send a link box open.
const place = () => /^#(?:k=[^&/]+\/)?(phones|files|link)$/.exec(location.hash)?.[1] || null;
const given = /[#&]k=([^&/]+)/.exec(location.hash);
if (given) sessionStorage.setItem('dashy-key', given[1]);
let wanted = place();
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
  animate();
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
    const r = await fetch('/api/' + path, { method: 'POST', headers: { 'X-Rabtix-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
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
    const r = await fetch('/api/state', { headers: { 'X-Rabtix-Key': key, 'X-Rabtix-Window': me }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (r.status === 403) stop(LOCKED);
    else if (!r.ok) offline(true);
    else {
      const next = await r.json();
      if (!ended && next.closeWindow) {
        stop('Rabtix has moved on. You can close this window.');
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
  for (const b of all('nav [data-page]')) b.toggleAttribute('aria-current', b.dataset.page === to);
  // on Home an offer is shown large in the middle; elsewhere it is a card on top
  if (to === 'overview') $('mid').prepend($('offers'));
  else document.querySelector('main').insertBefore($('offers'), document.querySelector('[data-view]'));
  document.querySelector('main').scrollTop = 0;
  repaint();
}

function openLink() {
  go('overview');
  $('link-form').hidden = false;
  $('acts').hidden = true;
  $('link-open').setAttribute('aria-expanded', 'true');
  $('link').focus?.();
}
function closeLink() {
  $('link-form').hidden = true;
  $('acts').hidden = false;
  $('link-open').setAttribute('aria-expanded', 'false');
}

function arrive(to) {
  if (to === 'link') return openLink();
  go(to);
  if (to === 'phones') showCode();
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

const degrees = (t) => (t == null ? null : Math.round(t) + '°');
const percent = (n) => Math.round(n) + '%';
const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

function tile(id, temp, load) {
  set(id, degrees(temp) || (load == null ? '–' : percent(load)));
  set(id + '-sub', load == null ? 'No reading' : temp == null ? 'busy' : percent(load) + ' busy');
}

// ---- pixels ----

const css = (name) => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '');
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// The canvas's size in CSS pixels, sharp on a scaled screen. null while it can't be seen.
function surface(canvas, width, height) {
  const g = canvas.getContext?.('2d');
  const w = canvas.clientWidth ?? width, h = canvas.clientHeight ?? height;
  if (!g || !w || !h) return null;
  const k = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) {
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
  }
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

const noise = (x, y) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v); };

// The stream: solid up to the real part, a crumbling front, loose pixels ahead. A file from the phone runs right to left.
let flow = { mode: 'none', part: 0, shown: 0, in: false }, clock = 0, sweepAt = 0, frame = 0, painted = 0, streamDrawn = '';
function paintStream() {
  const s = surface($('stream'), 340, 92);
  if (!s) return;
  streamDrawn = [flow.mode, flow.shown, flow.in].join();
  const { g, w, h } = s, rows = 8, pitch = h / rows, cols = Math.floor(w / pitch), left = (w - cols * pitch) / 2, side = pitch * 0.72;
  const running = flow.mode === 'run', sweep = flow.mode === 'sweep', front = flow.shown * cols;
  const off = css('--text'), solid = css('--accent'), loose = css('--sky');
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const px = left + (flow.in ? cols - 1 - x : x) * pitch, py = y * pitch;
      let a = 0, colour = solid;
      if (running) {
        const d = x - front;
        if (d < -4 * noise(x, y)) a = 1;
        else if (d < 0) a = 0.55;
        else if (flow.part < 1 && d < cols * 0.45) {
          colour = loose;
          if (noise((((x - Math.floor(clock * 8)) % 997) + 997) % 997, y + 50) > 0.62 + (d / cols) * 0.8) a = Math.max(0.15, 0.85 - (d / cols) * 1.3);
        }
      } else if (sweep) {
        const d = (performance.now() - sweepAt) / 700 * (cols + 8) - x - noise(x, y) * 3;
        if (d > 0 && d < 8) a = 1 - d / 8;
      }
      g.globalAlpha = 0.08;
      g.fillStyle = off;
      g.fillRect(px, py, side, side);
      if (a > 0) {
        g.globalAlpha = a;
        g.fillStyle = colour;
        g.fillRect(px, py, side, side);
      }
    }
  }
  g.globalAlpha = 1;
}

// Frames are asked for only while something moves where it can be seen, and at most 30 are drawn in a second.
const moving = () => (flow.mode === 'run' || flow.mode === 'sweep') && page === 'overview' && !document.hidden && !ended && $('offline').hidden && !still() && !$('flow').hidden && typeof requestAnimationFrame === 'function';
function animate() {
  if (!moving()) {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  } else if (!frame) frame = requestAnimationFrame(step);
}
function step(now) {
  frame = 0;
  if (now - painted >= 32) {
    clock += Math.min(0.1, (now - painted) / 1000);
    painted = now;
    flow.shown += (flow.part - flow.shown) * 0.15;
    if (flow.mode === 'sweep' && performance.now() - sweepAt > 1000) flow.mode = 'rest';
    paintStream();
  }
  animate();
}

// The last 24 hours as columns of pixels, each the highest temperature of its stretch of time.
let day = { points: [], limit: 100 }, drawn = '';
function chart(points, limit) {
  day = { points, limit };
  const known = points.filter((p) => p.cpu != null && Date.now() - p.t < 86400000);
  $('no-temps').hidden = known.length > 0;
  $('chart-box').hidden = !known.length;
  if (!known.length) return;
  const peak = Math.max(...known.map((p) => p.cpu));
  set('peak', 'Processor temperature, highest ' + degrees(peak));
  $('chart').setAttribute('aria-label', 'Processor temperature over the last 24 hours. Highest ' + degrees(peak) + '.');
  if (page === 'overview') paintDay();
}
function paintDay(force) {
  const canvas = $('chart'), end = Date.now(), cols = Math.floor((canvas.clientWidth || 0) / 6);
  if (!cols) return;
  const bars = new Array(cols).fill(null);
  for (const p of day.points) {
    const i = cols - 1 - Math.floor(((end - p.t) / 86400000) * cols);
    if (p.cpu != null && i >= 0 && i < cols) bars[i] = Math.max(bars[i] ?? 0, p.cpu);
  }
  const sig = bars.join() + '/' + day.limit;
  if (sig === drawn && !force) return;
  const s = surface(canvas, 1000, 60);
  if (!s) return;
  drawn = sig;
  const top = Math.max(100, ...bars.map((v) => v ?? 0)), rows = 10, pitch = s.h / rows, left = s.w - cols * 6;
  const off = css('--text'), on = css('--bar'), hot = css('--hot');
  bars.forEach((v, x) => {
    const high = v === null ? 0 : Math.max(1, Math.round(((v - 30) / (top - 30)) * rows));
    for (let y = 0; y < rows; y++) {
      s.g.globalAlpha = y < high ? 1 : 0.08;
      s.g.fillStyle = y < high ? (v >= day.limit ? hot : on) : off;
      s.g.fillRect(left + x * 6, s.h - (y + 1) * pitch + 1, 4.5, pitch - 1.5);
    }
  });
  s.g.globalAlpha = 1;
}
function repaint() {
  if (page === 'overview') { paintStream(); paintDay(true); }
  animate();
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
  set('startup-hint', !st ? "Rabtix can't check this right now." : st.other && !st.on ? 'Another Rabtix folder starts with Windows. Turn this on to use this one instead.' : 'It starts quietly, with its icon beside the clock.');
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

const AWAY_SAYS = {
  off: 'Your phone reaches this laptop only on the same Wi-Fi.',
  connecting: 'Connecting to the away server…',
  ready: 'On. Open Rabtix on your phone once on this Wi-Fi; after that it works from anywhere while this laptop is awake.',
  limit: 'Away is used up for today. It works again tomorrow.',
  unreachable: "Can't reach the away server. This network may be blocking it. Rabtix keeps trying.",
};
function away(a) {
  $('away-card').hidden = !a;
  const q = $('away-q');
  if (a) {
    fill($('away'), 'checked', a.on);
    fill($('away-ask'), 'checked', a.ask);
    $('away-ask').disabled = !a.on;
    set('away-status', AWAY_SAYS[a.on ? a.status : 'off'] || '');
  }
  if (a?.asking && !q.open) {
    q.dataset.id = a.asking.id;
    set('away-q-text', (a.asking.name || 'A phone') + ' is away from home and wants to see the screen or use the touchpad and keyboard.');
    q.returnValue = 'no';
    q.showModal();
  } else if (!a?.asking && q.open) q.close('no');
}

// phones with Rabtix open, or else those connected in the background
const present = (s) => s.phones || s.background || 0;

function render(next) {
  const had = state && present(state);
  state = next;
  const { reading: r, playing: p } = next, phones = present(next);
  // a code that has let a phone in is used up: one that is on show is fetched again
  if (page === 'phones' && !$('qr').hidden) void showCode();
  if (page === null) {
    autoPair = phones === 0 && wanted !== 'files' && wanted !== 'link';
    const first = wanted || (autoPair ? 'phones' : 'overview');
    wanted = null;
    arrive(first);
  } else if (autoPair && had === 0 && phones > 0) {
    autoPair = false;
    go('overview');
  }

  const counted = phones === 0 ? 'Connect your phone' : phones === 1 ? '1 phone connected' : phones + ' phones connected';
  set('phone-count', counted);
  set('phones-line', phones === 0 ? 'No phone connected' : counted);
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
  away(next.away);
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
    if (state) state.phones = state.background = 0;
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
  if (!(await ask('Quit Rabtix?', 'Your phone disconnects until you start Rabtix again.', 'Quit Rabtix'))) return;
  if (await post('quit')) {
    stop('Rabtix has quit. You can close this window.');
    window.close();
  }
});
// ---- transfers ----

const plural = (n) => (n === 1 ? '1 file' : n + ' files');
const amount = (n) => (n >= 10485760 && n < 1073741824 ? Math.round(n / 1048576) + ' MB' : size(n));
const timeLeft = (s) => (s < 60 ? Math.max(1, Math.round(s)) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min') + ' left';
const where = (room) => (room.drive ? room.drive + ' drive, ' : '') + room.folder + ', ' + size(room.free).replace('.0 ', ' ') + ' free';
const longLeft = (s) => (s < 60 ? Math.max(1, Math.round(s)) + ' seconds' : s < 3600 ? Math.ceil(s / 60) + (s <= 60 ? ' minute' : ' minutes') : Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min') + ' left';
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

// The middle of Home: the newest moving file, its end for a moment, or the resting pixels.
let flowId = null, over = null, overTimer = 0, preparing = null, named = '';
const GOING = ['running', 'waiting', 'asking'];
function middle() {
  const list = state?.transfers || [], phones = state ? present(state) : 0;
  const going = list.filter((t) => GOING.includes(t.state) && !(t.dir === 'in' && t.state === 'asking'));
  const t = going.find((x) => x.state === 'running') || going[0];
  const ran = !t && flowId && list.find((x) => x.id === flowId && final(x.state));
  if (ran) {
    over = ran;
    clearTimeout(overTimer);
    overTimer = setTimeout(() => { over = null; middle(); }, 6000);
    if (ran.state === 'done') { flow.mode = 'sweep'; sweepAt = typeof performance === 'undefined' ? 0 : performance.now(); }
  }
  flowId = t?.id || null;
  if (t) over = null;
  const show = t || over;
  if (t) {
    const part = t.total ? Math.min(1, t.done / t.total) : 0;
    const fresh = flow.id !== t.id;
    Object.assign(flow, { id: t.id, mode: t.state === 'running' ? 'run' : 'rest', part, in: t.dir === 'in' });
    if (fresh || still() || !frame) flow.shown = part;
  } else if (flow.mode !== 'sweep' || !over) flow.mode = phones ? 'rest' : 'none';
  const name = preparing ? preparing.name : show ? title(show) : '';
  put($('flow-name'), name);
  let text = preparing ? preparing.text : '';
  if (!preparing && show) {
    text = show.state === 'running' ? [Math.floor(flow.part * 100) + '%', show.rate == null ? null : amount(show.rate) + ' a second', show.left == null ? null : longLeft(show.left)].filter(Boolean).join(', ') : status(show);
  } else if (!preparing && phones) text = 'Drop files on the phone to send them.';
  put($('flow-state'), text);
  $('flow-state').classList.toggle('bad', show?.state === 'failed');
  $('flow-cancel').hidden = !preparing && !t;
  $('flow-more').hidden = going.length < 2;
  put($('flow-more'), 'and ' + (going.length - 1) + ' more');
  $('stream').setAttribute('class', flow.mode);
  $('stream').setAttribute('aria-label', !t ? (show ? name + ': ' + text : 'No file is moving')
    : name + ': ' + (t.state === 'running' ? Math.floor(flow.part * 100) + '% ' + (t.dir === 'in' ? 'received from your phone' : 'sent to your phone') : text));
  // a resting stream is drawn once, not at every poll
  if (!document.hidden && streamDrawn !== [flow.mode, flow.shown, flow.in].join()) paintStream();
  animate();
}

function device(s) {
  named = s.phoneName || (s.transfers || []).find((t) => t.phone)?.phone || named;
  const n = present(s);
  $('device').classList.toggle('none', n === 0);
  put($('phone-name'), n === 0 ? 'Add a phone' : n === 1 ? named || 'Your phone' : n + ' phones');
  put($('phone-state'), n === 0 ? 'No phone connected. Scan a code to connect one.' : s.phones ? 'Connected' : 'Connected in the background');
  $('phone-drop').hidden = n === 0;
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
  set('home-room', room === undefined ? '' : room ? 'Files you receive go to ' + (room.drive ? room.drive + ' drive, ' : '') + room.folder + '. ' + size(room.free).replace('.0 ', ' ') + ' free.' : NO_FOLDER);
  $('flow').hidden = list.some((t) => t.dir === 'in' && t.state === 'asking');
  device(s);
  middle();
}

// ---- sending from this laptop ----

let dropping = null; // the drop being copied: { cancel() }

function upload(url, file, progress, hold) {
  return new Promise((done) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('X-Rabtix-Key', key);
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
  const getting = () => { $('preparing').hidden = !preparing; middle(); };
  dropping = { cancel: () => { cancelled = true; preparing = null; getting(); request?.abort(); } };
  const total = files.reduce((n, f) => n + f.size, 0);
  let sent = 0;
  const show = (now) => {
    const part = total ? Math.min(1, now / total) : 0;
    $('drop-fill').style.transform = 'scaleX(' + part + ')';
    set('drop-percent', Math.floor(part * 100) + '% of ' + size(total));
    if (cancelled) return;
    preparing = { name: $('drop-name').textContent, text: 'Getting ready, ' + $('drop-percent').textContent };
    getting();
  };
  set('drop-name', files.length === 1 ? files[0].name : plural(files.length));
  show(0);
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
  preparing = null;
  getting();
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
  if ([...(e.dataTransfer.items || [])].some((i) => i.webkitGetAsEntry?.()?.isDirectory)) return toast("Rabtix can't send folders. Zip it first.", true);
  if (state.can && !state.can.files) return toast(state.can.why?.files || "Rabtix can't send files right now.", true);
  if (dropping) return toast('Wait until the first files are ready.', true);
  const files = [...e.dataTransfer.files];
  if (files.length > 100) return toast('Rabtix can send up to 100 files at once.', true);
  if (files.length) { if (page !== 'overview') go('files'); send(files); }
});
$('drop-cancel').addEventListener('click', () => dropping?.cancel());
let picking = false;
const SENDERS = ['send-files', 'home-send', 'phone-drop'];
async function pick() {
  if (picking || $('send-files').disabled) return;
  picking = true;
  for (const id of SENDERS) $(id).disabled = true;
  await post('send/pick'); // answers when Windows' file window closes
  picking = false;
  if (state) reach(state);
  poll();
}
for (const id of SENDERS) $(id).addEventListener('click', pick);
$('flow-cancel').addEventListener('click', () => {
  if (preparing) return dropping?.cancel();
  if (flowId) post('transfers/cancel', { id: flowId }).then(poll);
});
$('clear').addEventListener('click', () => post('transfers/clear').then(poll));

// ---- ring and links ----

function reach(s) {
  const can = s.can || { files: false, link: false, ring: false, why: {} }, ringing = s.ring === 'ringing';
  for (const id of SENDERS) $(id).disabled = picking || !can.files;
  set('files-why', can.files ? '' : can.why.files || '');
  put($('ring'), ringing ? 'Stop ringing' : 'Ring my phone');
  $('ring').classList.toggle('primary', ringing);
  $('ring').disabled = !ringing && !can.ring;
  set('ring-why', s.ring === 'found' ? 'Found it' : ringing ? 'Your phone is ringing' : can.ring ? '' : can.why.ring || '');
  $('link-send').disabled = linking || !can.link;
  set('link-why', can.link ? '' : can.why.link || '');
  const why = (!can.files && can.why.files) || (!can.link && can.why.link) || '';
  set('home-why', why === $('ring-why').textContent ? '' : why);
}

let linking = false; // one link at a time, however often Enter is pressed
$('ring').addEventListener('click', async () => {
  if ($('ring').disabled) return;
  await post('ring', { on: state?.ring !== 'ringing' });
  poll();
});
$('link-open').addEventListener('click', () => openLink());
$('link-close').addEventListener('click', () => { closeLink(); $('link-open').focus?.(); });
$('link-form').addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeLink(); $('link-open').focus?.(); } });
$('link-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('link').value.trim();
  if (!url || linking || $('link-send').disabled) return;
  linking = $('link-send').disabled = true;
  if (await post('link', { url })) {
    $('link').value = '';
    toast('Link sent to your phone');
    closeLink();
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
  const again = press('Copy', async () => { if (await post('clips/copy', { id: c.id })) toast('Copied. Paste it with Ctrl+V.'); }, 'again');
  li.append(body, again, out, press('Remove', () => post('clips/remove', { id: c.id }).then(poll), 'remove'));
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
  drawn = '';
  repaint();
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
    const r = await fetch('/api/photo', { headers: { 'X-Rabtix-Key': key }, cache: 'no-store' });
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
    const r = await fetch('/api/photo', { method: 'PUT', headers: { 'X-Rabtix-Key': key, 'Content-Type': 'image/jpeg' }, body });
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

$('away').addEventListener('change', (e) => change(e.target, 'away', { on: e.target.checked }));
$('away-ask').addEventListener('change', (e) => change(e.target, 'away', { ask: e.target.checked }));
// closing it any way but "Allow" is a no
$('away-q').addEventListener('close', () => post('away/answer', { id: $('away-q').dataset.id, allow: $('away-q').returnValue === 'yes' }).then(poll));

document.addEventListener('visibilitychange', () => { animate(); poll(); });
addEventListener('resize', repaint);
addEventListener('hashchange', () => {
  const to = place();
  if (!to) return;
  history.replaceState(null, '', location.pathname);
  if (!state || ended) wanted = to;
  else { autoPair = false; arrive(to); }
});

addEventListener('pagehide', () => {
  if (key) fetch('/api/bye', { method: 'POST', keepalive: true, headers: { 'X-Rabtix-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: me }) }).catch(() => {});
});

// the look from last time, at once, so the page doesn't flash
let before = null;
try { before = JSON.parse(typeof localStorage === 'undefined' ? 'null' : localStorage.getItem('dashy-look')); } catch { /* the usual look */ }
applyLook(before?.theme ? before : look);
if (key) poll();
else stop(LOCKED);
