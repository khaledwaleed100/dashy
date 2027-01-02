// The whole of "away from home" joined up: the real laptop program (FAKE=1), the relay under Cloudflare's own local
// engine, and the built app in Chromium whose home address does not answer. Then home comes back.
//
// Run: (app) npx ng build, then: node agent/e2e/away.mjs <path to the wrangler command>
// Needs Playwright, installed globally. The relay address is this computer's, so nothing leaves it.
import { spawn, execSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { connect, createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(execSync('npm root -g').toString().trim() + '/playwright')); }

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const wrangler = process.argv[2] ?? 'wrangler';
const shots = process.env.SHOTS;
const work = mkdtempSync(join(tmpdir(), 'dashy-away-'));
const RELAY = 8797, HOME = 8798, AGENT = 20000 + Math.floor(Math.random() * 20000);
const started = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ms = 30_000) => { for (const end = Date.now() + ms; ; await wait(200)) { try { if (await what()) return; } catch { /* not yet */ } if (Date.now() > end) throw new Error(`never happened: ${what}`); } };
const run = (cmd, args, env, log) => {
  const child = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  child.stdout.on('data', (d) => out.push(d)); child.stderr.on('data', (d) => out.push(d));
  started.push(() => { child.kill(); writeFileSync(join(work, log), Buffer.concat(out)); });
  return () => Buffer.concat(out).toString();
};

const key = randomBytes(32).toString('hex'), secret = randomBytes(32).toString('hex'), id = '0123456789ab';
const room = createHash('sha256').update(createHmac('sha256', Buffer.from(secret, 'hex')).update('rabtix away host').digest()).digest('hex');

try {
  // the relay
  const relayLog = run(wrangler, ['dev', '--port', String(RELAY), '--ip', '127.0.0.1', '--persist-to', join(work, 'relay')], { WRANGLER_SEND_METRICS: 'false', XDG_CONFIG_HOME: join(work, 'xdg') }, 'relay.log');
  await until(async () => (await fetch(`http://127.0.0.1:${RELAY}/`)).ok, 60_000);

  // the laptop program, in a folder of its own, with away on and one phone that has joined
  const agent = join(work, 'agent');
  mkdirSync(agent);
  cpSync(join(root, 'agent/src'), join(agent, 'src'), { recursive: true });
  cpSync(join(root, 'agent/package.json'), join(agent, 'package.json'));
  symlinkSync(join(root, 'agent/node_modules'), join(agent, 'node_modules'));
  writeFileSync(join(agent, 'config.json'), JSON.stringify({ token: 'a'.repeat(32), port: AGENT, pairSecret: '1'.repeat(64), phones: [{ id, key, confirmed: true }], away: { on: true, ask: false, secret }, relay: `ws://127.0.0.1:${RELAY}` }));
  const net = "data:text/javascript,import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';os.networkInterfaces=()=>({lan:[{family:'IPv4',internal:false,address:'192.168.1.2'}]});syncBuiltinESMExports()";
  const agentLog = run(process.execPath, ['--import', net, join(agent, 'src/main.ts')], { FAKE: '1', NO_BROWSER: '1', DASHY_FAKE_FILES_DIR: join(work, 'files') }, 'agent.log');
  await until(() => existsSync(join(agent, 'ui.json')));

  // the built app
  const dist = join(root, 'app/dist/app/browser');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json' };
  const web = createServer((req, res) => {
    const path = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = path.startsWith(dist) && extname(path) && existsSync(path) ? path : join(dist, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  started.push(() => web.close());

  const browser = await chromium.launch();
  started.push(() => browser.close());
  const page = globalThis.page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // the home address answers nothing yet
  await page.addInitScript((p) => { localStorage.getItem('pairing') ?? localStorage.setItem('pairing', p); }, JSON.stringify({ url: `ws://127.0.0.1:${HOME}`, id, key, away: { url: `ws://127.0.0.1:${RELAY}`, room } }));
  const base = `http://127.0.0.1:${web.address().port}`;
  const pill = () => page.locator('header .pill').first().innerText();
  const go = (path) => page.evaluate((p) => { location.hash = p; }, path);
  const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };

  await page.goto(`${base}/#/home`);
  await until(async () => (await pill()).trim() === 'Away');
  console.log('ok: on a network without the laptop, the app connects through the relay and says Away');
  await wait(7000);
  await shot('away-home');
  assert.equal((await pill()).trim(), 'Away', 'still there after 7 s');

  await page.setViewportSize({ width: 844, height: 390 }); // the screen shows beside the pad with the phone sideways
  await go('/touchpad');
  await until(() => page.locator('app-pad-screen img').count());
  console.log('ok: the screen arrives');
  await shot('away-touchpad');
  {
    // a finger across the pad: the pointer on the picture moves with it, not with the next picture
    const ptr = () => page.locator('app-pad-screen .ptr').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41);
    const box = await page.locator('app-touchpad-page .pad').boundingBox();
    const before = await ptr();
    await page.mouse.move(box.x + 40, box.y + 80);
    await page.mouse.down();
    const seen = [];
    for (let i = 1; i <= 12; i++) { await page.mouse.move(box.x + 40 + i * 12, box.y + 80); await wait(16); seen.push(await ptr()); }
    await page.mouse.up();
    assert.ok(Math.max(...seen) > before + 12, `the pointer did not follow the finger: ${before} -> ${seen.map(Math.round)}`);
    console.log(`ok: the pointer follows the finger at once (${new Set(seen.map(Math.round)).size} places in 12 steps)`);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  for (const path of ['/controls', '/media', '/clipboard', '/stats', '/files', '/tasks', '/apps', '/settings']) {
    await go(path);
    await wait(2500);
    await shot(`away-${path.slice(1)}`);
    assert.equal((await pill().catch(() => 'Away')).trim(), 'Away', path);
    const text = await page.locator('body').innerText();
    assert.ok(!/update rabtix/i.test(text), `${path} asks to update: ${text.slice(0, 300)}`);
  }
  console.log('ok: controls, media, clipboard and stats open away with no wrong "update" messages');

  // home: the same address now leads to the laptop program
  const door = createTcp((a) => { const b = connect(AGENT, '127.0.0.1'); a.pipe(b).pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()); });
  await new Promise((r) => door.listen(HOME, '127.0.0.1', r));
  started.push(() => door.close());
  await go('/home');
  await until(async () => (await pill()).trim() === 'Home', 45_000);
  console.log('ok: back at home it moves to the home link by itself');
  await shot('home-again');

  // the terminal shows the pairing code on purpose; the saved log file must not
  const saved = existsSync(join(agent, 'rabtix.log')) ? readFileSync(join(agent, 'rabtix.log'), 'utf8') : '';
  const logs = agentLog() + relayLog() + saved;
  for (const [what, value] of [['the phone key', key], ['the away secret', secret]]) assert.ok(!logs.includes(value), `${what} is in a log`);
  assert.ok(!saved.includes('1'.repeat(64)) && !relayLog().includes('1'.repeat(64)), 'the pairing secret is in a log');
  console.log('ok: no key or secret in either log');
  assert.deepEqual(errors, []);
} catch (e) {
  for (const stop of [async () => { const p = globalThis.page; if (p && shots) { await p.screenshot({ path: join(shots, 'failed.png') }); console.error('page:', p.url(), (await p.locator('body').innerText()).slice(0, 400)); } }]) await stop().catch(() => {});
  process.exitCode = 1;
  console.error('FAILED:', e.message);
} finally {
  for (const stop of started.reverse()) await stop();
  console.log(`logs: ${work}`);
  process.exit();
}
