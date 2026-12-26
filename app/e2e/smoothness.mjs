// Smoothness check: opens Home, Apps, Tasks and Media on an emulated 360 x 780 phone with a 6x slower processor and a photo
// background, scrolls each and changes pages, and prints how many frames were late and the slowest frame of every step.
// Going Home is measured three ways: by the house (the cubes), only the frames in which cubes were drawn, and without cubes.
// Usage: npx ng build && npm run check:smooth
// It prints numbers to compare before and after a change; it never fails on them (they depend on the machine).
// Chromium here draws without a graphics card, so drawing costs count for more than on a phone and the numbers are only
// comparable with each other, on the same machine. SMOOTH_RUNS (3), SMOOTH_CPU (6) and SMOOTH_DPR (2) change the run.
import { agentTools } from './agent-socket.mjs';
let tools; // set once the laptop program is up
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = resolve(APP, '../agent');
const DIST = join(APP, 'dist/app/browser');
const RUNS = Number(process.env.SMOOTH_RUNS) || 3;
const CPU = Number(process.env.SMOOTH_CPU) || 6;
const DPR = Number(process.env.SMOOTH_DPR) || 2;
const VIEWPORT = { width: 360, height: 780 };
const LATE = 20; // ms: a frame on a 60 Hz screen is 16.7
const PAGES = ['home', 'apps', 'tasks', 'media'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loadPlaywright() {
  try { return createRequire(import.meta.url)('playwright'); } catch {}
  return createRequire(join(process.execPath, '../../lib/node_modules/'))('playwright');
}

// ---------- fake agent and built app (as in layout-check.mjs) ----------
const LAN_SHIM = `import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
const real = os.networkInterfaces.bind(os);
os.networkInterfaces = () => ({ ...real(), check0: [{ address: '192.168.0.2', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.0.2/24' }] });
syncBuiltinESMExports();`;
let agent, agentLog = '';
function startAgent() {
  agent = spawn('npx', ['tsx', 'src/main.ts'], {
    cwd: AGENT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FAKE: '1', NO_BROWSER: '1', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=data:text/javascript,${encodeURIComponent(LAN_SHIM)}`.trim() },
  });
  agent.stdout.on('data', (d) => { agentLog += d; });
  agent.stderr.on('data', (d) => { agentLog += d; });
}
function stopAgent() { if (agent && agent.exitCode === null) { try { process.kill(-agent.pid, 'SIGTERM'); } catch {} } }
const portOpen = (port) => new Promise((r) => {
  const s = connect(port, '127.0.0.1', () => { s.end(); r(true); });
  s.on('error', () => r(false));
});
const readConfig = () => { try { const c = JSON.parse(readFileSync(join(AGENT, 'config.json'), 'utf8')); return c.token && c.port && c.pairSecret ? c : null; } catch { return null; } };
async function agentReady(ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    if (agent.exitCode !== null) throw new Error('the agent stopped before it opened its port');
    const c = readConfig();
    if (c && await portOpen(c.port)) return c;
  }
  throw new Error('the agent did not open its port');
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const serve = () => new Promise((ready) => {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
    if (path === '/blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html>'); return; } // to store the photo before the app starts
    if (!file.startsWith(DIST + sep) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  }).listen(0, '127.0.0.1', () => ready(server));
});

// ---------- the phone ----------
// A busy 1200 x 1600 picture, stored the way the app stores the owner's photo (photo-store.ts, bg-prefs.ts).
async function seedPhoto(page) {
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
    const g = c.getContext('2d');
    let n = 7; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
    g.fillStyle = '#345'; g.fillRect(0, 0, 1200, 1600);
    for (let i = 0; i < 900; i++) { g.fillStyle = `hsl(${rnd() * 360} 70% ${15 + rnd() * 70}%)`; g.beginPath(); g.arc(rnd() * 1200, rnd() * 1600, 10 + rnd() * 110, 0, 7); g.fill(); }
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    const db = await new Promise((res, rej) => { const o = indexedDB.open('dashy', 1); o.onupgradeneeded = () => o.result.createObjectStore('bg'); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
    await new Promise((res, rej) => { const t = db.transaction('bg', 'readwrite'); t.objectStore('bg').put(blob, 'photo'); t.oncomplete = res; t.onabort = t.onerror = () => rej(t.error); });
    db.close();
    localStorage.setItem('bg-v1', JSON.stringify({ v: 2, photo: true, blur: 6, darken: 30, photoAccents: true }));
  });
}

// A real laptop has far more programs than the fake one: 120 to open, 40 running.
const pad = (list, n, make) => (list.length ? Array.from({ length: Math.max(n, list.length) }, (_, i) => list[i] ?? make(list[i % list.length], i)) : list);
async function growLists(context) {
  await context.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, (route) => {
    const { ws, server } = tools.bridge(route);
    const asked = new Map();
    ws.onMessage((m) => { const j = JSON.parse(String(m)); if (j.type === 'cmd') asked.set(j.id, j.cmd); server.send(m); });
    server.onMessage((m) => {
      const j = JSON.parse(String(m)), cmd = j.type === 'result' ? asked.get(j.id) : null;
      if (cmd === 'apps.list' && Array.isArray(j.data)) j.data = pad(j.data, 120, (a, i) => ({ ...a, id: `${a.id}.${i}`, name: `${a.name} ${i}` }));
      else if (cmd === 'tasks.list' && Array.isArray(j.data)) j.data = pad(j.data, 40, (t, i) => ({ ...t, name: `${t.name} ${i}` }));
      else { ws.send(m); return; }
      ws.send(JSON.stringify(j));
    });
  });
}

// While `act` runs: the time between frames, the longest stretch of script, and how long the browser took to draw each
// changed picture (what live blur and big shadows cost).
async function measure(trace, page, act) {
  let drawn = 0, drawing = 0;
  const on = (e) => { for (const x of e.value) if (x.name === 'Display::DrawAndSwap' && x.ph === 'X') { drawn++; drawing += x.dur / 1000; } };
  trace.on('Tracing.dataCollected', on);
  await trace.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'viz' });
  await page.evaluate(() => {
    const s = window.__smooth = { gaps: [], cubes: [], long: 0, on: true, last: 0 };
    s.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) s.long = Math.max(s.long, e.duration); });
    s.po.observe({ type: 'longtask' });
    const f = (t) => { if (s.last) { s.gaps.push(t - s.last); if (document.querySelector('.cubes')) s.cubes.push(t - s.last); } s.last = t; if (s.on) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  await act();
  const r = await page.evaluate(() => { const s = window.__smooth; s.on = false; s.po.disconnect(); return { gaps: s.gaps, cubes: s.cubes, long: s.long }; });
  const done = new Promise((res) => trace.once('Tracing.tracingComplete', res));
  await trace.send('Tracing.end');
  await done;
  trace.off('Tracing.dataCollected', on);
  return { ...r, drawn, drawing };
}

async function run(browser, trace, base, pairing, add) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' });
  try {
    await growLists(context);
    const page = await context.newPage();
    await page.goto(`${base}blank`);
    await seedPhoto(page);
    await page.evaluate((p) => localStorage.setItem('pairing', p), pairing);
    await page.goto(`${base}#/home`);
    await page.locator('.pill.online').waitFor({ timeout: 20000 });
    // every page gets the same length to scroll, whatever it holds
    await page.addStyleTag({ content: 'main { min-height: 1700px }' });
    await sleep(3000);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await sleep(500);

    add('Home, doing nothing', await measure(trace, page, () => sleep(1500)));
    const open = async (to) => {
      await page.evaluate((p) => { const a = document.querySelector(`main a[href$="#/${p}"]`); if (a) a.click(); else location.hash = `#/${p}`; }, to);
      await page.locator(`app-${to}-page`).waitFor({ timeout: 15000 });
      await sleep(1200);
    };
    // a finger moving `dy` px in a third of a second, then the page coasting on
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 180, y }] });
    const swipe = async (dy) => {
      const from = 420 - dy / 2;
      await touch('touchStart', from);
      for (let i = 1; i <= 20; i++) { await touch('touchMove', from + (dy * i) / 20); await sleep(14); }
      await touch('touchEnd');
      await sleep(500);
    };
    for (const p of PAGES) {
      const label = p[0].toUpperCase() + p.slice(1);
      if (p !== 'home') add(`Home to ${label}`, await measure(trace, page, () => open(p)));
      add(`${label}, scrolling`, await measure(trace, page, async () => { for (const d of [-320, -320, 320, 320]) await swipe(d); }));
      if (p === 'home') continue;
      const going = await measure(trace, page, async () => {
        await page.evaluate(() => document.querySelector('app-home-button button').click());
        await page.waitForFunction(() => location.hash === '#/home' && !document.querySelector('.cubes, .behind'), undefined, { timeout: 15000 });
        await sleep(1200);
      });
      add(`${label} to Home`, going);
      add(`${label}: cubes only`, { ...going, gaps: going.cubes });
      await open(p);
      add(`${label}: no cubes`, await measure(trace, page, async () => {
        await page.evaluate(() => { location.hash = '#/home'; });
        await page.locator('app-home-page').waitFor({ timeout: 15000 });
        await sleep(1200);
      }));
    }
  } finally { await context.close(); }
}

const median = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

async function main() {
  if (!existsSync(join(DIST, 'index.html'))) { console.error('No build found. Run: npx ng build'); process.exit(2); }
  const cfg = readConfig();
  if (cfg && await portOpen(cfg.port)) { console.error(`port ${cfg.port} is already in use. Stop the running agent first.`); process.exit(1); }
  let server, browser, code = 0;
  startAgent();
  try {
    const { port, pairSecret } = await agentReady();
    const pairing = await (tools = await agentTools(AGENT)).enrol(port, pairSecret);
    server = await serve();
    browser = await loadPlaywright().chromium.launch();
    const trace = await browser.newBrowserCDPSession();
    const steps = new Map();
    const add = (name, r) => { if (!steps.has(name)) steps.set(name, []); steps.get(name).push(r); };
    for (let i = 0; i < RUNS; i++) await run(browser, trace, `http://127.0.0.1:${server.address().port}/`, pairing, add);

    console.log(`${RUNS} runs, ${CPU}x slower processor, ${VIEWPORT.width} x ${VIEWPORT.height} at ${DPR}x; the middle run of each number`);
    console.log(`${'step'.padEnd(22)}${'frames'.padStart(8)}${`over ${LATE} ms`.padStart(12)}${'late %'.padStart(8)}${'slowest ms'.padStart(12)}${'script ms'.padStart(11)}${'draw ms'.padStart(9)}`);
    const row = (name, l) => {
      const late = l.map((r) => r.gaps.filter((g) => g > LATE).length), n = l.map((r) => r.gaps.length);
      const cells = [median(n), median(late), Math.round((100 * median(late)) / Math.max(1, median(n))), Math.round(median(l.map((r) => Math.max(0, ...r.gaps)))), Math.round(median(l.map((r) => r.long)))];
      console.log(name.padEnd(22) + cells.map((c, i) => String(c).padStart([8, 12, 8, 12, 11][i])).join('') + median(l.map((r) => r.drawing / Math.max(1, r.drawn))).toFixed(1).padStart(9));
    };
    const sum = (i, key) => [...steps.values()].reduce((a, l) => a + l[i][key], 0);
    for (const [name, l] of steps) row(name, l);
    for (const name of steps.keys()) if (name.endsWith('cubes only')) steps.delete(name); // already counted
    row('Everything', Array.from({ length: RUNS }, (_, i) => ({ gaps: [...steps.values()].flatMap((l) => l[i].gaps), long: Math.max(...[...steps.values()].map((l) => l[i].long)), drawn: sum(i, 'drawn'), drawing: sum(i, 'drawing') })));
  } catch (e) {
    console.error(e.message); if (agent.exitCode !== null) console.error(agentLog);
    code = 1;
  } finally {
    await browser?.close().catch(() => {});
    server?.close();
    stopAgent();
  }
  process.exit(code);
}
process.on('SIGINT', () => { stopAgent(); process.exit(130); });
main();
