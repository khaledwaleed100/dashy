import { WebSocketServer, WebSocket } from 'ws';
import { respond, type Session } from './noise.ts';
import { createJoiner, parseHello, prologue, records } from './secure.ts';
import { allowed } from './away/policy.ts';
import type { RelayedSocket } from './away/virtualSocket.ts';
import type { Keyring } from './phones.ts';
import { fakeStats } from './fakeStats.ts';
import { createClipboardHub, memoryClipFiles, noClipboard, type ClipboardHub, type ClipFiles, type ClipSource } from './clipboard.ts';
import { createDispatcher, fakeControls } from './controls.ts';
import type { InputHub } from './input.ts';
import { createLiveness } from './liveness.ts';
import { createLyricsFetcher } from './lyrics.ts';
import type { PhoneLink } from './phoneLink.ts';
import type { Xfer } from './xfer.ts';
import { createMediaHub, noMedia, type MediaSource } from './mediaHub.ts';
import { parseClientMsg, type Alert, type Cmd, type CmdArgs, type Lyrics, type NowPlaying, type ServerMsg, type Stats } from './protocol.ts';
import { createWatchers, statusOf, type WatchOpts } from './watchers.ts';
import { stamp } from './log.ts';

export const isLoopback = (address: string | undefined) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

export type ServerOpts = { port: number; info?: { name: string; version: string }; keys: Keyring; onOldPhone?: () => void; onPhoneAdded?: () => void; intervalMs?: number; helloTimeoutMs?: number; getStats?: () => Promise<Stats> | Stats; dispatch?: (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; media?: MediaSource; lyrics?: (t: NowPlaying) => Promise<Lyrics | null>; clipboard?: ClipSource; clipFiles?: ClipFiles; clipReadTimeoutMs?: number; timeouts?: { normalMs?: number; slowMs?: number; perCommandMs?: Partial<Record<Cmd, number>> }; dispatchFor?: (clipboard: ClipboardHub) => (cmd: Cmd, args?: CmdArgs) => Promise<unknown>; input?: InputHub; heartbeat?: { pingMs?: number; deadMs?: number }; watch?: WatchOpts; xfer?: Xfer; phoneLink?: PhoneLink; filesHeartbeat?: { pingMs?: number; deadMs?: number };
  away?: { info(): { url: string; room: string } | null; ask(): boolean; asked?(): void }; awayDeadMs?: number };

const SLOW_COMMANDS = new Set<Cmd>(['pc.boost']); // trimming every app's memory takes many seconds on a real laptop
// Commands with their own limit. Each is shorter than what the phone waits (setBrowser 15 s, signin 20 s, clip.get 30 s, tasks.info 45 s, tasks.scan 150 s), so the laptop's own message always arrives first.
export const COMMAND_TIMEOUTS_MS: Partial<Record<Cmd, number>> = { 'yt.setBrowser': 12_000, 'yt.signin': 15_000, 'clip.get': 25_000, 'apps.list': 15_000, 'apps.icons': 15_000, 'apps.open': 15_000, 'screen.list': 10_000, 'screen.peek': 10_000, 'link.open': 12_000,
  'tasks.info': 36_000, 'tasks.scan': 130_000 }; // longer than their scripts may take (windowsHidden.ts)
// Start with Windows runs a PowerShell that compiles a little C#: slow on a busy laptop.
const STARTUP_TIMEOUTS_MS: Partial<Record<Cmd, number>> = { 'startup.get': 12_000, 'startup.set': 12_000 };
const MAX_AUTHED_MESSAGE = 16_000_000; // clipboard pictures; before login only 4 KB is accepted
const MAX_FRAME = 70_000; // one encrypted record
const MAX_UNSIGNED = 32, MAX_UNSIGNED_EACH = 8; // connections not signed in yet, in all and from one address
const QR_LIMIT = 10_000; // how long a connection made with the QR code's secret lasts
const OLD_PHONE_EVERY = 60_000; // one notice a minute about an app that needs updating
const FEATURES = ['watch', 'history', 'alerts', 'xfer', 'link', 'sent', 'ring', 'discord', 'hidden', 'follow'];
const AWAY_FEATURES = ['history', 'link', 'sent', 'follow'];
// Away: data is the phone's, and the relay's free amount, so less of both. Control is asked about for an hour at a time.
const AWAY_STATS_EVERY = 3, ALLOW_FOR = 60 * 60_000, REFUSE_FOR = 5 * 60_000, ASK_FOR = 30_000;
const HOME_ONLY = 'That works at home only.', ASKING = 'Allow it on your laptop first: Rabtix is asking there.', SAID_NO = 'The laptop said no.';
// A phone's "files" connections: its background service moving file bytes. They hear no stats and are not phones.
const MAX_FILE_SOCKETS = 4, MAX_FILE_MESSAGE = 400_000;
const fileLimit = (cmd: Cmd) => (cmd === 'xfer.end' ? 60_000 : 30_000);

export function startServer(o: ServerOpts): Promise<{ port: number; close(): Promise<void>; phones(): number; phoneName(): string; broadcast(m: ServerMsg): void; alert(a: Alert): Promise<void>; rekey(): void; toFiles(device: string, m: ServerMsg): void; sendTo(conn: unknown, m: ServerMsg): void; adopt(socket: RelayedSocket): void; asking(): { id: string; name: string } | null; answer(id: string, allow: boolean): void }> {
  const { intervalMs = 1000, helloTimeoutMs = 3000, getStats = fakeStats, media = noMedia, lyrics = createLyricsFetcher(), clipboard = noClipboard } = o;
  const { normalMs = 5000, slowMs = 35_000, perCommandMs = COMMAND_TIMEOUTS_MS } = o.timeouts ?? {};
  const { pingMs = 2000, deadMs = 5000 } = o.heartbeat ?? {}; // a phone whose Wi-Fi died is noticed within deadMs (a browser answers pings by itself)
  const limitFor = (cmd: Cmd) => perCommandMs[cmd] ?? STARTUP_TIMEOUTS_MS[cmd] ?? (SLOW_COMMANDS.has(cmd) ? slowMs : normalMs);
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: o.port, maxPayload: MAX_FRAME });
    const authed = new Set<WebSocket>();
    const names = new WeakMap<WebSocket, string>(); // what each phone calls itself
    const live = createLiveness(deadMs); // answered a ping, sent something, or bytes are still arriving
    const awayLive = createLiveness(o.awayDeadMs ?? 10_000); // a phone on mobile data: only what it says counts
    const away = new Set<WebSocket>(); // the connections that came through the relay
    const sockets = new Set<WebSocket>(); // every connection, of both kinds
    const lifeOf = (ws: WebSocket) => (away.has(ws) ? awayLive : live);
    const control = new Map<string, { allow: boolean; until: number }>(); // what the laptop answered, by phone
    let question: { id: string; name: string; until: number } | null = null;
    const asking = () => { if (question && Date.now() > question.until) question = null; return question && { id: question.id, name: question.name }; };
    // null: go ahead. Otherwise what to tell the phone.
    const mayControl = (id: string, name: string): string | null => {
      if (!o.away?.ask()) return null;
      const said = control.get(id);
      if (said && Date.now() < said.until) return said.allow ? null : SAID_NO;
      if (!asking()) { question = { id, name, until: Date.now() + ASK_FOR }; o.away.asked?.(); }
      return ASKING;
    };
    const sockOf = (ws: WebSocket) => (ws as unknown as { _socket?: { bytesRead?: number; bytesWritten?: number } })._socket;
    const bytesOf = (ws: WebSocket): number => sockOf(ws)?.bytesRead ?? 0;
    const writtenOf = (ws: WebSocket): number => sockOf(ws)?.bytesWritten ?? 0;
    const held = new Map<WebSocket, Set<string>>(); // mouse buttons each signed-in socket pressed and has not let go
    const releaseInput = () => { held.clear(); Promise.resolve().then(() => o.input!.release()).catch((e) => console.warn(`${stamp()} input release failed: ${(e as Error).message}`)); };
    // Every message to a phone goes through ONE queue per socket, so frames never interleave. A message over FRAGMENT bytes is sent as
    // fragments, each from the previous one's send callback: pings and pongs travel between fragments (a healthy phone on a slow link
    // answers while a 16 MB clipboard picture is still arriving) and the liveness counters advance per fragment.
    // Trade-off: stats / now-playing messages wait behind a big reply instead of overtaking it. A socket that closes drops the rest of its queue.
    const sessions = new WeakMap<WebSocket, Session>(); // set by the handshake; nothing is sent without one
    const MAX_QUEUED = 64_000_000; // a phone that never reads must not make the agent hold gigabytes: past this it is dropped (its close releases held buttons)
    type Queued = { buf: Buffer; done?: () => void }; // done: handed to the network, or given up on
    const outq = new WeakMap<WebSocket, { q: Queued[]; busy: boolean; bytes: number }>();
    const send = (ws: WebSocket, m: ServerMsg, done?: () => void) => {
      if (ws.readyState !== WebSocket.OPEN) return done?.();
      let st = outq.get(ws);
      if (!st) outq.set(ws, st = { q: [], busy: false, bytes: 0 });
      const buf = Buffer.from(JSON.stringify(m));
      st.q.push({ buf, done }); st.bytes += buf.length;
      const discard = () => { st.q.splice(0).forEach((x) => x.done?.()); st.bytes = 0; };
      if (st.bytes > MAX_QUEUED) { discard(); ws.terminate(); return; }
      if (st.busy) return;
      st.busy = true;
      const stop = (x?: Queued) => { x?.done?.(); discard(); st.busy = false; };
      const pump = (x?: Queued, parts?: Buffer[], i = 0): void => {
        if (!x) { x = st.q.shift(); if (x) st.bytes -= x.buf.length; }
        const session = sessions.get(ws);
        if (!x || !session || ws.readyState !== WebSocket.OPEN) return stop(x);
        const it = x, all = parts ?? records(it.buf), last = i === all.length - 1;
        try {
          // sealed as it goes out: the records are numbered in the order they are sent
          ws.send(session.seal(all[i]), (err) => { if (err) return stop(it); if (!last) return pump(it, all, i + 1); it.done?.(); pump(); });
        } catch { stop(it); }
      };
      pump();
    };

    const filers = new Map<string, WebSocket>(); // by device
    const fileLive = createLiveness(o.filesHeartbeat?.deadMs ?? 20_000);
    const fileBeat = setInterval(() => {
      for (const ws of filers.values()) {
        if (!fileLive.alive(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount)) { ws.terminate(); continue; }
        try { ws.ping(); } catch { /* socket already going away */ }
      }
    }, o.filesHeartbeat?.pingMs ?? 5000);
    fileBeat.unref();
    const dropFiler = (device: string, ws: WebSocket) => {
      if (filers.get(device) !== ws) return;
      filers.delete(device); fileLive.remove(ws);
      o.xfer?.connected(device, false);
    };
    const fileCommand = async (ws: WebSocket, device: string, phone: string, raw: string) => {
      const msg = parseClientMsg(raw, MAX_FILE_MESSAGE);
      if (msg?.type !== 'cmd') return;
      try {
        let work: Promise<unknown>;
        if (msg.cmd === 'ring.found') { o.phoneLink?.found(msg.args?.id); work = Promise.resolve({}); }
        else if (msg.cmd.startsWith('xfer.') && msg.cmd !== 'xfer.room') work = o.xfer!.handle(device, phone, msg.cmd, msg.args); // queued before any await: chunks stay in order
        else throw new Error("That isn't allowed here.");
        let limit: NodeJS.Timeout | undefined;
        const result = await Promise.race([work, new Promise<never>((_, rej) => { limit = setTimeout(() => rej(new Error('The laptop took too long to respond.')), fileLimit(msg.cmd)); limit.unref(); })]).finally(() => clearTimeout(limit));
        send(ws, { type: 'result', id: msg.id, ok: true, data: result });
      } catch (e) {
        console.error(`${stamp()} ${msg.cmd} failed: ${(e as Error).message}`);
        send(ws, { type: 'result', id: msg.id, ok: false, error: (e as Error).message });
      }
    };

    const watchers = createWatchers({ missed: () => [], status: () => statusOf(null, 0), ...o.watch, send, bytesOf });

    // what everyone signed in hears; from away, clipboard pictures stay home
    const textOnly = (m: ServerMsg): ServerMsg | null => (m.type === 'clipList' ? { ...m, items: m.items.filter((i) => i.kind === 'text') } : m.type === 'clipAdd' && m.item.kind !== 'text' ? null : m);
    const deliver = (ws: WebSocket, m: ServerMsg) => { const out = away.has(ws) ? textOnly(m) : m; if (out) send(ws, out); };
    const everyone = (m: ServerMsg) => authed.forEach((ws) => deliver(ws, m));
    const hub = createMediaHub({ source: media, lyrics, emit: everyone });
    const clipFiles = o.clipFiles ?? memoryClipFiles().files; // picture files; in memory unless the laptop provides a temp folder
    const clip = createClipboardHub({ source: clipboard, files: clipFiles, emit: everyone, readTimeoutMs: o.clipReadTimeoutMs, log: (m) => console.warn(`${stamp()} ${m}`) });
    const dispatch = o.dispatchFor ? o.dispatchFor(clip) : (o.dispatch ?? createDispatcher(fakeControls(), { clipboard: clip, input: o.input }));
    let clipBusy = false;
    const clipTick = setInterval(async () => {
      if (clipBusy || authed.size === 0) return;
      clipBusy = true;
      try { await clip.poll(); } catch { /* clipboard locked by another app: retried next second */ } finally { clipBusy = false; }
    }, intervalMs);

    let mediaBusy = false;
    const mediaTick = setInterval(async () => {
      if (mediaBusy || authed.size === 0) return;
      mediaBusy = true;
      try { await hub.poll(); } finally { mediaBusy = false; }
    }, intervalMs);

    let busy = false, ticks = 0; // skip a tick rather than pile up if a reading is slow
    const tick = setInterval(async () => {
      if (busy || authed.size === 0) return;
      busy = true;
      try {
        const m: ServerMsg = { type: 'stats', ...(await getStats()) };
        const alsoAway = ticks++ % AWAY_STATS_EVERY === 0;
        authed.forEach((ws) => { if (alsoAway || !away.has(ws)) send(ws, m); });
      } catch (e) {
        console.error('stats failed:', (e as Error).message);
      } finally {
        busy = false;
      }
    }, intervalMs);

    const beat = setInterval(() => {
      for (const ws of authed) {
        if (!lifeOf(ws).alive(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount)) { ws.terminate(); continue; } // its 'close' releases whatever it held
        try { ws.ping(); } catch { /* socket already going away */ }
      }
    }, pingMs);
    beat.unref();

    wss.on('error', (e: NodeJS.ErrnoException) => { clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick); clearInterval(beat); clearInterval(fileBeat); watchers.close(); reject(e.code === 'EADDRINUSE' ? new Error('PORT_IN_USE') : e); });
    const unsigned = new Map<WebSocket, string>(); // their addresses
    const keyIds = new Map<WebSocket, string>(); // which key each connection's handshake used
    let oldPhoneAt = -Infinity;
    // Keys replaced or dropped, and whatever still holds the old QR secret, must not stay connected.
    const cutStale = () => { for (const [ws, id] of keyIds) if (id === 'pair' || (id !== 'local' && !o.keys.psk(id))) ws.terminate(); };
    // One connection, however it got here: from this network, or relayed from away (which may do less).
    const accept = (ws: WebSocket, from: string, origin: string | undefined, isAway: boolean) => {
      sockets.add(ws);
      if (isAway) away.add(ws);
      ws.on('error', () => ws.terminate());
      if (unsigned.size >= MAX_UNSIGNED || [...unsigned.values()].filter((a) => a === from).length >= MAX_UNSIGNED_EACH) return ws.terminate();
      unsigned.set(ws, from);
      let turnedAway = false;
      // a close handshake the other side never answers would keep the socket for 30 s
      const refuse = (code: number, reason: string) => {
        if (turnedAway) return;
        turnedAway = true;
        ws.close(code, reason);
        setTimeout(() => ws.terminate(), 1000).unref();
      };
      const timer = setTimeout(() => refuse(1008, 'hello timeout'), helloTimeoutMs);
      let qrTimer: NodeJS.Timeout | undefined;
      let watching = false; // stays true once said, so a watcher turned away or replaced can't log in again as a phone
      let filer: { device: string; phone: string } | undefined; // the same: a "files" connection stays one
      ws.on('close', () => {
        clearTimeout(timer);
        clearTimeout(qrTimer);
        unsigned.delete(ws); keyIds.delete(ws);
        watchers.remove(ws);
        o.phoneLink?.leave(ws);
        if (filer) dropFiler(filer.device, ws);
        const was = authed.delete(ws);
        lifeOf(ws).remove(ws);
        sockets.delete(ws); away.delete(ws);
        const mine = held.get(ws); held.delete(ws);
        // the last phone left, or this one still held a button (its phone may already be reconnected on a new socket): nothing may stay held down
        if (was && o.input && (authed.size === 0 || (mine && mine.size > 0))) releaseInput();
      });
      ws.on('pong', () => { if (authed.has(ws)) lifeOf(ws).heard(ws); else if (filer) fileLive.heard(ws); else watchers.heard(ws); });
      ws.on('ping', () => { if (filer) fileLive.heard(ws); else watchers.heard(ws); });
      let key = ''; // the id the handshake was made with
      let welcomed = false;
      const join = createJoiner(() => (welcomed ? MAX_AUTHED_MESSAGE : 4096));
      // The first frame: which key, and the first handshake message. An old app starts with text instead.
      const handshake = (frame: Buffer, isBinary: boolean) => {
        if (!isBinary) {
          if (Date.now() - oldPhoneAt >= OLD_PHONE_EVERY) { oldPhoneAt = Date.now(); o.onOldPhone?.(); }
          return refuse(4001, 'update');
        }
        const hello = parseHello(frame);
        // the key for this computer: from this computer, and not from a web page open on it
        // away: only a phone's own key. No pairing, and no key for this computer, from out there.
        const mayUse = !!hello && (isAway ? hello.id !== 'pair' && hello.id !== 'local' : hello.id !== 'local' || (isLoopback(from) && !origin));
        const psk = hello && mayUse ? o.keys.psk(hello.id) : null;
        if (!hello || !psk) return refuse(1008, 'unauthorized');
        try {
          const { message, session } = respond(psk, hello.message, { prologue: prologue(hello.id, isAway) });
          key = hello.id;
          ws.send(message);
          sessions.set(ws, session);
          keyIds.set(ws, key);
        } catch { refuse(1008, 'unauthorized'); }
      };
      ws.on('message', async (frame: Buffer, isBinary) => {
        if (turnedAway) return;
        const session = sessions.get(ws);
        if (!session) return handshake(frame, isBinary);
        let data: Buffer | null;
        try {
          if (!isBinary) throw new Error('not encrypted');
          data = join(session.open(frame));
        } catch (e) { return refuse(welcomed && (e as Error).message === 'message too large' ? 1009 : 1008, 'unauthorized'); }
        if (!data) return;
        if (key === 'pair' && welcomed) return;
        if (watching) return watchers.message(ws);
        if (filer) {
          if (filers.get(filer.device) !== ws) return; // replaced or cut off
          fileLive.heard(ws);
          return fileCommand(ws, filer.device, filer.phone, data.toString());
        }
        const msg = parseClientMsg(data.toString(), welcomed ? MAX_AUTHED_MESSAGE : 4096);
        if (authed.has(ws)) {
          lifeOf(ws).heard(ws);
          if (msg?.type === 'in') {
            if (isAway && mayControl(key, names.get(ws) ?? '') !== null) return;
            if (data.toString().length > 4096) return;
            if (msg.k === 'btn') { let h = held.get(ws); if (!h) held.set(ws, h = new Set()); if (msg.down) h.add(msg.b); else h.delete(msg.b); }
            try { o.input?.fast(msg, ws); } catch { /* a bad move never hurts the connection */ }
            return;
          }
          if (msg?.type !== 'cmd') return;
          if (msg.cmd === 'input.release') held.clear(); // everything is let go, whichever phone pressed it
          if (isAway) {
            const may = allowed(msg.cmd, msg.args);
            const no = may === 'no' ? HOME_ONLY : may === 'control' ? mayControl(key, names.get(ws) ?? '') : null;
            if (no) return send(ws, { type: 'result', id: msg.id, ok: false, error: no });
          }
          try {
            const result = await Promise.race([
              dispatch(msg.cmd, msg.args),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('The laptop took too long to respond.')), limitFor(msg.cmd)).unref()),
            ]);
            send(ws, { type: 'result', id: msg.id, ok: true, data: result });
          } catch (e) {
            console.error(`${stamp()} ${msg.cmd} failed: ${(e as Error).message}`); // visible in the Rabtix window for troubleshooting
            send(ws, { type: 'result', id: msg.id, ok: false, error: (e as Error).message });
          }
          return;
        }
        // Decrypting it proves the phone holds the key (a copied first frame alone does not).
        if (msg?.type !== 'hello') return refuse(1008, 'unauthorized');
        // the key for this computer only asks whether Rabtix is here; the QR secret only gets a phone its own key
        if ((key === 'local' && msg.role !== 'watch') || (key === 'pair' && msg.role !== undefined) || (isAway && msg.role !== undefined)) return refuse(1008, 'unauthorized');
        clearTimeout(timer);
        unsigned.delete(ws);
        welcomed = true;
        let added = false;
        try { added = o.keys.signedIn(key); } catch (e) { console.warn(`${stamp()} could not save the phone's key: ${(e as Error).message}`); }
        if (added) { cutStale(); o.onPhoneAdded?.(); }
        const ready: ServerMsg = { type: 'ready', ...(o.info ? { name: o.info.name, version: o.info.version } : {}), ...(o.watch ? { features: isAway ? AWAY_FEATURES : FEATURES } : {}), ...(o.away && key !== 'pair' && key !== 'local' ? { away: o.away.info() } : {}) };
        const can = (msg.can ?? []).filter((c) => !isAway || c === 'link' || c === 'sent'); // files stay home
        if (key === 'pair') { // nothing else is heard or said on this connection
          qrTimer = setTimeout(() => ws.close(1000, 'done'), QR_LIMIT);
          if (!can.includes('key')) return send(ws, ready); // a test of the code
          try { return send(ws, { type: 'key', ...o.keys.enrol() }); } catch (e) {
            console.warn(`${stamp()} could not save the phone's key: ${(e as Error).message}`);
            return ws.close(1011, 'not saved');
          }
        }
        // what a phone that joins has not heard yet
        const enter = (kind: 'app' | 'watch') => {
          if (ws.readyState !== WebSocket.OPEN) return;
          o.phoneLink?.join(ws, { kind, can, device: msg.device, name: msg.name });
          if (can.includes('xfer')) o.xfer?.pending().forEach((m) => send(ws, m));
        };
        if (msg.role === 'watch') { watching = true; watchers.join(ws, ready, msg.since, msg.device); return enter('watch'); }
        if (msg.role === 'files') {
          const device = msg.device;
          if (!o.xfer || device === undefined) return ws.close(1008, 'unauthorized');
          const old = filers.get(device);
          if (old) { dropFiler(device, old); old.close(1000, 'replaced'); }
          if (filers.size >= MAX_FILE_SOCKETS) return ws.close(1013, 'too many');
          filer = { device, phone: msg.name ?? '' };
          filers.set(device, ws);
          fileLive.add(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount);
          o.xfer.connected(device, true);
          return send(ws, ready);
        }
        authed.add(ws);
        names.set(ws, msg.name ?? '');
        lifeOf(ws).add(ws, bytesOf(ws), writtenOf(ws), ws.bufferedAmount);
        send(ws, ready);
        hub.snapshot().forEach((m) => send(ws, m)); // late joiners get the current song at once
        deliver(ws, clip.snapshot());
        enter('app');
      });
    };
    wss.on('connection', (ws, req) => accept(ws, req.socket.remoteAddress ?? '', req.headers.origin, false));
    wss.on('listening', () => {
      // only once we own the port: a second agent that fails with PORT_IN_USE must not delete the running agent's pictures
      clipFiles.clearAll().catch((e) => console.error('clipboard clean-up failed:', (e as Error).message)); // pictures left from an earlier run
      resolve({
        port: (wss.address() as { port: number }).port,
        phones: () => authed.size,
        phoneName: () => (authed.size === 1 ? names.get([...authed][0]) ?? '' : ''), // '' when unknown or not just one
        broadcast: everyone,
        adopt: (socket: RelayedSocket) => accept(socket as unknown as WebSocket, 'away', undefined, true),
        asking,
        answer: (id: string, allow: boolean) => {
          if (question?.id !== id) return;
          question = null;
          control.set(id, { allow, until: Date.now() + (allow ? ALLOW_FOR : REFUSE_FOR) });
        },
        alert: (a: Alert) => watchers.alert(a), // to watchers only
        toFiles: (device: string, m: ServerMsg) => { const ws = filers.get(device); if (ws) send(ws, m); },
        sendTo: (conn: unknown, m: ServerMsg) => send(conn as WebSocket, m),
        // A new pairing code (the keys are already replaced): every phone and watcher is cut off at once.
        rekey: () => {
          for (const ws of sockets) { watchers.remove(ws); authed.delete(ws); o.phoneLink?.leave(ws); ws.terminate(); }
          control.clear(); question = null;
          // nothing offered or sent under the old code goes on
          for (const t of o.xfer?.list() ?? []) void o.xfer!.cancel(t.id);
          o.phoneLink?.clear();
          if (o.input) releaseInput();
        },
        close: () => new Promise<void>((r) => {
          clearInterval(tick); clearInterval(mediaTick); clearInterval(clipTick); clearInterval(beat); clearInterval(fileBeat);
          watchers.close();
          sockets.forEach((c) => c.terminate());
          wss.close(() => r());
        }),
      });
    });
  });
}
