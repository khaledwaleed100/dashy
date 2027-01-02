import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createKeyring } from './phones.ts';
import { createAway } from './away/index.ts';
import { homedir, hostname, networkInterfaces, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { existsSync } from 'node:fs';
import { loadOrCreateConfig, saveConfig } from './config.ts';
import { installLog } from './log.ts';
import { BROWSER_IDS, createBrowserChoice, findBrowsers, profileDir } from './browsers.ts';
import { pairingPayload, pickLanAddress, waitForAddress } from './network.ts';
import { isRabtixRunning } from './running.ts';
import { createPowerWatch } from './powerWatch.ts';
import { createStartup, fakeStartup } from './startup.ts';
import { startServer } from './server.ts';
import { statusOf } from './watchers.ts';
import type { Reading } from './collect.ts';
import { createUiApi, type UiApi } from './ui/api.ts';
import { createNotices, createReceived } from './ui/files.ts';
import { createOutbox } from './outbox.ts';
import { createPhoto } from './look.ts';
import { createPicker, runSta } from './pick.ts';
import { createLinkOpener } from './openLink.ts';
import { createRecentCopies, type CopySource } from './recentCopies.ts';
import { askToShow, startUiServer, type UiServer } from './ui/server.ts';
import { createCollector } from './collect.ts';
import { createDispatcher, fakeControls } from './controls.ts';
import { createFakeClipboard } from './clipboard.ts';
import { createFakeMedia, fakeLyrics } from './fakeMedia.ts';
import { CLIP_DIR, windowsBackend } from './windows.ts';
import { nodeClipFiles } from './clipFiles.ts';
import { closeBrowser, closeOwnBrowser, connectBrowser, portBusy } from './chrome.ts';
import { fakeYouTube } from './fakeYouTube.ts';
import { createYouTube, type YouTube } from './youtube.ts';
import { createOwnVideo } from './ownVideo.ts';
import { createTasks, fakeTaskSource } from './tasks.ts';
import { createHidden, fakeHiddenDeps } from './hidden.ts';
import { windowsHiddenDeps } from './windowsHidden.ts';
import { createApps, fakeAppSource } from './apps.ts';
import { createMixer, fakeMixerSource } from './mixer.ts';
import { createInput, fakeInputSink, loggingSink } from './input.ts';
import { installShutdownRelease } from './shutdown.ts';
import { createPower, fakePowerSource } from './power.ts';
import { runPowerShell, windowsAppSource } from './windowsApps.ts';
import { createToPhone, createXfer } from './xfer.ts';
import { createPhoneLink } from './phoneLink.ts';
import { createScreen, fakeScreenSource } from './screen.ts';
import { windowsScreenSource } from './windowsScreen.ts';
import { nodeFileStore } from './nodeFileStore.ts';
import { createHistory, fileHistoryStore } from './history.ts';
import { createRecorder } from './recorder.ts';
import { createAlerts } from './alerts.ts';
import { fileAlertStore } from './alertStore.ts';
import { fakeHistory, fakeLhm, fakeStats } from './fakeStats.ts';
import type { ServerMsg } from './protocol.ts';
import { createTray, type Tray } from './tray.ts';
import { createPanel } from './panel.ts';
import { createWindows, openWindow } from './ui/window.ts';
import { stamp } from './log.ts';

// One stray error must never take the whole agent down: log it in this window and keep serving.
process.on('uncaughtException', (e) => console.error(`${stamp()} unexpected error:`, e));
process.on('unhandledRejection', (e) => console.error(`${stamp()} unexpected error:`, e));

const agentDir = dirname(fileURLToPath(import.meta.url)) + '/..';
// --startup: started by Windows at sign-in (see startup.ts), so files and the network may not be there yet, and nothing pops up.
const atStartup = process.argv.includes('--startup');
let config: ReturnType<typeof loadOrCreateConfig>;
// --quiet: started by Rabtix.exe, with no console: nobody would see the QR code or the pairing code.
const quiet = process.argv.includes('--quiet');
let ui: UiServer | null = null;
const log = installLog(agentDir, { secrets: () => [config?.token, config?.pairSecret, config?.away?.secret, ...(config?.phones.map((p) => p.key) ?? []), ui?.key].filter((v): v is string => !!v) });
try { config = loadOrCreateConfig(agentDir, { patient: atStartup }); } catch (e) { log.fatal((e as Error).message); process.exit(1); }
const { token, port } = config;
const keys = createKeyring(config, () => saveConfig(agentDir, config));
const ip = atStartup ? await waitForAddress({ interfaces: networkInterfaces }) : pickLanAddress(networkInterfaces());
if (!ip) { log.fatal('No network connection found. Connect to Wi-Fi and start Rabtix again.'); process.exit(1); }

let version = '0.0.0';
try { version = JSON.parse(readFileSync(dirname(fileURLToPath(import.meta.url)) + '/../package.json', 'utf8')).version || version; } catch { /* keep 0.0.0 */ }
const info = { name: hostname(), version };

let push: (m: ServerMsg) => void = () => {};
let quit: () => void = () => process.exit(0);
let uiApi: UiApi;
let tray: Tray | null = null;
const windows = createWindows({
  open: (page) => {
    if (ui && !process.env.NO_BROWSER) openWindow(findBrowsers(existsSync, process.env), page ? `${ui.url}/${page}` : ui.url, agentDir);
  },
  onGone: () => { // said once, ever
    if (config.windowHintShown || !tray?.balloon('Rabtix is still running beside the clock.')) return;
    config.windowHintShown = true;
    try { saveConfig(agentDir, config); } catch { /* said again next time */ }
  },
});
const showWindow = (page?: string) => { if (ui) void windows.show(page); };

// FAKE: stand-ins for Windows' file windows and for a clipboard that gets a few things copied to it.
function fakePicker() {
  const dir = () => mkdtempSync(join(tmpdir(), 'dashy-fake-pick-'));
  return {
    async files() {
      const at = dir();
      return [['Holiday notes.txt', 'Made-up notes.\n'.repeat(1000)], ['Budget.csv', 'a,b\n1,2\n']].map(([name, text]) => {
        writeFileSync(join(at, name), text);
        return join(at, name);
      });
    },
    folder: async () => dir(),
  };
}
function fakeCopies(): CopySource {
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const made = [
    { kind: 'text', text: 'Milk, eggs and bread' }, { kind: 'text', text: 'https://example.com/recipes' },
    { kind: 'image', png: Buffer.from(picture, 'base64'), preview: `data:image/png;base64,${picture}` },
  ] as const;
  let seq = 0;
  return { seq: async () => (seq = Math.min(seq + 1, made.length + 1)), peek: async () => made[seq - 2] ?? { kind: 'none' }, put: async () => { console.log('[fake] copied again'); } };
}
let server: Awaited<ReturnType<typeof startServer>>;
// off until turned on in the window
const away = createAway({ config, save: (c) => saveConfig(agentDir, c), keys, adopt: (s) => server.adopt(s) });
let showInTerminal: () => Promise<void> = async () => {}; // set once the pairing code can be shown
let saveHistory: () => Promise<void> = async () => {}; // a second launch that never gets the port must not write
let saveAlerts: () => Promise<void> = async () => {};
let alertSent: Promise<void> = Promise.resolve(); // the latest alert on its way to the watching phones
try {
  const real = process.platform === 'win32' && !process.env.FAKE;
if (!real) console.warn('Controls are simulated on this machine (not Windows, or FAKE=1).');
const choice = createBrowserChoice({
  find: () => findBrowsers(existsSync, process.env), saved: () => config.browser,
  save: (id) => { const was = config.browser; config.browser = id; try { saveConfig(agentDir, config); } catch (e) { config.browser = was; throw e; } },
  closeBrowser: () => closeBrowser(), portBusy: () => portBusy(),
  connectBrowser: (exe, dir, launch) => connectBrowser(exe, dir, launch), agentDir,
});
// youtube is made further down; nothing reads the media before then
const win = real ? windowsBackend(createOwnVideo((): Promise<{ title: string } | null> => youtube.state())) : null;
const fake = createFakeMedia();
const fakeClip = createFakeClipboard();
const tasks = createTasks({ source: win ? win.tasks : fakeTaskSource() });
const apps = createApps({ source: win ? windowsAppSource() : fakeAppSource() });
const mixer = createMixer({ source: win ? win.mixer : fakeMixerSource() });
const power = createPower({ source: win ? win.power : fakePowerSource() });
const inputWin = win?.input;
const fakeSink = fakeInputSink();
const input = createInput({ sink: inputWin ?? (process.env.FAKE && process.env.DASHY_FAKE_INPUT_LOG ? loggingSink(fakeSink, process.env.DASHY_FAKE_INPUT_LOG) : fakeSink) });
const screen = createScreen({ source: win ? windowsScreenSource() : fakeScreenSource() });
const filesDir = real ? join(homedir(), 'Downloads', 'Rabtix') : (process.env.DASHY_FAKE_FILES_DIR || join(tmpdir(), 'dashy-fake-files'));
// The "To phone" folder stays in the usual place when another folder is picked for received files.
const fileStore = nodeFileStore({ dir: filesDir, outDir: join(filesDir, 'To phone') });
if (config.receivedDir) await fileStore.setDir(config.receivedDir, false);
const receivedDir = () => config.receivedDir ?? filesDir;
const received = createReceived({ dir: receivedDir, run: real ? runPowerShell : async () => { console.log('[fake] open or show a file'); return '{"ok":true}'; } });
const notices = createNotices({ balloon: (text, tag) => tray?.balloon(text, tag) ?? false, show: showWindow, watched: () => uiApi.watched(), received });
const openLink = real ? createLinkOpener({ run: runPowerShell }) : async () => { console.log('[fake] open a link'); };
const outbox = createOutbox(join(agentDir, 'outbox'));
const copies = createRecentCopies({ source: win ? win.copies : fakeCopies() });
const xfer = createXfer({ store: fileStore, room: () => fileStore.room(), push: (device, m) => server.toFiles(device, m), announce: (m) => phoneLink.announce(m) });
const phoneLink = createPhoneLink({ send: (conn, m) => server.sendTo(conn, m) });
xfer.onChange((t) => notices.offer(t));
xfer.onSaved((e) => notices.saved(e.names));
setInterval(() => { fileStore.cleanStale().catch(() => {}); }, 60_000).unref(); // cleanStale skips live transfers and parts younger than 10 min
process.on('exit', () => power.close());
// Ctrl+C / closing the window: let go of any held button or key, save the history and the alert state, and let a queued alert out
const release = installShutdownRelease(input, process, 1000, [() => saveHistory(), () => saveAlerts(), () => alertSent, () => { away.stop(); return xfer.close().then(() => outbox.clear()); }]);
// Quit ends everything Rabtix started: its window, the browser it opened for YouTube, the icon; then as above.
let quitting = false;
quit = () => {
  if (quitting) return;
  quitting = true;
  void (async () => {
    await windows.leave();
    await xfer.close(); // no unfinished part stays
    await outbox.clear();
    await closeOwnBrowser(BROWSER_IDS.map((id) => profileDir(agentDir, id)));
    powerWatch?.stop();
    await tray?.stop();
  })().catch(() => {}).finally(release);
};
// Windows' own sleep, shutdown and battery notices. Started once the port is ours.
const powerWatch = real ? createPowerWatch({
  onEvent: (e) => {
    alerts.event(e); // sends at once: there are only a second or two
    if (e !== 'resume') { void saveHistory(); void saveAlerts(); } // there may be no other chance
  },
}) : null;
const collector = createCollector({ ...(powerWatch ? { power: powerWatch.power } : {}), ...(win ? { net: win.net } : {}) });
const lhmAsIf = fakeLhm(process.env.FAKE_LHM); // only read with FAKE
const noCpuTemp = lhmAsIf !== 'ok';
// FAKE: an invented day, kept in memory so it never replaces a real history.json
const history = createHistory(process.env.FAKE
  ? { now: Date.now, load: () => ({ points: fakeHistory(Date.now(), noCpuTemp) }) }
  : { now: Date.now, ...fileHistoryStore(join(agentDir, 'history.json')) });
const topProgram = process.env.FAKE ? async () => 'chrome' : collector.topProgram;
// FAKE keeps nothing: the real file must not learn invented alerts
const alertStore = process.env.FAKE ? null : fileAlertStore(join(agentDir, 'alerts-state.json'));
const alerts = createAlerts({
  state: alertStore?.load(), saveState: alertStore?.save,
  settings: config.alerts, name: info.name, startId: Date.now(), topProgram,
  saveSettings: (s) => { const was = config.alerts; config.alerts = s; try { saveConfig(agentDir, config); } catch (e) { config.alerts = was; throw e; } },
});
// Programs with no window. FAKE keeps nothing, like the alerts.
const usageStore = process.env.FAKE ? undefined : fileAlertStore(join(agentDir, 'usage.json'), undefined, 512 * 1024);
const hidden = createHidden({ ...(win ? windowsHiddenDeps(win.sample) : fakeHiddenDeps()), store: usageStore, alert: (name, text) => alerts.hidden(name, text) });
let latest: Reading | null = null; // what watching phones are told
void apps.list().catch(() => {}); // warm the program list so the first Quick action after a restart isn't a cold scan
// One of each, shared by the phones and the window.
const youtube: YouTube = win ? createYouTube((launch) => choice.connect(launch), { choice, onAccount: (account, timedOut) => push({ type: 'ytAccount', account, timedOut }) }) : fakeYouTube({ onAccount: (account, timedOut) => push({ type: 'ytAccount', account, timedOut }) });
const startup = win ? createStartup({ run: runPowerShell, folder: resolve(agentDir, '..') }) : process.env.FAKE ? fakeStartup() : undefined;
server = await startServer({
  port, keys, info, input, xfer, phoneLink,
  away: {
    info: () => away.info(),
    ask: () => !!config.away?.ask,
    asked: () => { tray?.balloon('A phone away from home wants to use the screen or touchpad. Answer in Rabtix.'); showWindow(); },
  },
  // the code is good for one phone: say that one has used it, and show the next
  onPhoneAdded: () => {
    away.refresh(); // it may come from away from now on
    tray?.balloon('A phone was added to Rabtix. Not yours? Open Settings, Phones and make a new code.');
    console.log(`${stamp()} A new phone was added.`);
    void showInTerminal();
  },
  onOldPhone: () => { tray?.balloon('Update Rabtix on your phone, then scan the code again.'); console.warn(`${stamp()} An older Rabtix app tried to connect. Update it on the phone, then scan the code again.`); },
  watch: { missed: (since) => alerts.missed(since), status: () => statusOf(latest, Date.now()) },
  getStats: process.env.FAKE ? () => fakeStats(Date.now(), noCpuTemp) : collector.full,
  clipboard: win ? win.clipboard : fakeClip.source,
  clipFiles: win ? nodeClipFiles(CLIP_DIR) : fakeClip.files, // the server empties it at start
  dispatchFor: (clipboard) => createDispatcher(win ? win.controls : fakeControls(fake.control, fake.pick), {
    youtube,
    clipboard,
    tasks,
    hidden,
    apps,
    mixer,
    power,
    input,
    files: createToPhone(fileStore),
    room: () => fileStore.room(),
    openLink: async (url) => { await openLink(url); notices.opened(url); },
    sent: phoneLink,
    screen,
    history,
    alerts,
    sensors: process.env.FAKE ? async () => ({ lhm: lhmAsIf }) : collector.sensors,
    startup,
  }),
  media: win ? win.media : fake.source,
  lyrics: win ? undefined : async (t) => fakeLyrics(t),
});
push = (m) => server.broadcast(m);
away.start();
alerts.onAlert((a) => { alertSent = server.alert(a); });
console.log(`Received files go to: ${receivedDir()}`);
// The widget is told on every change of "connected".
let connected = false;
const isConnected = () => server.phones() + phoneLink.count('').watchers > 0;
const showWidget = () => {
  connected = isConnected();
  tray?.widget?.({ on: !!config.widget?.on, x: config.widget?.x, y: config.widget?.y, connected });
};
setInterval(() => { if (isConnected() !== connected) showWidget(); }, 1000).unref();
const saveWidget = (part: { on?: boolean; x?: number; y?: number }) => {
  config.widget = { on: false, ...config.widget, ...part };
  try { saveConfig(agentDir, config); } catch { /* kept until Rabtix stops */ }
};
uiApi = createUiApi({
  ...info, ip, config, save: (c) => saveConfig(agentDir, c), keys, rekey: () => { server.rekey(); away.refresh(); },
  away: { status: away.status, set: away.set, asking: () => server.asking(), answer: (id, allow) => server.answer(id, allow) },
  phones: () => server.phones(), phoneName: () => server.phoneName(), reading: () => latest, history, alerts, youtube, startup,
  media: win ? win.media : fake.source,
  files: received,
  xfer, link: phoneLink, outbox, store: fileStore, usualDir: filesDir, copies, photo: createPhoto(agentDir),
  picker: real ? createPicker({ run: runSta }) : fakePicker(), widget: showWidget,
  logFile: join(agentDir, 'rabtix.log'), show: () => showWindow(), window: windows, quit: () => quit(),
});
// Record only as the agent that owns the port.
const recorder = createRecorder({
  light: process.env.FAKE ? async () => {
    const s = fakeStats(Date.now(), noCpuTemp);
    return { t: s.ts, cpu: s.cpu.load, cpuTemp: s.cpu.temp, gpu: s.gpu!.load, gpuTemp: s.gpu!.temp, ram: Math.round((s.ram.used / s.ram.total) * 100), battery: { percent: s.battery!.percent, plugged: true } };
  } : collector.light,
  topProgram,
  phones: () => server.phones(),
});
recorder.onReading((r) => { latest = r; });
recorder.onReading((r, top) => history.add(r, top));
recorder.onReading((r, top) => alerts.reading(r, top));
if (powerWatch) {
  process.on('exit', () => powerWatch.stop());
  powerWatch.start();
}
recorder.start();
hidden.start(); // only as the agent that owns the port
// The icon beside the clock. Only now that this agent owns the port.
const exe = join(resolve(agentDir, '..'), 'Rabtix.exe'), trayIcon = join(agentDir, 'src', 'tray.ico');
const panel = createPanel({ api: uiApi, send: (line) => tray?.panel?.(line) ?? false, show: showWindow, say: (text) => { tray?.balloon(text); }, secret: () => [config.token, config.pairSecret, config.away?.secret ?? ''] });
tray = real ? createTray({
  // its own file, not Rabtix.exe's: Windows can't replace the .exe in an update while Rabtix runs, and the old icon would stay
  icon: existsSync(trayIcon) ? trayIcon : existsSync(exe) ? exe : process.execPath,
  onCommand: (c) => (c === 'quit' ? quit() : showWindow(c === 'pair' ? 'phones' : undefined)),
  onBalloon: (tag) => void notices.click(tag).catch(() => {}),
  onPanel: (e) => {
    if (e.kind === 'action') panel.action(e.action, e.id);
    else if (e.kind === 'open') panel.opened();
    else if (e.kind === 'closed') panel.closed();
    else panel.once();
  },
  onWidget: (e) => {
    if (e.kind === 'open') showWindow();
    else saveWidget(e.kind === 'moved' ? { x: e.x, y: e.y } : { on: false });
  },
}) : { // simulated; what a balloon says is not logged: it holds file names
  start() {}, stop: async () => {},
  balloon: (_text, tag) => { console.log(`[tray] balloon ${tag ?? ''}`); return true; },
  widget: (w) => console.log(`[tray] widget ${w.on ? 'on' : 'off'} ${w.connected ? 'connected' : 'alone'}`),
};
tray.start();
showWidget();
saveHistory = () => history.flush();
saveAlerts = async () => { await alertStore?.flush(); await usageStore?.flush(); };
setInterval(() => void history.flush(), 600_000).unref();
// Only now that this agent owns the port: a second launch must not delete the first agent's in-flight parts.
outbox.clear().catch(() => {}); // copies left by an earlier run
copies.set(config.recentCopies === true);
// A Start-with-Windows shortcut from an older version starts the .bat: point it at Rabtix.exe.
if (real) void createStartup({ run: runPowerShell, folder: resolve(agentDir, '..') }).refresh().catch(() => {});
fileStore.cleanStale().catch((e) => console.warn(`${stamp()} could not clean old partial files: ${(e as Error).message}`)); // never fatal
} catch (e) {
  // Rabtix is already open: bring its window up. Started by Windows, there is nothing to say or show.
  if ((e as Error).message === 'PORT_IN_USE' && await isRabtixRunning(port, token)) {
    if (atStartup || await askToShow(agentDir)) process.exit(0);
    // The running copy can't show itself (an older version, say): say so, or double-clicking seems to do nothing.
    log.fatal('Rabtix is already running, maybe an older version. Close it, then start Rabtix again.');
    process.exit(1);
  }
  log.fatal((e as Error).message === 'PORT_IN_USE'
    ? `Port ${port} is already in use — is the agent already running?`
    : (e as Error).message);
  process.exit(1);
}
// Written past the console, which also goes to rabtix.log: the code's picture there would be a copy of the secret.
showInTerminal = async () => {
  if (quiet) return;
  const payload = pairingPayload(ip, port, config.pairSecret);
  process.stdout.write(`${await QRCode.toString(payload, { type: 'terminal', small: true })}\nPairing code (scan the QR or paste this in the app):\n${payload}\n`);
};
await showInTerminal();
ui = await startUiServer({ agentDir, api: uiApi });
if (!ui) console.error("Rabtix's window could not be started.");
if (!atStartup) showWindow();
