import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { BROWSER_NAMES, createBrowserChoice, findBrowsers, profileDir, type BrowserId } from '../src/browsers.ts';
import { createYouTube } from '../src/youtube.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { fakeYouTube } from '../src/fakeYouTube.ts';
import type { Cdp } from '../src/cdp.ts';

const env = { ProgramFiles: 'C:/PF', 'ProgramFiles(x86)': 'C:/PF86', LOCALAPPDATA: 'C:/LA' };

test('findBrowsers: fixed order, only installed ones, first matching path', () => {
  const have = new Set([
    join('C:/LA', 'Vivaldi/Application/vivaldi.exe'),
    join('C:/PF86', 'Microsoft/Edge/Application/msedge.exe'),
    join('C:/PF', 'Microsoft/Edge/Application/msedge.exe'),
    join('C:/LA', 'Programs/Opera/opera.exe'),
    join('C:/PF', 'Google/Chrome/Application/chrome.exe'),
    join('C:/PF', 'BraveSoftware/Brave-Browser/Application/brave.exe'),
  ]);
  const r = findBrowsers((p) => have.has(p), env);
  assert.deepEqual(r.map((b) => b.id), ['chrome', 'edge', 'brave', 'opera', 'vivaldi']);
  assert.equal(r[0].name, 'Chrome');
  assert.equal(r[1].exe, join('C:/PF', 'Microsoft/Edge/Application/msedge.exe')); // ProgramFiles before (x86)
  assert.equal(r[3].exe, join('C:/LA', 'Programs/Opera/opera.exe'));
  assert.deepEqual(findBrowsers((p) => p === join('C:/LA', 'Vivaldi/Application/vivaldi.exe'), env).map((b) => b.id), ['vivaldi']);
  assert.deepEqual(findBrowsers(() => false, env), []);
  assert.equal(findBrowsers((p) => p === 'D:/mine/chrome.exe', { ...env, CHROME_PATH: 'D:/mine/chrome.exe' })[0].exe, 'D:/mine/chrome.exe');
  assert.equal(BROWSER_NAMES.brave, 'Brave');
});

test('profileDir: chrome keeps chrome-profile; others get <id>-profile', () => {
  assert.equal(profileDir('/a', 'chrome'), join('/a', 'chrome-profile'));
  assert.equal(profileDir('/a', 'edge'), join('/a', 'edge-profile'));
  assert.equal(profileDir('/a', 'vivaldi'), join('/a', 'vivaldi-profile'));
});

function setup(opts: { saved?: BrowserId; found?: BrowserId[]; busyFor?: number; saveFails?: boolean; closeGate?: Promise<void>; cdp?: Cdp } = {}) {
  let t = 0;
  const log: string[] = [];
  const saved: BrowserId[] = [];
  let busyUntil = opts.busyFor ?? 0;
  const found = (opts.found ?? ['chrome', 'edge', 'brave']).map((id) => ({ id, name: BROWSER_NAMES[id], exe: `/x/${id}.exe` }));
  const launched: string[] = [];
  const choice = createBrowserChoice({
    find: () => found,
    saved: () => opts.saved,
    save: (id) => { if (opts.saveFails) throw new Error('ENOSPC: no space'); saved.push(id); },
    closeBrowser: async () => { log.push('close'); await opts.closeGate; },
    portBusy: async () => { log.push('busy?'); return t < busyUntil; },
    now: () => t,
    sleep: async (ms) => { t += ms; },
    connectBrowser: async (exe) => { launched.push(exe); return opts.cdp ?? ({} as Cdp); },
    agentDir: '/agent',
  });
  return { choice, log, saved, launched, time: () => t };
}

test('browsers: lists installed ones; saved one is current, default is chrome else edge', async () => {
  assert.deepEqual(await setup().choice.browsers(), [
    { id: 'chrome', name: 'Chrome', current: true }, { id: 'edge', name: 'Edge', current: false }, { id: 'brave', name: 'Brave', current: false }]);
  assert.equal((await setup({ saved: 'brave' }).choice.browsers()).find((b) => b.current)?.id, 'brave');
  assert.equal((await setup({ found: ['edge', 'opera'] }).choice.browsers()).find((b) => b.current)?.id, 'edge');
  assert.equal((await setup({ saved: 'vivaldi' }).choice.browsers()).find((b) => b.current)?.id, 'chrome'); // saved one was uninstalled
});

test('connect: launches the current browser; none installed gives the old error', async () => {
  const s = setup({ saved: 'edge' });
  await s.choice.connect(true);
  assert.deepEqual(s.launched, ['/x/edge.exe']);
  await assert.rejects(setup({ found: [] }).choice.connect(true), /Couldn't find Chrome or Edge on this laptop\./);
});

test('setBrowser: closes the old Rabtix browser, waits for the port, saves the choice', async () => {
  const s = setup({ busyFor: 1200 });
  let dropped = 0;
  await s.choice.setBrowser('edge', () => { dropped++; });
  assert.equal(dropped, 1);
  assert.equal(s.log[0], 'close');
  assert.deepEqual(s.saved, ['edge']);
  assert.ok(s.time() >= 1200 && s.time() < 5000);
  await s.choice.connect(true);
  assert.deepEqual(s.launched, ['/x/edge.exe']);
});

test('setBrowser: unknown, not installed and same id', async () => {
  const s = setup();
  await assert.rejects(s.choice.setBrowser('opera', () => {}), /That browser isn't installed on this laptop\./);
  await assert.rejects(s.choice.setBrowser('firefox' as BrowserId, () => {}), /That browser isn't installed on this laptop\./);
  await s.choice.setBrowser('chrome', () => { assert.fail('no-op'); });
  assert.deepEqual(s.log, []);
  assert.deepEqual(s.saved, []);
});

test('setBrowser: port still busy after 5 s → friendly error and the old choice stays', async () => {
  const s = setup({ busyFor: Infinity });
  await assert.rejects(s.choice.setBrowser('edge', () => {}), /Close the Rabtix window of Chrome and try again\./);
  assert.deepEqual(s.saved, []);
  assert.ok(s.time() >= 5000 && s.time() <= 5500);
  assert.equal((await s.choice.browsers()).find((b) => b.current)?.id, 'chrome');
});

test('youtube: browsers/setBrowser go through the choice and drop the connection', async () => {
  const s = setup();
  let closed = 0;
  const cdp = { evaluate: async () => null, navigate: async () => {}, onClose: () => {}, close: () => { closed++; } } as unknown as Cdp;
  const yt = createYouTube(async () => cdp, { choice: s.choice });
  await yt.account();
  await yt.setBrowser('edge');
  assert.equal(closed, 1);
  assert.equal((await yt.browsers()).find((b) => b.current)?.id, 'edge');
});

test('dispatcher: yt.browsers and yt.setBrowser are routed and validated', async () => {
  const d = createDispatcher(fakeControls(), { youtube: fakeYouTube() });
  const list = (await d('yt.browsers')) as { id: string; current: boolean }[];
  assert.deepEqual(list.map((b) => b.id), ['chrome', 'edge']);
  await d('yt.setBrowser', { browser: 'edge' });
  assert.equal(((await d('yt.browsers')) as { id: string; current: boolean }[]).find((b) => b.current)?.id, 'edge');
  await assert.rejects(d('yt.setBrowser', { browser: 'firefox' }), /That browser isn't installed on this laptop\./);
  await assert.rejects(d('yt.setBrowser'), /Pick a browser from the list\./);
});

test('while a switch is pending, connect(true) is refused and nothing launches; connect(false) is NOT_RUNNING', async () => {
  let release!: () => void;
  const s = setup({ closeGate: new Promise<void>((r) => { release = r; }) });
  const sw = s.choice.setBrowser('edge', () => {});
  await new Promise((r) => setImmediate(r));
  await assert.rejects(s.choice.connect(true), /Switching browser… try again in a few seconds\./);
  await assert.rejects(s.choice.connect(false), /NOT_RUNNING/);
  assert.deepEqual(s.launched, []);
  release();
  await sw;
  await s.choice.connect(true);
  assert.deepEqual(s.launched, ['/x/edge.exe']);
});

test('in-flight command whose connection is dropped does not relaunch the old browser', async () => {
  let release!: () => void;
  let closed = false;
  const cdp = { evaluate: async () => { if (closed) throw new Error('CDP_CLOSED'); return true; }, navigate: async () => {}, onClose: () => {}, close: () => {} } as unknown as Cdp;
  const s = setup({ cdp, closeGate: new Promise<void>((r) => { release = r; }) });
  const yt = createYouTube((l) => s.choice.connect(l), { choice: s.choice });
  await yt.account(); // connects (one launch)
  const sw = yt.setBrowser('edge');
  closed = true;
  await new Promise((r) => setImmediate(r));
  await assert.rejects(yt.playPause(), /Switching browser/); // CDP_CLOSED retry would launch: refused instead
  release(); await sw;
  assert.deepEqual(s.launched, ['/x/chrome.exe']); // no second launch of the old browser
});

test('setBrowser calls run one at a time, in order', async () => {
  const s = setup();
  const a = s.choice.setBrowser('edge', () => {});
  const b = s.choice.setBrowser('brave', () => {});
  await Promise.all([a, b]);
  assert.deepEqual(s.saved, ['edge', 'brave']);
  assert.equal((await s.choice.browsers()).find((x) => x.current)?.id, 'brave');
});

test('save failing rolls back and hides the raw error', async () => {
  const s = setup({ saveFails: true });
  const orig = console.error; console.error = () => {};
  try { await assert.rejects(s.choice.setBrowser('edge', () => {}), (e: Error) => e.message === "Couldn't save the browser choice."); } finally { console.error = orig; }
  assert.equal((await s.choice.browsers()).find((x) => x.current)?.id, 'chrome');
});
