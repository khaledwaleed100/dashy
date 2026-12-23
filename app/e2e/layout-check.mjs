// Phone layout check: opens every page of the built app on an emulated 360 x 780 gesture-bar phone,
// connected to the fake agent, and checks insets, tap sizes, the Home button's place and contained scrolling.
// Usage: npx ng build --configuration development && npm run check:layout
// Prints each failure as `route: check: detail` and exits 1, or prints `all layout checks passed`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..');
const AGENT = resolve(APP, '../agent');
const DIST = join(APP, 'dist/app/browser');
const SHOTS = resolve(APP, '../.superpowers/sdd/2026-12-20-dashy-v2-phase1-new-look/shots');

const ROUTES = ['home', 'stats', 'history', 'media', 'youtube', 'clipboard', 'files', 'screen', 'tasks', 'apps', 'remote', 'touchpad', 'controls', 'settings', 'pair?again=1'];
// The re-pair screen has no header, house or tab content: it gets its own, smaller set of checks (checkPair).
const isPair = (route) => route.startsWith('pair');
const shotName = (route) => route.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '');
// LAYOUT_HEIGHT=640 npm run check:layout tries a shorter phone; 780 is the reference and the default.
// Known Phase 1 limit: at 640 px tall, media-fold fails (the Media page can't fit cover, chips, progress and transport
// above the house without targets under 48 px). Accepted as rare at today's phone sizes; the default run stays at 780.
const VIEWPORT = { width: 360, height: Number(process.env.LAYOUT_HEIGHT) || 780 };
const INSET_TOP = 32;
const INSET_BOTTOM = 48;

function loadPlaywright() {
  try { return createRequire(import.meta.url)('playwright'); } catch {}
  // preinstalled globally: fall back to the global module paths
  const req = createRequire(join(process.execPath, '../../lib/node_modules/'));
  return req('playwright');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Round B: the agent's FAKE mode answers mixer.list (Chrome with a long name, Spotify, an inactive Discord), mixer.set/mute,
// power.get (mode 'balanced') and power.keepAwake/power.mode. It starts with Keep awake off, so switch it on (1 hour) from a side
// connection: the Controls page then renders the "until" line and the length chips too.
async function primeAgent(port, token) {
  const WebSocket = createRequire(join(AGENT, 'package.json'))('ws');
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  ws.send(JSON.stringify({ type: 'hello', token }));
  const reply = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('power.keepAwake got no reply')), 8000);
    ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'result' && m.id === 1) { clearTimeout(t); res(m); } });
  });
  ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'power.keepAwake', args: { on: true, minutes: 60, screen: false } }));
  const m = await reply;
  ws.close();
  if (!m.ok) throw new Error(`power.keepAwake failed: ${m.error}`);
}

// ---------- fake agent ----------
// The agent refuses to start without a LAN address (it puts one in the pairing QR). A sandbox or CI box may have
// none (only a public or test address), so when there isn't a private one, hand it a stand-in; the check connects over 127.0.0.1 either way.
const LAN_SHIM = `import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
const real = os.networkInterfaces.bind(os);
os.networkInterfaces = () => { const l = real();
  const lan = Object.values(l).flat().some((i) => i && i.family === 'IPv4' && !i.internal && /^(192\\.168\\.|10\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(i.address));
  return lan ? l : { ...l, check0: [{ address: '192.168.0.2', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.0.2/24' }] }; };
syncBuiltinESMExports();`;
// Round D: the agent's FAKE mode appends every remote-input call to this file (one JSON array per line).
const INPUT_LOG = join(tmpdir(), `dashy-layout-check-input-${process.pid}.log`);
// Round E: the fake agent saves received files here (its Downloads\\Dashy). Nested two levels inside a fresh temp folder, so that a
// name that climbs out with "..\\.." still lands where the whole-tree snapshot sees it.
const FILES_ROOT = mkdtempSync(join(tmpdir(), 'dashy-layout-files-'));
const FILES_DIR = join(FILES_ROOT, 'a', 'b', 'Dashy');
const OUT_DIR = join(FILES_DIR, 'To phone');
const cleanFiles = () => { try { rmSync(FILES_ROOT, { recursive: true, force: true }); } catch {} };
let agent;
function startAgent() {
  agent = spawn('npx', ['tsx', 'src/main.ts'], {
    cwd: AGENT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FAKE: '1', NO_BROWSER: '1', DASHY_FAKE_INPUT_LOG: INPUT_LOG, DASHY_FAKE_FILES_DIR: FILES_DIR,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=data:text/javascript,${encodeURIComponent(LAN_SHIM)}`.trim() },
  });
  let log = '';
  agent.stdout.on('data', (d) => { log += d; });
  agent.stderr.on('data', (d) => { log += d; });
  agent.on('exit', (code) => { if (code && !stopping) console.error(`agent exited with ${code}:\n${log}`); });
  return () => log;
}
let stopping = false;
function stopAgent() {
  stopping = true;
  if (agent && agent.exitCode === null) {
    try { process.kill(-agent.pid, 'SIGTERM'); } catch {}
  }
}
const portOpen = (port) => new Promise((r) => {
  const s = connect(port, '127.0.0.1', () => { s.end(); r(true); });
  s.on('error', () => r(false));
});
async function waitForPort(port, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (agent.exitCode !== null) throw new Error('the agent stopped before it opened its port');
    if (await portOpen(port)) return;
    await sleep(250);
  }
  throw new Error(`the agent did not open port ${port} within ${ms / 1000} s`);
}
async function readConfig(ms = 30000) {
  const file = join(AGENT, 'config.json');
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(file)) {
      try { const c = JSON.parse(readFileSync(file, 'utf8')); if (c.token && c.port) return c; } catch {}
    }
    await sleep(200);
  }
  throw new Error('agent/config.json did not appear');
}

// ---------- static server for the built app ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.map': 'application/json' };
function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
    if (!file.startsWith(DIST) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// ---------- in-page measurements ----------
// All run inside the page. "Visible" means rendered, not visibility:hidden, not fully transparent, with a non-empty box.
const PAGE_HELPERS = () => {
  window.__visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  };
  window.__label = (el) => {
    const t = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} "${t}"`;
  };
};

async function initPhone(context, pairing) {
  await context.addInitScript(({ pairing, top, bottom }) => {
    localStorage.setItem('pairing', pairing);
    // emulate a gesture-bar phone: the insets Capacitor's SystemBars would publish on <html>
    const apply = () => {
      document.documentElement.style.setProperty('--safe-area-inset-top', `${top}px`);
      document.documentElement.style.setProperty('--safe-area-inset-bottom', `${bottom}px`);
    };
    if (document.documentElement) apply();
    else new MutationObserver((_, mo) => { if (document.documentElement) { apply(); mo.disconnect(); } }).observe(document, { childList: true });
  }, { pairing, top: INSET_TOP, bottom: INSET_BOTTOM });
  await context.addInitScript(PAGE_HELPERS);
}

async function settle(page, ms = 400) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await sleep(ms);
}

// 8. touch-scroll: a finger swipe must scroll the page. (A wheel or scrollTo can work while touch does not: touch scrolling
//    starts at the innermost scroll container, and one with overscroll-behavior: none stops it from reaching the viewport.)
//    A tall spacer makes the page scrollable on every phone size.
async function checkTouchScroll(browser, base, pairing, fail, route = 'home') {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  try {
    await initPhone(context, pairing);
    const page = await context.newPage();
    await page.goto(`${base}#/${route}`);
    await page.locator('.pill.online').waitFor({ timeout: 15000 }).catch(() => fail(route, 'setup', 'touch-scroll: never showed Online'));
    await settle(page, 800);
    await page.evaluate(() => { const d = document.createElement('div'); d.id = 'touch-spacer'; d.style.cssText = 'height:2000px'; document.querySelector('main').appendChild(d); });
    const cdp = await context.newCDPSession(page);
    const x = Math.round(VIEWPORT.width / 2), y0 = Math.round(VIEWPORT.height * 0.75), y1 = Math.round(VIEWPORT.height * 0.25);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12 }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(600);
    const moved = await page.evaluate(() => Math.round(window.scrollY));
    if (moved <= 0) fail(route, 'touch-scroll', 'a finger swipe did not scroll the page (check overscroll-behavior / overflow on html and body)');
  } finally { await context.close(); }
}


// ---------- 9. real touch end-to-end: the Touchpad against the agent's fake input log ----------
const readLog = () => (existsSync(INPUT_LOG) ? readFileSync(INPUT_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const clearLog = () => writeFileSync(INPUT_LOG, '');
async function waitLog(pred, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const l = readLog(); if (pred(l)) return l; await sleep(40); }
  return readLog();
}
const sum = (log, kind, i) => log.filter((e) => e[0] === kind).reduce((a, e) => a + e[i], 0);
const btns = (log) => log.filter((e) => e[0] === 'button').map((e) => `${e[1]} ${e[2] ? 'down' : 'up'}`);
const touch = (cdp, type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
async function dragTouch(cdp, from, to, steps, gap, extra = []) {
  await touch(cdp, 'touchStart', [...extra, { id: 11, ...from }]);
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, 'touchMove', [...extra, { id: 11, x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }]);
    await sleep(gap);
  }
}

async function checkTouchInput(browser, base, pairing, fail) {
  const route = 'touchpad';
  const scenario = async (name, fn, viewport = VIEWPORT) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    try {
      await initPhone(context, pairing);
      const page = await context.newPage();
      page.on('pageerror', (e) => fail(route, name, `page error: ${e.message}`));
      await page.goto(`${base}#/${route}`);
      await page.locator('.pill.online').waitFor({ timeout: 15000 }).catch(() => fail(route, name, 'never showed Online'));
      await page.locator('.pad').waitFor({ timeout: 5000 }).catch(() => fail(route, name, 'no touchpad on the page'));
      await settle(page, 600);
      clearLog(); // the fake sink truncates only when the agent starts
      const cdp = await context.newCDPSession(page);
      await fn({ page, cdp, vp: viewport });
    } catch (e) {
      fail(route, name, `error: ${e.message}`);
    } finally {
      await context.close();
      await sleep(700); // the page's leave-and-disconnect release must land before the next scenario clears the log
    }
  };
  const padPt = async (page, dx = 0, dy = 0) => { const b = await page.locator('.pad').boundingBox(); return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 + dy }; };

  // (a) one finger drag of ~120 px: summed moves are roughly 120 x the Normal speed (1.4), within 25 %
  await scenario('drag-moves', async ({ page, cdp }) => {
    const c = await padPt(page);
    await dragTouch(cdp, { x: c.x - 60, y: c.y }, { x: c.x + 60, y: c.y }, 8, 80);
    await touch(cdp, 'touchEnd', []);
    await sleep(500);
    const log = readLog();
    const dx = sum(log, 'move', 1), dy = sum(log, 'move', 2);
    const want = 120 * 1.4;
    if (dx < want * 0.75 || dx > want * 1.25) fail(route, 'drag-moves', `120 px of finger travel gave a summed move of ${dx} (expected about ${want}, +-25 %)`);
    if (Math.abs(dy) > 6) fail(route, 'drag-moves', `a horizontal drag moved the pointer ${dy} vertically`);
    if (log.some((e) => e[0] !== 'move')) fail(route, 'drag-moves', `a plain drag also logged ${JSON.stringify(log.filter((e) => e[0] !== 'move'))}`);
  });

  // (b) a quick tap is exactly one left click
  await scenario('tap-click', async ({ page, cdp }) => {
    const c = await padPt(page);
    await touch(cdp, 'touchStart', [{ id: 1, ...c }]); await sleep(40); await touch(cdp, 'touchEnd', []);
    await waitLog((l) => btns(l).length >= 2);
    await sleep(500);
    const log = readLog();
    if (btns(log).join() !== 'left down,left up') fail(route, 'tap-click', `a tap logged ${JSON.stringify(log)}`);
    if (log.some((e) => e[0] === 'move' || e[0] === 'scroll')) fail(route, 'tap-click', `a tap also moved or scrolled: ${JSON.stringify(log)}`);
  });

  // (c) a two-finger tap is one right click and no left click
  await scenario('two-finger-tap', async ({ page, cdp }) => {
    const c = await padPt(page);
    await touch(cdp, 'touchStart', [{ id: 1, x: c.x - 40, y: c.y }, { id: 2, x: c.x + 40, y: c.y }]); await sleep(50); await touch(cdp, 'touchEnd', []);
    await waitLog((l) => btns(l).length >= 2);
    await sleep(500);
    const log = readLog();
    if (btns(log).join() !== 'right down,right up') fail(route, 'two-finger-tap', `a two-finger tap logged ${JSON.stringify(log)} (wanted one right click and nothing else)`);
  });

  // (d) a two-finger vertical drag scrolls and never moves the pointer
  await scenario('two-finger-scroll', async ({ page, cdp }) => {
    const c = await padPt(page);
    const a = { id: 1, x: c.x - 50 }, b = { id: 2, x: c.x + 50 };
    await touch(cdp, 'touchStart', [{ ...a, y: c.y + 60 }, { ...b, y: c.y + 60 }]);
    for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [{ ...a, y: c.y + 60 - i * 12 }, { ...b, y: c.y + 60 - i * 12 }]); await sleep(50); }
    await touch(cdp, 'touchEnd', []);
    await sleep(500);
    const log = readLog();
    if (!log.some((e) => e[0] === 'scroll')) fail(route, 'two-finger-scroll', `no scroll in ${JSON.stringify(log)}`);
    else if (sum(log, 'scroll', 2) <= 0) fail(route, 'two-finger-scroll', `fingers moving up should scroll the page down (positive), got ${sum(log, 'scroll', 2)}`);
    if (log.some((e) => e[0] === 'move' || e[0] === 'button')) fail(route, 'two-finger-scroll', `a scroll also logged ${JSON.stringify(log.filter((e) => e[0] !== 'scroll'))}`);
  });

  // (f) a finger resting on the pad for 2 s, then a second finger, then a vertical two-finger drag: scrolls, no pointer moves or clicks
  await scenario('resting-thumb', async ({ page, cdp }) => {
    const c = await padPt(page);
    const rest = { id: 1, x: c.x - 90, y: c.y + 70 };
    await touch(cdp, 'touchStart', [rest]);
    await sleep(2000);
    const mover = { id: 2, x: c.x + 40 };
    await touch(cdp, 'touchStart', [rest, { ...mover, y: c.y + 70 }]);
    for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [rest, { ...mover, y: c.y + 70 - i * 14 }]); await sleep(50); }
    await touch(cdp, 'touchEnd', []);
    await sleep(500);
    const log = readLog();
    if (!log.some((e) => e[0] === 'scroll')) fail(route, 'resting-thumb', `no scroll in ${JSON.stringify(log)}`);
    if (log.some((e) => e[0] === 'move' || e[0] === 'button')) fail(route, 'resting-thumb', `a resting thumb plus a scroll also logged ${JSON.stringify(log.filter((e) => e[0] !== 'scroll'))}`);
  });

  // (c-order) tap, then touch again and drag: the wire shows click, move, down left, moves, up left
  await scenario('tap-then-drag', async ({ page, cdp }) => {
    const c = await padPt(page, -60, 0);
    await touch(cdp, 'touchStart', [{ id: 1, ...c }]); await sleep(40); await touch(cdp, 'touchEnd', []);
    await sleep(80);
    await dragTouch(cdp, c, { x: c.x + 120, y: c.y }, 8, 60);
    await touch(cdp, 'touchEnd', []);
    await waitLog((l) => btns(l).length >= 4);
    await sleep(400);
    const log = readLog();
    const names = log.map((e) => (e[0] === 'button' ? `${e[1]} ${e[2] ? 'down' : 'up'}` : e[0]));
    // collapse runs of moves
    const seq = names.filter((n, i) => !(n === 'move' && names[i - 1] === 'move')).join(', ');
    if (seq !== 'left down, left up, move, left down, move, left up') fail(route, 'tap-then-drag', `wire order was "${seq}", wanted "left down, left up, move, left down, move, left up" (click, move, down, moves, up)`);
    if (sum(log, 'move', 1) <= 0) fail(route, 'tap-then-drag', 'the drag moved the pointer nowhere');
  });

  // (d-hold) hold the on-screen Left button and drag a second finger on the pad: down, moves, up
  await scenario('hold-left-drag', async ({ page, cdp }) => {
    const bb = await page.locator('.mb').first().boundingBox();
    const left = { id: 1, x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
    const c = await padPt(page);
    await touch(cdp, 'touchStart', [left]);
    await sleep(100);
    const a = { id: 2, y: c.y };
    await touch(cdp, 'touchStart', [left, { ...a, x: c.x - 60 }]);
    for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', [left, { ...a, x: c.x - 60 + i * 15 }]); await sleep(70); }
    await touch(cdp, 'touchEnd', []);
    await sleep(600);
    const log = readLog();
    const names = log.map((e) => (e[0] === 'button' ? `${e[1]} ${e[2] ? 'down' : 'up'}` : e[0]));
    const seq = names.filter((n, i) => !(n === 'move' && names[i - 1] === 'move')).join(', ');
    if (seq !== 'left down, move, left up') fail(route, 'hold-left-drag', `wire order was "${seq}", wanted "left down, move, left up"`);
    if (sum(log, 'move', 1) <= 0) fail(route, 'hold-left-drag', 'the second finger moved the pointer nowhere');
  });

  // (e) a finger held on Left while the page is left: the log ends with a release and no button stays down
  await scenario('leave-releases', async ({ page, cdp }) => {
    const bb = await page.locator('.mb').first().boundingBox();
    await touch(cdp, 'touchStart', [{ id: 1, x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }]);
    await waitLog((l) => btns(l).includes('left down'));
    await page.evaluate(() => { location.hash = '#/home'; });
    const log = await waitLog((l) => l.at(-1)?.[0] === 'releaseAll', 3000);
    const b = btns(log);
    if (!b.includes('left down')) fail(route, 'leave-releases', `the hold never reached the laptop: ${JSON.stringify(log)}`);
    if (b.at(-1) !== 'left up') fail(route, 'leave-releases', `a button is still down after leaving the page: ${JSON.stringify(log)}`);
    if (log.at(-1)?.[0] !== 'releaseAll') fail(route, 'leave-releases', `the log does not end with a release: ${JSON.stringify(log)}`);
    await touch(cdp, 'touchEnd', []);
  });

  // (f-page) dragging on the pad never scrolls the page or pulls to refresh; a swipe outside the pad still scrolls it
  await scenario('page-vs-pad', async ({ page, cdp }) => {
    await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'height:2000px'; document.querySelector('main').appendChild(d); });
    const touchAction = await page.locator('.pad').evaluate((el) => getComputedStyle(el).touchAction);
    if (touchAction !== 'none') fail(route, 'page-vs-pad', `the pad has touch-action: ${touchAction}, not none`);
    const c = await padPt(page);
    await dragTouch(cdp, { x: c.x, y: c.y - 120 }, { x: c.x, y: c.y + 120 }, 10, 40); // a downward pull, the pull-to-refresh motion
    await touch(cdp, 'touchEnd', []);
    await sleep(300);
    await dragTouch(cdp, { x: c.x, y: c.y + 120 }, { x: c.x, y: c.y - 120 }, 10, 40); // an upward drag, the page-scroll motion
    await touch(cdp, 'touchEnd', []);
    await sleep(500);
    const y = await page.evaluate(() => Math.round(scrollY));
    if (y !== 0) fail(route, 'page-vs-pad', `dragging on the pad scrolled the page to ${y}`);
    if (!readLog().some((e) => e[0] === 'move')) fail(route, 'page-vs-pad', 'the pad drags did not reach the laptop');
    const end = VIEWPORT.height - INSET_BOTTOM; // the Touchpad has its house in the header
    const free = await page.evaluate(() => { for (const s of ['.speed', '.btns', '.hint']) { const r = document.querySelector(s)?.getBoundingClientRect(); if (r) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; } return null; });
    if (!free || free.y > end - 10) { fail(route, 'page-vs-pad', `no spot outside the pad above the bottom bar to swipe on (${JSON.stringify(free)})`); return; }
    await dragTouch(cdp, free, { x: free.x, y: free.y - 220 }, 12, 16);
    await touch(cdp, 'touchEnd', []);
    await sleep(700);
    const after = await page.evaluate(() => Math.round(scrollY));
    if (after <= 0) fail(route, 'page-vs-pad', 'a finger swipe outside the pad did not scroll the page');
  });

  // (g) the keyboard: typed text arrives in order and intact (English, Arabic), and a composed word is sent once
  await scenario('keyboard-text', async ({ page, cdp }) => {
    await page.locator('.kbtoggle').tap();
    await page.locator('.kbin').waitFor({ timeout: 3000 });
    await page.locator('.kbin').focus();
    const texts = () => readLog().filter((e) => e[0] === 'text').map((e) => e[1]);
    await page.keyboard.type('hello 42');
    await waitLog((l) => l.filter((e) => e[0] === 'text').map((e) => e[1]).join('').length >= 8);
    if (texts().join('') !== 'hello 42') fail(route, 'keyboard-text', `typing "hello 42" gave ${JSON.stringify(readLog())}`);
    clearLog();
    const arabic = 'مرحبا بالعالم';
    await page.keyboard.insertText(arabic);
    await waitLog((l) => l.some((e) => e[0] === 'text'));
    await sleep(300);
    if (texts().join('') !== arabic) fail(route, 'keyboard-text', `Arabic text arrived as ${JSON.stringify(texts())}`);
    // an IME composing a word: nothing is sent while composing; the final text goes out exactly once
    for (const [steps, final] of [[['ك', 'كت', 'كتا'], 'كتاب'], [['w', 'wo', 'wor'], 'word']]) {
      clearLog();
      for (const t of steps) { await cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await sleep(60); }
      await sleep(200);
      const during = texts();
      await cdp.send('Input.insertText', { text: final });
      await waitLog((l) => l.some((e) => e[0] === 'text'));
      await sleep(400);
      const all = readLog();
      if (during.length) fail(route, 'keyboard-ime', `text was sent while composing "${final}": ${JSON.stringify(during)}`);
      if (all.length !== 1 || all[0][0] !== 'text' || all[0][1] !== final) fail(route, 'keyboard-ime', `composing "${final}" logged ${JSON.stringify(all)}, wanted exactly one text "${final}"`);
    }
  });

  // the panel opens on a tall screen and the viewport then shrinks (the phone keyboard rose): the pad must still keep 160 px above the strip
  await scenario('keyboard-panel-shrink', async ({ page }) => {
    await page.locator('.kbtoggle').tap();
    await page.locator('.kb').waitFor({ timeout: 3000 });
    await settle(page, 400);
    await page.setViewportSize({ width: VIEWPORT.width, height: 480 });
    await settle(page, 700);
    const m = await page.evaluate(() => {
      const pad = document.querySelector('.pad').getBoundingClientRect(), kb = document.querySelector('.kb').getBoundingClientRect();
      return { padTop: pad.top, padBottom: pad.bottom, kbTop: kb.top, ih: innerHeight };
    });
    const visible = Math.min(m.padBottom, m.kbTop, m.ih) - Math.max(m.padTop, 0);
    if (visible < 159.5) fail(route, 'keyboard-panel-shrink', `after the viewport shrank to ${m.ih} px only ${visible.toFixed(1)} px of the pad are visible above the strip (needs 160)`);
  });

  // panel layout with the keyboard strip open: at the phone's size and at a short ~480 px viewport
  for (const vp of [VIEWPORT, { width: VIEWPORT.width, height: 480 }]) {
    await scenario(`keyboard-panel-${vp.height}`, async ({ page }) => {
      await page.locator('.kbtoggle').tap();
      await page.locator('.kb').waitFor({ timeout: 3000 });
      await settle(page, 500);
      const m = await page.evaluate(() => {
        const pad = document.querySelector('.pad').getBoundingClientRect(), kb = document.querySelector('.kb').getBoundingClientRect();
        const hide = document.querySelector('.kbhide'), h = hide.getBoundingClientRect();
        const hit = document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2);
        return { padTop: pad.top, padBottom: pad.bottom, kbTop: kb.top, ih: innerHeight, hideIn: h.top >= 0 && h.bottom <= innerHeight && h.left >= 0 && h.right <= innerWidth, hideHit: !!hit?.closest('.kbhide') };
      });
      const visible = Math.min(m.padBottom, m.kbTop, m.ih) - Math.max(m.padTop, 0);
      if (visible < 159.5) fail(route, `keyboard-panel-${vp.height}`, `only ${visible.toFixed(1)} px of the pad is visible above the keyboard strip (needs 160)`);
      if (m.padBottom > m.kbTop + 0.5) fail(route, `keyboard-panel-${vp.height}`, `the pad ends at ${m.padBottom.toFixed(1)}, under the strip that starts at ${m.kbTop.toFixed(1)}`);
      if (!m.hideIn) fail(route, `keyboard-panel-${vp.height}`, 'the Hide button is not fully inside the viewport');
      if (!m.hideHit) fail(route, `keyboard-panel-${vp.height}`, 'the Hide button is covered: a touch at its centre would not reach it');
    }, vp);
  }
}

// the visible Home button, and how many there are
const houseOf = (page) => page.evaluate(() => {
  const all = [...document.querySelectorAll('app-home-button button')].filter(window.__visible);
  const b = all[0]?.getBoundingClientRect();
  return b ? { n: all.length, top: b.top, bottom: b.bottom, w: b.width, h: b.height, mid: b.left + b.width / 2 } : null;
});
function checkHouse(route, house, ih, inset, fail) {
  if (route === 'home') { if (house) fail(route, 'house', 'the Home button is on Home'); return; }
  if (!house) { fail(route, 'house', 'no Home button found'); return; }
  if (house.n !== 1) fail(route, 'house', `${house.n} Home buttons`);
  if (house.w < 64 || house.h < 64) fail(route, 'house', `the press area is ${house.w} x ${house.h}`);
  if (route === 'touchpad') { if (house.bottom > 200) fail(route, 'house', `the Touchpad's house ends at ${house.bottom}, outside the header`); return; }
  if (Math.abs(house.mid - VIEWPORT.width / 2) > 1) fail(route, 'house', `the house is centred on ${house.mid}`);
  if (house.bottom > ih - inset - 12) fail(route, 'house', `the house ends at ${house.bottom.toFixed(1)}, less than 12 px above Android's ${inset} px`);
}

// With the phone's keyboard up, the keys strip must hide what is behind it and leave both mouse buttons free.
async function checkPadKeyboard(browser, base, pairing, fail) {
  const route = 'touchpad';
  const { context, page, wire } = await wiredPhone(browser, base, pairing, 'touchpad');
  wire.error = (m) => fail(route, 'kb-e2e', m);
  try {
    await page.locator('.kbtoggle').click();
    await settle(page, 300);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: 440 }); // the room left above a tall keyboard
    await settle(page, 600);
    const s = await page.evaluate(() => ({ fill: getComputedStyle(document.querySelector('.kb')).backgroundColor, btns: document.querySelector('.btns').getBoundingClientRect().bottom, panel: document.querySelector('.kb').getBoundingClientRect().top }));
    if (s.fill === 'rgba(0, 0, 0, 0)' || /rgba\(.*, 0?\.\d+\)$/.test(s.fill)) fail(route, 'kb-solid', `the keys strip is see-through (${s.fill})`);
    if (s.btns > s.panel) fail(route, 'kb-buttons', `the mouse buttons end at ${s.btns.toFixed(0)}, under the keys strip (top ${s.panel.toFixed(0)})`);
  } finally { await context.close(); }
}

async function checkRoute(page, route, fail, shot = route) {
  // 5. header-clear (at the top of the page): the header's content starts below the top inset.
  //    The header box itself starts at 0 by design (transparent, padded by --sat), so its content is what must clear it.
  const header = await page.evaluate(() => {
    const top = document.querySelector('.top');
    if (!top) return null;
    const kids = [...top.children].filter(window.__visible);
    return kids.length ? Math.min(...kids.map((k) => k.getBoundingClientRect().top)) : top.getBoundingClientRect().top;
  });
  if (header === null) fail(route, 'header-clear', 'no .top header found');
  else if (header < INSET_TOP) fail(route, 'header-clear', `header content starts at ${header.toFixed(1)} px, inside the ${INSET_TOP} px top inset`);

  // 1. no-overflow
  const ov = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
  if (ov.sw > ov.iw) fail(route, 'no-overflow', `page is ${ov.sw} px wide in a ${ov.iw} px viewport`);

  // 2. tap-48
  const small = await page.evaluate(() => [...document.querySelectorAll('button, a[href], [role=radio], [role=switch]')]
    .filter((el) => !(el instanceof HTMLInputElement && el.type === 'range') && window.__visible(el))
    .map((el) => ({ r: el.getBoundingClientRect(), label: window.__label(el) }))
    .filter(({ r }) => r.width < 47.5 || r.height < 47.5)
    .map(({ r, label }) => `${label} is ${r.width.toFixed(1)} x ${r.height.toFixed(1)}`));
  for (const s of small) fail(route, 'tap-48', s);

  // 4. house: one Home button on every page but Home, 64 x 64 px at least, 12 px or more above the bottom inset (in the header on Touchpad).
  //    `floor` is where the page's content must end: the top of the house, or the bottom inset where there is none.
  const house = await houseOf(page);
  const ih = await page.evaluate(() => innerHeight);
  checkHouse(route, house, ih, INSET_BOTTOM, fail);
  const floor = house && route !== 'touchpad' ? house.top : ih - INSET_BOTTOM;

  // media-fold: the player's cover, chips, progress and whole transport row show above the house without scrolling
  if (route === 'media') {
    // the fake song has a short title; measure with a long one so a wrapping title can't push the transport under the house
    await page.evaluate(() => {
      const h = document.querySelector('app-player .meta h2');
      if (h && h.textContent.length < 60) h.textContent = 'An unusually long song title that would wrap onto a second line (Extended Live Version)';
    });
    await settle(page, 100);
    const t = await page.evaluate(() => document.querySelector('app-player .transport')?.getBoundingClientRect().bottom ?? null);
    if (t === null) fail(route, 'media-fold', 'no transport row found');
    else if (t > floor - 8) fail(route, 'media-fold', `transport row ends at ${t.toFixed(1)} before scrolling, the house starts at ${floor.toFixed(1)} (needs ${(t - floor + 8).toFixed(1)} px more room)`);
  }

  // card-gap (Controls): consecutive visible cards must not touch; the .glass + .glass rule does not reach across component hosts.
  if (route === 'controls') {
    const gaps = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('main .glass')].filter(window.__visible).map((el) => ({ r: el.getBoundingClientRect(), label: window.__label(el) }));
      const out = [];
      for (let i = 1; i < cards.length; i++) out.push({ gap: cards[i].r.top - cards[i - 1].r.bottom, between: `${cards[i - 1].label} and ${cards[i].label}` });
      return { n: cards.length, out };
    });
    if (gaps.n < 2) fail(route, 'card-gap', `expected several cards on Controls, found ${gaps.n}`);
    for (const g of gaps.out) if (g.gap < 4) fail(route, 'card-gap', `${g.between} are ${g.gap.toFixed(1)} px apart`);
  }

  // Slides: Previous/Next are big (>= 25 % of the viewport height, measured: a CSS cascade bug once made them 48 px) and clear of the house.
  if (route === 'remote') {
    const nav = await page.evaluate(() => [...document.querySelectorAll('.nav')].map((el) => { const r = el.getBoundingClientRect(); return { h: r.height, bottom: r.bottom, label: window.__label(el), ih: innerHeight }; }));
    if (nav.length !== 2) fail(route, 'remote-nav', `expected Previous and Next, found ${nav.length} buttons`);
    for (const n of nav) {
      if (n.h < n.ih * 0.25 - 1) fail(route, 'remote-nav', `${n.label} is ${n.h.toFixed(1)} px tall, needs at least ${(n.ih * 0.25).toFixed(1)} px (25 % of ${n.ih})`);
      if (n.bottom > floor - 8) fail(route, 'remote-nav', `${n.label} ends at ${n.bottom.toFixed(1)}, the house starts at ${floor.toFixed(1)}`);
    }
  }

  // Home: twelve cards in three columns, none sideways past the screen, then Quick actions.
  if (route === 'home') {
    const tiles = await page.evaluate(() => [...document.querySelectorAll('a.tile')].map((el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: r.right, bottom: r.bottom }; }));
    if (tiles.length !== 12) fail(route, 'home-cards', `expected 12 cards, found ${tiles.length}`);
    if (new Set(tiles.map((t) => t.left)).size !== 3) fail(route, 'home-cards', 'the cards are not in three columns');
    if (tiles.some((t) => t.right > 360.5)) fail(route, 'home-cards', 'a card reaches past the right edge');
    const quick = await page.evaluate(() => document.querySelector('.qas')?.getBoundingClientRect().top ?? 0);
    if (quick < Math.max(...tiles.map((t) => t.bottom))) fail(route, 'home-cards', 'Quick actions are not under the cards');
  }

  const suffix = VIEWPORT.height === 780 ? '' : `-${VIEWPORT.height}`;
  await page.screenshot({ path: join(SHOTS, `${shot}${suffix}.png`) });

  // 3. above-house: scroll to the bottom; the lowest visible thing in <main> ends at least 8 px above the house (or the bottom inset).
  //    Fixed-position layers (toast, ambient art) are skipped, and boxes inside a clipping ancestor
  //    (a scrolling list, an overflow:hidden card) count only up to that ancestor's edge.
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  await settle(page, 300);
  const low = await page.evaluate(() => {
    const main = document.querySelector('main');
    let best = null;
    for (const el of main.querySelectorAll('*')) {
      if (!window.__visible(el)) continue;
      let bottom = el.getBoundingClientRect().bottom, fixed = false;
      for (let a = el; a && a !== main; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.position === 'fixed') { fixed = true; break; }
        if (a !== el && cs.overflowY !== 'visible') bottom = Math.min(bottom, a.getBoundingClientRect().bottom);
      }
      if (fixed) continue;
      if (!best || bottom > best.bottom) best = { bottom, label: window.__label(el) };
    }
    return best;
  });
  if (low && low.bottom > floor - 8) {
    fail(route, 'above-house', `${low.label} ends at ${low.bottom.toFixed(1)}, the room for it at ${floor.toFixed(1)} (needs ${(low.bottom - floor + 8).toFixed(1)} px more room)`);
  }
  await page.mouse.move(0, 0); // no leftover hover from the YouTube search click in the screenshot
  await page.screenshot({ path: join(SHOTS, `${shot}${suffix}-bottom.png`) });

  // 6. list-contained: a list scrolled to its end must not hand the wheel on to the page.
  // a list's edge fades its own content away; a painted strip shows as a dark line over the background
  const painted = await page.evaluate(() => [...document.querySelectorAll('main .scroll-area.fade-bottom, main .scroll-area.fade-top')]
    .filter((el) => ['::before', '::after'].some((p) => getComputedStyle(el, p).backgroundImage !== 'none')).map((el) => el.className));
  if (painted.length) fail(route, 'fade-strip', `a painted strip on ${painted.join(', ')}`);
  const lists = await page.evaluate(() => [...document.querySelectorAll('main .scroll-area')]
    .map((el, i) => { el.dataset.lc = String(i); return el; })
    .filter((el) => window.__visible(el) && el.scrollHeight > el.clientHeight + 1).map((el) => el.dataset.lc));
  for (const id of lists) {
    const sel = `[data-lc="${id}"]`;
    await page.evaluate((s) => { const el = document.querySelector(s); el.scrollIntoView({ block: 'center' }); el.scrollTop = el.scrollHeight; }, sel);
    await settle(page, 200);
    const box = await page.locator(sel).boundingBox();
    const before = await page.evaluate(() => scrollY);
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
    await page.mouse.wheel(0, 400);
    await sleep(500);
    const after = await page.evaluate(() => scrollY);
    if (after !== before) fail(route, 'list-contained', `wheel at the end of list #${id} moved the page from ${before} to ${after}`);
  }
  return lists.length;
}

// ---------- 10. Files and Screen end to end against the fake agent ----------
const sha = (b) => createHash('sha256').update(b).digest('hex');
const tree = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? [`${join(rel, e.name)}/`, ...tree(dir, join(rel, e.name))] : [join(rel, e.name)])).sort();
const partFiles = () => readdirSync(FILES_DIR).filter((n) => n.endsWith('.part'));
async function until(pred, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pred()) return true;
    if (Date.now() > end) return false;
    await sleep(50);
  }
}

// A phone whose WebSocket passes through the test, so it can see every frame and slow chosen ones down (the product is untouched).
async function wiredPhone(browser, base, pairing, route) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce', acceptDownloads: true });
  const wire = { sent: [], chunkDelay: 0, peekDelay: 0, peeks: new Set(), maxPeeks: 0, apps: null, lists: new Set() }; // apps: a program list to answer with instead
  await context.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, (ws) => {
    const server = ws.connectToServer();
    const later = (ms, fn) => (ms > 0 ? setTimeout(fn, ms) : fn());
    ws.onMessage((m) => {
      const j = JSON.parse(String(m));
      if (j.type === 'cmd') wire.sent.push(j);
      if (j.cmd === 'apps.list') wire.lists.add(j.id);
      if (j.cmd === 'screen.peek') { wire.peeks.add(j.id); wire.maxPeeks = Math.max(wire.maxPeeks, wire.peeks.size); }
      later(j.cmd === 'file.chunk' ? wire.chunkDelay : 0, () => server.send(m));
    });
    server.onMessage((m) => {
      const j = JSON.parse(String(m));
      const peek = j.type === 'result' && wire.peeks.has(j.id);
      later(peek ? wire.peekDelay : 0, () => { if (peek) wire.peeks.delete(j.id); ws.send(j.type === 'result' && wire.apps && wire.lists.has(j.id) ? JSON.stringify({ ...j, ok: true, data: wire.apps }) : m); });
    });
  });
  await initPhone(context, pairing);
  const page = await context.newPage();
  page.on('pageerror', (e) => wire.error?.(`page error: ${e.message}`));
  await page.goto(`${base}#/${route}`);
  await page.locator('.pill.online').waitFor({ timeout: 15000 });
  await settle(page, 800);
  return { context, page, wire };
}

async function checkFiles(browser, base, pairing, fail) {
  const route = 'files';
  const { context, page, wire } = await wiredPhone(browser, base, pairing, route);
  wire.error = (m) => fail(route, 'files-e2e', m);
  try {
    const choose = async (files) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.locator('.pick input').click()]);
      await chooser.setFiles(files.map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer })));
    };
    const row = (name) => page.locator('.row').filter({ has: page.locator('.nm', { hasText: name }) });
    const status = (name) => row(name).last().locator('.st').innerText();
    const expectStatus = async (check, name, text, ms) => {
      if (!(await until(async () => (await row(name).count()) > 0 && (await status(name)) === text, ms))) {
        fail(route, check, `the row for "${name}" says "${(await row(name).count()) ? await status(name) : '(no row)'}", expected "${text}"`);
      }
    };
    const expectFile = (check, name, bytes) => {
      const p = join(FILES_DIR, name);
      if (!existsSync(p)) fail(route, check, `${name} is not in the Dashy folder (${readdirSync(FILES_DIR).join(', ')})`);
      else if (sha(readFileSync(p)) !== sha(bytes)) fail(route, check, `${name} differs from the file that was chosen`);
    };
    const noParts = (check) => { const p = partFiles(); if (p.length) fail(route, check, `.part files left: ${p.join(', ')}`); };

    // (a) a chosen file lands byte-identical
    const first = randomBytes(700 * 1024 + 123);
    await choose([['photo.bin', first]]);
    await expectStatus('send', 'photo.bin', 'Saved as photo.bin');
    expectFile('send', 'photo.bin', first);
    noParts('send');

    // (b) the same name again gets " (2)", and the first copy is untouched
    const second = randomBytes(300 * 1024 + 7);
    await choose([['photo.bin', second]]);
    await expectStatus('send-twice', 'photo.bin', 'Saved as photo (2).bin');
    expectFile('send-twice', 'photo (2).bin', second);
    expectFile('send-twice', 'photo.bin', first);
    noParts('send-twice');

    // (d) hostile names stay inside the folder: compare the whole temp tree before and after
    for (const [hostile, saved] of [['..\\..\\evil.txt', 'evil.txt'], ['../../worse.txt', 'worse.txt']]) {
      const before = tree(FILES_ROOT), body = randomBytes(2048);
      await choose([[hostile, body]]);
      await expectStatus('hostile-name', saved, `Saved as ${saved}`);
      const asked = wire.sent.filter((m) => m.cmd === 'file.begin').at(-1)?.args.name;
      if (asked !== hostile) fail(route, 'hostile-name', `the phone sent the name ${JSON.stringify(asked)}, not ${JSON.stringify(hostile)}, so this check proves nothing`);
      const added = tree(FILES_ROOT).filter((p) => !before.includes(p));
      if (added.join('|') !== join('a', 'b', 'Dashy', saved)) fail(route, 'hostile-name', `sending ${JSON.stringify(hostile)} created ${JSON.stringify(added)}`);
      for (const outside of [join(tmpdir(), saved), join(FILES_ROOT, saved), join(FILES_ROOT, 'a', saved)]) if (existsSync(outside)) fail(route, 'hostile-name', `${outside} exists`);
      expectFile('hostile-name', saved, body);
    }

    // an empty file is refused on its row
    await choose([['empty.txt', Buffer.alloc(0)]]);
    await expectStatus('empty-file', 'empty.txt', 'That file is empty.');

    // (e) cancel in the middle: slow each chunk down so there is a middle to cancel in
    const big = randomBytes(20 * 1024 * 1024);
    wire.chunkDelay = 250;
    await choose([['big-video.bin', big]]);
    const midway = await until(() => partFiles().some((n) => statSync(join(FILES_DIR, n)).size >= 512 * 1024), 15000);
    if (!midway) fail(route, 'cancel', 'the big file never got part of the way');
    else {
      const got = statSync(join(FILES_DIR, partFiles()[0])).size;
      if (got >= big.length) fail(route, 'cancel', 'the big file had already arrived before Cancel');
      await page.getByRole('button', { name: 'Cancel sending big-video.bin' }).click();
      await expectStatus('cancel', 'big-video.bin', 'Cancelled');
      await until(() => partFiles().length === 0, 3000);
      await sleep(600); // a late chunk must not bring it back
      noParts('cancel');
      if (existsSync(join(FILES_DIR, 'big-video.bin'))) fail(route, 'cancel', 'a cancelled file was saved');
      if (!wire.sent.some((m) => m.cmd === 'file.cancel')) fail(route, 'cancel', 'the phone never sent file.cancel');
    }
    wire.chunkDelay = 0;

    // (c) laptop -> phone: files dropped into "To phone" appear; get, then a second tap on Save hands over identical bytes
    const fromLaptop = randomBytes(600 * 1024 + 11);
    const longName = 'Quarterly_report_with_a_really_long_name_that_never_breaks_on_its_own_2026_final_FINAL_v3.pdf';
    writeFileSync(join(OUT_DIR, 'from-laptop.bin'), fromLaptop);
    writeFileSync(join(OUT_DIR, longName), fromLaptop);
    writeFileSync(join(OUT_DIR, 'notes.txt'), 'hello from the laptop\n');
    const getRow = (name) => page.locator('section[aria-labelledby="get-h"] .row').filter({ has: page.locator('.nm', { hasText: name }) });
    await getRow('from-laptop.bin').waitFor({ timeout: 9000 }).catch(() => fail(route, 'list', 'a file dropped into To phone never appeared'));
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await getRow('from-laptop.bin').getByRole('button', { name: 'Save from-laptop.bin' }).click();
    await getRow('from-laptop.bin').getByText('Ready to save').waitFor({ timeout: 8000 }).catch(() => fail(route, 'save', 'the download never became ready'));
    await sleep(500);
    if (downloads) fail(route, 'save', 'the file was handed over before the second tap on Save');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), getRow('from-laptop.bin').getByRole('button', { name: 'Save from-laptop.bin' }).click()]);
    if (download.suggestedFilename() !== 'from-laptop.bin') fail(route, 'save', `saved as ${download.suggestedFilename()}`);
    if (sha(readFileSync(await download.path())) !== sha(fromLaptop)) fail(route, 'save', 'the saved bytes differ from the laptop file');
    await getRow('from-laptop.bin').getByText('Saved', { exact: true }).waitFor({ timeout: 3000 }).catch(() => fail(route, 'save', 'the row never said Saved'));
    await sleep(5500); // one more list poll
    const left = await getRow('from-laptop.bin').getByRole('button').count();
    if (left) fail(route, 'save', `a saved row still has ${left} button(s)`);

    // the same through the share sheet, when the phone offers one
    await page.evaluate(() => {
      navigator.canShare = () => true;
      navigator.share = async ({ files }) => { window.__shared = { name: files[0].name, bytes: [...new Uint8Array(await files[0].arrayBuffer())] }; };
    });
    await getRow(longName).getByRole('button', { name: `Save ${longName}` }).click();
    await getRow(longName).getByText('Ready to save').waitFor({ timeout: 8000 }).catch(() => fail(route, 'share', 'the download never became ready'));
    if (await page.evaluate(() => !!window.__shared)) fail(route, 'share', 'shared before the second tap');
    // screenshot and layout checks with rows in several states, one of them still sending
    wire.chunkDelay = 2000;
    await choose([['holiday_photos_from_the_long_weekend_in_the_mountains_all_of_them_zipped_together.zip', randomBytes(3 * 1024 * 1024)]]);
    await sleep(2500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await checkRoute(page, route, fail, 'files-rows');
    // thumbing up over the middle of the screen (where the rows are) must bring the last row clear of the house
    await page.evaluate(() => { window.scrollTo(0, 0); for (const el of document.querySelectorAll('main .scroll-area')) el.scrollTop = 0; });
    const cdp = await context.newCDPSession(page);
    for (let i = 0; i < 8; i++) {
      await dragTouch(cdp, { x: 180, y: 520 }, { x: 180, y: 200 }, 8, 16);
      await touch(cdp, 'touchEnd', []);
      await sleep(350);
    }
    const last = await page.evaluate(() => ({ bottom: [...document.querySelectorAll('app-files-page section .row')].at(-1).getBoundingClientRect().bottom, house: document.querySelector('app-home-button button').getBoundingClientRect().top }));
    if (last.bottom > last.house - 8) fail(route, 'swipe-to-end', `after swiping up over the list the last row ends at ${last.bottom.toFixed(1)}, under the house (top ${last.house.toFixed(1)})`);
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await page.screenshot({ path: join(SHOTS, 'files-rows-full.png'), fullPage: true });
    await page.locator('section[aria-labelledby="get-h"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, 'files-rows-laptop.png') });
    await getRow(longName).getByRole('button', { name: `Save ${longName}` }).click();
    await page.waitForFunction(() => !!window.__shared, undefined, { timeout: 5000 }).catch(() => fail(route, 'share', 'the share sheet never got the file'));
    const shared = await page.evaluate(() => window.__shared ?? null);
    if (shared && (shared.name !== longName || sha(Buffer.from(shared.bytes)) !== sha(fromLaptop))) fail(route, 'share', `shared ${shared.name} with different bytes`);
    await page.getByRole('button', { name: /^Cancel sending holiday/ }).click();
    wire.chunkDelay = 0;
    await until(() => partFiles().length === 0, 4000);
    noParts('end');
  } catch (e) {
    fail(route, 'files-e2e', `error: ${e.message}`);
  } finally { await context.close(); }
}

// Apps with a real finger: adding to Quick actions never opens anything, a normal visit does, and the search field can be read and stays put.
async function checkApps(browser, base, pairing, fail) {
  const route = 'apps';
  const { context, page, wire } = await wiredPhone(browser, base, pairing, 'home');
  wire.error = (m) => fail(route, 'apps-e2e', m);
  try {
    const cdp = await context.newCDPSession(page);
    const opened = () => wire.sent.filter((m) => m.cmd === 'apps.open').map((m) => m.args.appId);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('quick-actions-v1') ?? '[]').map((a) => a.name));
    const fingerTap = async (loc) => { const b = await loc.boundingBox(); await touch(cdp, 'touchStart', [{ id: 1, x: b.x + b.width / 2, y: b.y + b.height / 2 }]); await sleep(50); await touch(cdp, 'touchEnd', []); await sleep(400); };
    const row = (name) => page.locator('.app').filter({ hasText: name });
    const field = page.getByRole('searchbox', { name: 'Search your apps' });

    await page.locator('.addtile').scrollIntoViewIfNeeded();
    await fingerTap(page.locator('.addtile')); // the owner's way in: + on Home
    await page.getByRole('heading', { name: 'Add to Quick actions' }).waitFor({ timeout: 5000 });
    await settle(page, 400);
    if ((await saved()).length || opened().length) fail(route, 'add-arrive', `arriving from Home already saved ${JSON.stringify(await saved())} and opened ${JSON.stringify(opened())}`);
    await checkRoute(page, route, fail, 'apps-add');
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page, 300);
    await fingerTap(row('Calculator'));
    if ((await saved()).join() !== 'Calculator') fail(route, 'add-tap', `one tap on Calculator saved ${JSON.stringify(await saved())}`);
    await field.fill('exel');
    await field.press('Enter');
    await row('Discord').waitFor({ state: 'detached', timeout: 3000 }).catch(() => fail(route, 'search', '"exel" still lists Discord'));
    if ((await saved()).join() !== 'Calculator,Excel') fail(route, 'add-enter', `Enter on "exel" left ${JSON.stringify(await saved())}`);
    await page.getByRole('button', { name: 'Clear search' }).tap();
    if (!(await field.evaluate((el) => el === document.activeElement && el.value === ''))) fail(route, 'clear', 'Clear did not empty the field and keep it active');
    await row('Discord').focus();
    await page.keyboard.press('Enter');
    await sleep(300);
    if (!(await saved()).includes('Discord')) fail(route, 'add-key', 'Enter on a row did not add it');
    if (opened().length) fail(route, 'add-opens', `adding opened ${JSON.stringify(opened())} on the laptop`);
    await fingerTap(page.getByRole('button', { name: 'Done', exact: true }));
    await page.locator('app-home-page').waitFor({ timeout: 5000 }).catch(() => fail(route, 'done', 'Done did not go Home'));

    await page.evaluate(() => { location.hash = '#/apps'; });
    await row('Notepad').waitFor({ timeout: 5000 });
    await settle(page, 700); // the page ignores a finger for 400 ms after it opens
    const look = await field.evaluate((el) => { const c = getComputedStyle(el); return { w: el.getBoundingClientRect().width, color: c.webkitTextFillColor, bg: c.backgroundColor, size: c.fontSize }; });
    if (look.w < 300) fail(route, 'field-width', `the search field is only ${look.w.toFixed(1)} px wide`);
    if (look.color !== 'rgb(22, 32, 43)' || look.bg !== 'rgb(255, 255, 255)' || look.size !== '18px') fail(route, 'field-look', JSON.stringify(look));
    await fingerTap(row('Chrome'));
    if (opened().join() !== 'fake.chrome') fail(route, 'open-tap', `one tap on Chrome opened ${JSON.stringify(opened())}`);
    // a finger scrolls the page (no list inside a list); the field stays at the top and on top
    await dragTouch(cdp, { x: 150, y: 560 }, { x: 150, y: 160 }, 10, 16);
    await touch(cdp, 'touchEnd', []);
    await sleep(900);
    const at = await field.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, y: scrollY, hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el }; });
    if (at.y < 100) fail(route, 'touch-scroll', `a finger swipe over the list moved the page only ${at.y} px`);
    if (at.top < INSET_TOP || at.top > INSET_TOP + 24 || !at.hit) fail(route, 'sticky-field', `after scrolling ${at.y} px the field is at ${at.top.toFixed(1)} px${at.hit ? '' : ' and covered'}`);
    if (opened().length !== 1) fail(route, 'scroll-opens', `a swipe opened ${JSON.stringify(opened().slice(1))}`);
    await page.screenshot({ path: join(SHOTS, 'apps-scrolled.png') });

    // a quick double tap on Home's +: the second tap must not add whatever row lands under the finger
    await page.evaluate(() => { localStorage.setItem('quick-actions-v1', '[]'); location.hash = '#/home'; });
    await page.reload();
    await page.locator('.pill.online').waitFor({ timeout: 15000 });
    await settle(page, 600);
    const plus = await page.locator('.addtile').boundingBox();
    const at2 = [{ id: 1, x: plus.x + 40, y: plus.y + plus.height / 2 }];
    await touch(cdp, 'touchStart', at2); await touch(cdp, 'touchEnd', []);
    await row('Calculator').waitFor({ timeout: 5000 });
    await touch(cdp, 'touchStart', at2); await touch(cdp, 'touchEnd', []);
    await sleep(500);
    if ((await saved()).length) fail(route, 'double-tap', `the second tap of a double tap added ${JSON.stringify(await saved())}`);

    // 400 programs, scrolled far down: what is typed must show its first result right under the field, and Done stays in reach
    wire.apps = Array.from({ length: 400 }, (_, i) => ({ id: `many.${i}`, name: `${i % 33 === 5 ? 'Zed tool' : i % 2 ? 'Alpha app' : 'Beta app'} ${String(i).padStart(3, '0')}` }));
    await page.getByRole('button', { name: 'Refresh' }).tap();
    await row('Beta app 398').waitFor({ timeout: 5000 });
    const firstRow = () => page.evaluate(() => {
      const r = document.querySelector('.app').getBoundingClientRect(), f = document.querySelector('input[type=search]').getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 80, r.top + r.height / 2)?.closest('.app');
      return { y: Math.round(scrollY), gap: r.top - f.bottom, seen: hit === document.querySelector('.app'), name: document.querySelector('.app').textContent.trim() };
    });
    const deep = async () => { await page.evaluate(() => window.scrollTo(0, 9000)); await settle(page, 300); };
    for (const [what, act] of [
      ['typing "alpha"', async () => { await deep(); await field.pressSequentially('alpha', { delay: 40 }); }],
      ['clearing', async () => { await deep(); await page.getByRole('button', { name: 'Clear search' }).tap(); }],
      ['typing "zed"', async () => { await deep(); await field.pressSequentially('zed', { delay: 40 }); }],
    ]) {
      await act();
      await settle(page, 400);
      const r = await firstRow();
      if (!r.seen || r.gap < 0 || r.gap > 60) fail(route, 'results-in-view', `after ${what} from far down, the first result (${r.name}) is ${r.gap.toFixed(1)} px below the field${r.seen ? '' : ' and out of sight'} (page at ${r.y})`);
      if (what.includes('alpha')) await page.screenshot({ path: join(SHOTS, 'apps-search-from-deep.png') });
    }
    await page.getByRole('button', { name: 'Clear search' }).tap();
    await row('Beta app 398').waitFor({ timeout: 5000 }); // the long list is back, so the page can scroll far
    await deep();
    await page.screenshot({ path: join(SHOTS, 'apps-add-deep.png') });
    const doneAt = await page.evaluate(() => { const b = document.querySelector('.done'), r = b.getBoundingClientRect(); return { y: scrollY, top: r.top, hit: b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; });
    if (doneAt.y < 8000) fail(route, 'done-reach', `the page only scrolled to ${doneAt.y}, so this check proves nothing`);
    if (doneAt.top < INSET_TOP || !doneAt.hit) fail(route, 'done-reach', `scrolled down, Done is at ${doneAt.top.toFixed(1)} px and ${doneAt.hit ? 'can' : 'cannot'} be tapped`);
  } catch (e) {
    fail(route, 'apps-e2e', `error: ${e.message}`);
  } finally { await context.close(); }
}

async function checkScreen(browser, base, pairing, fail) {
  const route = 'screen';
  const { context, page, wire } = await wiredPhone(browser, base, pairing, route);
  wire.error = (m) => fail(route, 'screen-e2e', m);
  try {
    const cdp = await context.newCDPSession(page);
    const peeks = () => wire.sent.filter((m) => m.cmd === 'screen.peek');
    const img = page.locator('img[alt="Your laptop\'s screen"]');
    const view = () => img.evaluate((el) => { const m = new DOMMatrix(el.style.transform); return { scale: m.a, x: m.e, y: m.f }; });

    await page.getByRole('button', { name: 'Peek', exact: true }).click();
    await img.waitFor({ timeout: 8000 });
    const shot = await img.evaluate(async (el) => { await el.decode(); return { src: el.src.slice(0, 23), natural: el.naturalWidth, w: el.clientWidth, h: el.clientHeight }; });
    if (shot.src !== 'data:image/jpeg;base64,' || !shot.natural) fail(route, 'peek', `the picture is not a readable JPEG (${JSON.stringify(shot)})`);
    if (Math.abs(shot.w / shot.h - 16 / 9) > 0.02) fail(route, 'peek', `the fake 16:9 screen is drawn ${shot.w} x ${shot.h}`);
    await page.getByText(/^Taken at .+\. Pinch or double-tap to zoom\.$/).waitFor({ timeout: 3000 }).catch(() => fail(route, 'peek', 'no caption under the picture'));
    await page.evaluate(() => window.scrollTo(0, 0)); // the Peek tap may have scrolled; the header check is for the top of the page
    await settle(page, 300);
    await checkRoute(page, route, fail, 'screen-picture');
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page, 300);
    await page.screenshot({ path: join(SHOTS, 'screen-picture.png') });
    // at rest (not scrolled), with the 16:9 picture: Refresh, Save and the Live switch are reachable above the house
    const rest = await page.evaluate(() => {
      const house = document.querySelector('app-home-button button').getBoundingClientRect().top;
      const btn = (t) => [...document.querySelectorAll('app-screen-page button')].find((b) => b.textContent.trim().startsWith(t));
      const area = document.querySelector('.area').getBoundingClientRect(), pic = document.querySelector('.area img').getBoundingClientRect();
      return { house, band: Math.max(area.height - pic.height, area.width - pic.width), items: ['Refresh', 'Save', 'Live'].map((t) => ({ t, bottom: btn(t).getBoundingClientRect().bottom })) };
    });
    for (const i of rest.items) if (i.bottom > rest.house - 8) fail(route, 'at-rest', `${i.t} ends at ${i.bottom.toFixed(1)}, the house starts at ${rest.house.toFixed(1)}`);
    if (rest.band > 1) fail(route, 'at-rest', `the picture area is ${rest.band.toFixed(1)} px bigger than the picture`);

    const box = await page.locator('.area').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const two = (d) => [{ id: 1, x: cx - d, y: cy }, { id: 2, x: cx + d, y: cy }];
    const fit = await view();
    await touch(cdp, 'touchStart', two(30));
    for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', two(30 + i * 12)); await sleep(30); }
    await touch(cdp, 'touchEnd', []);
    await sleep(300);
    const zoomed = await view();
    if (!(zoomed.scale > fit.scale * 2)) fail(route, 'pinch', `pinching out changed the scale from ${fit.scale} to ${zoomed.scale}`);
    await dragTouch(cdp, { x: cx, y: cy }, { x: cx + 60, y: cy + 10 }, 6, 40);
    await touch(cdp, 'touchEnd', []);
    await sleep(300);
    const panned = await view();
    if (!(panned.x > zoomed.x + 30)) fail(route, 'pan', `a one-finger drag of 60 px moved the picture from x ${zoomed.x} to ${panned.x}`);
    if (Math.abs(panned.scale - zoomed.scale) > 0.001) fail(route, 'pan', `a one-finger drag changed the scale from ${zoomed.scale} to ${panned.scale}`);
    if ((await page.evaluate(() => scrollY)) !== 0) fail(route, 'pan', 'dragging on the picture scrolled the page');
    await page.screenshot({ path: join(SHOTS, 'screen-zoomed.png') });

    // Live: answers are held back longer than the 2 s pause, so an overlapping request would show up
    wire.peekDelay = 3000; wire.maxPeeks = 0;
    const before = peeks().length;
    const live = page.getByRole('switch', { name: /^Live/ });
    await live.click();
    await sleep(11500);
    const during = peeks().length - before;
    if (during < 2 || during > 3) fail(route, 'live', `${during} pictures were asked for in 11.5 s with 3 s answers and a 2 s pause (expected 2 or 3)`);
    if (wire.maxPeeks !== 1) fail(route, 'live', `${wire.maxPeeks} screen.peek requests were in flight at once`);
    const kept = await view();
    if (Math.abs(kept.scale - panned.scale) > 0.001 || Math.abs(kept.x - panned.x) > 0.5) fail(route, 'live', `a Live refresh of the same size changed the zoom from ${JSON.stringify(panned)} to ${JSON.stringify(kept)}`);
    await page.evaluate(() => { location.hash = '#/home'; });
    await settle(page, 500);
    const atLeave = peeks().length;
    await sleep(6500);
    if (peeks().length !== atLeave) fail(route, 'live', `${peeks().length - atLeave} more pictures were asked for after leaving the page`);
    wire.peekDelay = 0;

    // two screens: the picker asks for the other one and the picture goes back to fit
    await page.evaluate(() => { location.hash = '#/screen'; });
    await page.getByRole('button', { name: 'Peek', exact: true }).click();
    await img.waitFor({ timeout: 8000 });
    await touch(cdp, 'touchStart', two(30));
    for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', two(30 + i * 12)); await sleep(30); }
    await touch(cdp, 'touchEnd', []);
    await page.getByRole('radio', { name: 'Screen 2' }).click();
    if (!(await until(() => peeks().at(-1)?.args.screenId === 1, 5000))) fail(route, 'monitors', `choosing Screen 2 sent ${JSON.stringify(peeks().at(-1)?.args)}`);
    await until(async () => (await view()).scale === 1, 5000);
    if ((await view()).scale !== 1) fail(route, 'monitors', 'the other screen kept the old zoom');
  } catch (e) {
    fail(route, 'screen-e2e', `error: ${e.message}`);
  } finally { await context.close(); }
}

// ---------- 11. the Home button on different phones ----------
async function checkHomeButton(browser, base, pairing, fail) {
  const phone = async (viewport, bottom, route, reducedMotion = 'reduce') => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion });
    await initPhone(context, pairing);
    await context.addInitScript((b) => addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--safe-area-inset-bottom', `${b}px`)), bottom);
    const page = await context.newPage();
    page.on('pageerror', (e) => fail(route, 'house', `page error: ${e.message}`));
    await page.goto(`${base}#/${route}`);
    await page.locator('.pill.online').waitFor({ timeout: 15000 });
    await settle(page, 700);
    return { context, page };
  };
  const pages = ROUTES.filter((r) => !isPair(r));

  // gesture bar and three buttons: clear of Android's area, and never over the end of a page
  for (const inset of [24, 48]) {
    for (const route of pages) {
      const { context, page } = await phone(VIEWPORT, inset, route);
      const house = await houseOf(page);
      checkHouse(route, house, VIEWPORT.height, inset, fail);
      // the laptop's first numbers can come a second later and make the page longer: wait until it has stopped growing
      for (let tall = -1, same = 0; same < 6;) {
        const now = await page.evaluate(() => document.scrollingElement.scrollHeight);
        same = now === tall ? same + 1 : 0;
        tall = now;
        await sleep(250);
      }
      await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
      await settle(page, 200);
      const last = await page.evaluate(() => Math.max(...[...document.querySelectorAll('main > *:not(.toast)')].filter(window.__visible).map((el) => el.getBoundingClientRect().bottom)));
      const floor = house && route !== 'touchpad' ? house.top : VIEWPORT.height - inset;
      if (last > floor - 8) fail(route, 'house', `with a ${inset} px inset the page ends at ${last.toFixed(1)}, the room for it at ${floor.toFixed(1)}`);
      await context.close();
    }
  }

  // a narrow phone, a turned one, and text at 200 %: nothing sideways, the house and Home's cards still whole
  for (const [name, viewport, text] of [['320 px', { width: 320, height: 568 }, 1], ['turned', { width: 780, height: 360 }, 1], ['200 % text', { width: 320, height: 640 }, 2]]) {
    for (const route of ['home', 'tasks', 'touchpad']) {
      const { context, page } = await phone(viewport, 24, route);
      if (text !== 1) await page.evaluate((k) => { // what Android's font size does to a web page: every text grows, boxes don't
        for (const [el, px] of [...document.querySelectorAll('body, body *')].map((el) => [el, parseFloat(getComputedStyle(el).fontSize)])) el.style.fontSize = `${px * k}px`;
      }, text);
      await settle(page, 300);
      const m = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth,
        cut: [...document.querySelectorAll('app-home-page .tile')].filter((t) => t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1).map((t) => t.textContent.trim()) }));
      if (m.sw > m.iw) fail(route, 'house', `${name}: the page is ${m.sw} px wide in ${m.iw}`);
      if (m.cut.length) fail(route, 'home-cards', `${name}: cut off: ${m.cut.join(', ')}`);
      const house = await houseOf(page);
      if (route !== 'home' && !(house?.w >= 64 && house.h >= 64)) fail(route, 'house', `${name}: the press area is ${JSON.stringify(house)}`);
      await page.screenshot({ path: join(SHOTS, `house-${route}-${shotName(name)}.png`) });
      await context.close();
    }
  }

  // the keyboard: the house goes while it is up, and comes back
  {
    const { context, page } = await phone(VIEWPORT, 24, 'tasks');
    await page.locator('input[type=search]').tap();
    await page.setViewportSize({ width: VIEWPORT.width, height: 440 });
    await settle(page, 300);
    if (await houseOf(page)) fail('tasks', 'house', 'the house is over the keyboard');
    await page.setViewportSize(VIEWPORT);
    await settle(page, 300);
    if (!(await houseOf(page))) fail('tasks', 'house', 'the house did not come back after the keyboard');
    await context.close();
  }

  // with movement: a scrolled page, a short pull that comes back, then the way Home
  {
    const { context, page } = await phone(VIEWPORT, 24, 'stats', 'no-preference');
    await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'height:2000px'; document.querySelector('main').appendChild(d); });
    const cdp = await context.newCDPSession(page);
    await dragTouch(cdp, { x: 180, y: 520 }, { x: 180, y: 220 }, 10, 16);
    await touch(cdp, 'touchEnd', []);
    await sleep(700);
    const at = await page.evaluate(() => Math.round(scrollY));
    if (at < 100 || !(await page.locator('app-home-button.small').count())) fail('stats', 'house', 'the house did not shrink on the way down');
    const h = await houseOf(page), from = { x: h.mid, y: (h.top + h.bottom) / 2 };
    const left = () => page.evaluate(() => ({ canvas: document.querySelectorAll('.cubes').length, behind: document.querySelectorAll('.behind').length, homes: document.querySelectorAll('app-home-page').length, y: Math.round(scrollY), hash: location.hash }));
    await dragTouch(cdp, from, { x: from.x, y: from.y - 60 }, 8, 16);
    await sleep(300);
    const pulled = await left();
    if (pulled.canvas !== 1 || pulled.behind !== 1 || pulled.homes !== 1) fail('stats', 'house', `while pulling: ${JSON.stringify(pulled)}`);
    await touch(cdp, 'touchEnd', []);
    await sleep(700);
    const back = await left();
    if (back.canvas || back.behind || back.homes || back.y !== at || back.hash !== '#/stats') fail('stats', 'house', `after a short pull: ${JSON.stringify(back)}, scrolled to ${at} before`);
    await dragTouch(cdp, from, from, 1, 16);
    await touch(cdp, 'touchEnd', []);
    await sleep(1200);
    const home = await left();
    if (home.canvas || home.behind || home.homes !== 1 || home.y !== 0 || home.hash !== '#/home') fail('stats', 'house', `after a press: ${JSON.stringify(home)}`);
    await context.close();
  }
}

async function checkPair(page, route, fail) {
  // no shell around the screen: no header, notice or house (the toast may stay)
  const shell = await page.evaluate(() => ['header.top', 'app-home-button', '.notice'].filter((s) => document.querySelector(s)));
  for (const s of shell) fail(route, 'no-shell', `${s} is still on the pair screen`);
  const ov = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
  if (ov.sw > ov.iw) fail(route, 'no-overflow', `page is ${ov.sw} px wide in a ${ov.iw} px viewport`);
  const small = await page.evaluate(() => [...document.querySelectorAll('button, a[href], [role=radio], [role=switch]')]
    .filter((el) => window.__visible(el))
    .map((el) => ({ r: el.getBoundingClientRect(), label: window.__label(el) }))
    .filter(({ r }) => r.width < 47.5 || r.height < 47.5)
    .map(({ r, label }) => `${label} is ${r.width.toFixed(1)} x ${r.height.toFixed(1)}`));
  for (const s of small) fail(route, 'tap-48', s);
  // the back arrow clears the top inset and overlaps no other visible control or text block
  const arrow = await page.evaluate(() => {
    const a = document.querySelector('app-pair-page .back');
    if (!a || !window.__visible(a)) return null;
    const r = a.getBoundingClientRect();
    const hit = [...document.querySelectorAll('app-pair-page :is(h1, .lead, .tile, .card, button, textarea)')]
      .filter((el) => window.__visible(el))
      .filter((el) => { const b = el.getBoundingClientRect(); return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top; })
      .map(window.__label);
    return { top: r.top, hit };
  });
  if (!arrow) fail(route, 'back-arrow', 'no visible back arrow');
  else {
    if (arrow.top < INSET_TOP) fail(route, 'header-clear', `back arrow starts at ${arrow.top.toFixed(1)} px, inside the ${INSET_TOP} px top inset`);
    for (const h of arrow.hit) fail(route, 'overlap', `back arrow overlaps ${h}`);
  }
  const suffix = VIEWPORT.height === 780 ? '' : `-${VIEWPORT.height}`;
  await page.screenshot({ path: join(SHOTS, `${shotName(route)}${suffix}.png`) });
}

async function checkSheet(page, route, fail) {
  // 7. sheet-lock: with the Background sheet open, the wheel over the backdrop leaves the page still.
  await page.evaluate(() => window.scrollTo(0, Math.floor(document.scrollingElement.scrollHeight / 3)));
  await settle(page, 200);
  await page.getByRole('button', { name: /^Background/ }).click();
  const backdrop = page.locator('app-sheet .backdrop');
  await backdrop.waitFor();
  await settle(page, 300);
  await page.screenshot({ path: join(SHOTS, `${route}${VIEWPORT.height === 780 ? '' : '-' + VIEWPORT.height}-sheet.png`) });
  const sheetTop = await page.locator('app-sheet .sheet').evaluate((el) => el.getBoundingClientRect().top);
  const before = await page.evaluate(() => scrollY);
  await page.mouse.move(VIEWPORT.width / 2, Math.max(10, sheetTop / 2));
  await page.mouse.wheel(0, 400);
  await sleep(400);
  await page.mouse.wheel(0, -400);
  await sleep(400);
  const after = await page.evaluate(() => scrollY);
  if (after !== before) fail(route, 'sheet-lock', `wheel over the backdrop moved the page from ${before} to ${after}`);
  // sheet content (sliders, radios) must meet the tap size too
  const small = await page.evaluate(() => [...document.querySelectorAll('app-sheet button, app-sheet a[href], app-sheet [role=radio], app-sheet [role=switch]')]
    .filter((el) => window.__visible(el))
    .map((el) => ({ r: el.getBoundingClientRect(), label: window.__label(el) }))
    .filter(({ r }) => r.width < 47.5 || r.height < 47.5)
    .map(({ r, label }) => `(sheet) ${label} is ${r.width.toFixed(1)} x ${r.height.toFixed(1)}`));
  for (const s of small) fail(route, 'tap-48', s);
  await page.keyboard.press('Escape');
}

async function main() {
  if (!existsSync(join(DIST, 'index.html'))) {
    console.error('No build found. Run: npx ng build --configuration development');
    process.exit(2);
  }
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = loadPlaywright();

  // the check must talk to the agent it started, not one already running on the same port
  const cfg = existsSync(join(AGENT, 'config.json')) ? JSON.parse(readFileSync(join(AGENT, 'config.json'), 'utf8')) : null;
  if (cfg?.port && await portOpen(cfg.port)) {
    console.error(`setup: error: port ${cfg.port} is already in use. Stop the running agent first.`);
    process.exit(1);
  }
  const agentLog = startAgent();
  const failures = [];
  const warnings = [];
  const fail = (route, check, detail) => failures.push(`${route}: ${check}: ${detail}`);
  let server, browser;
  try {
    const { token, port } = await readConfig();
    await waitForPort(port);
    await primeAgent(port, token);
    server = await serve();
    const base = `http://127.0.0.1:${server.address().port}/`;
    const pairing = JSON.stringify({ url: `ws://127.0.0.1:${port}`, token });

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await initPhone(context, pairing);

    let lists = 0;
    for (const route of ROUTES) {
      const page = await context.newPage();
      page.on('pageerror', (e) => warnings.push(`${route}: page error: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') warnings.push(`${route}: console error: ${m.text()}`); });
      await page.goto(`${base}#/${route}`);
      if (isPair(route)) {
        await page.locator('app-pair-page .back').waitFor({ timeout: 10000 }).catch(() => fail(route, 'setup', 'the pair screen never showed'));
        await settle(page, 600);
        await checkPair(page, route, fail);
        await page.close();
        continue;
      }
      await page.locator('.pill.online').waitFor({ timeout: 15000 }).catch(() => fail(route, 'setup', 'never showed Online (agent not reached)'));
      await page.locator('main').locator(`app-${route}-page, [class*="${route}"]`).first().waitFor({ timeout: 5000 }).catch(() => {});
      await settle(page, 1200);
      if (route === 'youtube') {
        await page.getByRole('searchbox').fill('lofi');
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await page.locator('ul[aria-label="Search results"] li').first().waitFor({ timeout: 10000 })
          .catch(() => fail(route, 'setup', 'search returned no results'));
        await settle(page, 400);
      }
      const n = await checkRoute(page, route, fail);
      if (n) console.log(`${route}: list-contained: checked ${n} scrolling list(s)`);
      lists += n;
      if (route === 'settings') await checkSheet(page, route, fail);
      await page.close();
    }
    for (const route of ['home', 'files', 'screen', 'apps']) await checkTouchScroll(browser, base, pairing, fail, route);
    await checkHomeButton(browser, base, pairing, fail);
    await checkFiles(browser, base, pairing, fail);
    await checkApps(browser, base, pairing, fail);
    await checkScreen(browser, base, pairing, fail);
    await checkTouchInput(browser, base, pairing, fail);
    await checkPadKeyboard(browser, base, pairing, fail);
    if (agent.exitCode !== null) throw new Error(`the agent stopped during the run:\n${agentLog()}`);
    console.log(`checked ${ROUTES.length} routes, ${lists} scrolling lists; screenshots in ${SHOTS}`);
  } catch (e) {
    failures.push(`setup: error: ${e.message}`);
    if (agent?.exitCode !== null) console.error(agentLog());
  } finally {
    await browser?.close().catch(() => {});
    server?.close();
    stopAgent();
    try { unlinkSync(INPUT_LOG); } catch {}
    cleanFiles();
  }

  for (const w of [...new Set(warnings)]) console.warn(`warning: ${w}`);
  if (failures.length) {
    for (const f of failures) console.log(f);
    console.log(`${failures.length} layout check(s) failed`);
    process.exit(1);
  }
  console.log('all layout checks passed');
  process.exit(0);
}

process.on('SIGINT', () => { stopAgent(); cleanFiles(); process.exit(130); });
main();
