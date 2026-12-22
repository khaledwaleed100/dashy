// Phone layout check: opens every page of the built app on an emulated 360 x 780 gesture-bar phone,
// connected to the fake agent, and checks insets, tap sizes, dock clearance and contained scrolling.
// Usage: npx ng build --configuration development && npm run check:layout
// Prints each failure as `route: check: detail` and exits 1, or prints `all layout checks passed`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..');
const AGENT = resolve(APP, '../agent');
const DIST = join(APP, 'dist/app/browser');
const SHOTS = resolve(APP, '../.superpowers/sdd/2026-12-20-dashy-v2-phase1-new-look/shots');

const ROUTES = ['home', 'stats', 'media', 'youtube', 'clipboard', 'tasks', 'apps', 'controls', 'settings', 'pair?again=1'];
// The re-pair screen has no header, dock or tab content: it gets its own, smaller set of checks (checkPair).
const isPair = (route) => route.startsWith('pair');
const shotName = (route) => route.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '');
// LAYOUT_HEIGHT=640 npm run check:layout tries a shorter phone; 780 is the reference and the default.
// Known Phase 1 limit: at 640 px tall, media-fold fails (the Media page can't fit cover, chips, progress and transport
// above the dock without targets under 48 px). Accepted as rare at today's phone sizes; the default run stays at 780.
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
let agent;
function startAgent() {
  agent = spawn('npx', ['tsx', 'src/main.ts'], {
    cwd: AGENT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FAKE: '1', NO_BROWSER: '1',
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
async function checkTouchScroll(browser, base, pairing, fail) {
  const route = 'home';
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


async function checkRoute(page, route, fail) {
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

  // 4. dock-clear
  const dock = await page.evaluate(() => {
    const d = document.querySelector('.dock');
    return d ? { top: d.getBoundingClientRect().top, bottom: d.getBoundingClientRect().bottom, ih: innerHeight } : null;
  });
  if (!dock) fail(route, 'dock-clear', 'no .dock found');
  else if (dock.bottom > dock.ih - INSET_BOTTOM) fail(route, 'dock-clear', `dock bottom ${dock.bottom.toFixed(1)} > ${dock.ih - INSET_BOTTOM} (inside the gesture bar)`);

  // media-fold: the player's cover, chips, progress and whole transport row show above the dock without scrolling
  if (route === 'media' && dock) {
    // the fake song has a short title; measure with a long one so a wrapping title can't push the transport under the dock
    await page.evaluate(() => {
      const h = document.querySelector('app-player .meta h2');
      if (h && h.textContent.length < 60) h.textContent = 'An unusually long song title that would wrap onto a second line (Extended Live Version)';
    });
    await settle(page, 100);
    const t = await page.evaluate(() => document.querySelector('app-player .transport')?.getBoundingClientRect().bottom ?? null);
    if (t === null) fail(route, 'media-fold', 'no transport row found');
    else if (t > dock.top - 8) fail(route, 'media-fold', `transport row ends at ${t.toFixed(1)} before scrolling, dock top is ${dock.top.toFixed(1)} (needs ${(t - dock.top + 8).toFixed(1)} px more room)`);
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

  const suffix = VIEWPORT.height === 780 ? '' : `-${VIEWPORT.height}`;
  await page.screenshot({ path: join(SHOTS, `${route}${suffix}.png`) });

  // 3. above-dock: scroll to the bottom; the lowest visible thing in <main> ends at least 8 px above the dock.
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
  if (dock && low && low.bottom > dock.top - 8) {
    fail(route, 'above-dock', `${low.label} ends at ${low.bottom.toFixed(1)}, dock top is ${dock.top.toFixed(1)} (needs ${(low.bottom - dock.top + 8).toFixed(1)} px more room)`);
  }
  await page.mouse.move(0, 0); // no leftover hover from the YouTube search click in the screenshot
  await page.screenshot({ path: join(SHOTS, `${route}${suffix}-bottom.png`) });

  // 6. list-contained: a list scrolled to its end must not hand the wheel on to the page.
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

async function checkPair(page, route, fail) {
  // no shell around the screen: no header, notice or dock (the toast may stay)
  const shell = await page.evaluate(() => ['header.top', '.dock', '.notice'].filter((s) => document.querySelector(s)));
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
    await checkTouchScroll(browser, base, pairing, fail);
    if (agent.exitCode !== null) throw new Error(`the agent stopped during the run:\n${agentLog()}`);
    console.log(`checked ${ROUTES.length} routes, ${lists} scrolling lists; screenshots in ${SHOTS}`);
  } catch (e) {
    failures.push(`setup: error: ${e.message}`);
    if (agent?.exitCode !== null) console.error(agentLog());
  } finally {
    await browser?.close().catch(() => {});
    server?.close();
    stopAgent();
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

process.on('SIGINT', () => { stopAgent(); process.exit(130); });
main();
