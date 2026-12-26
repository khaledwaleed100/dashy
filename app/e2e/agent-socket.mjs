// How the checks talk to the laptop program: the same handshake and records as a phone, using the program's own code.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function agentTools(agentDir) {
  const load = (f) => import(pathToFileURL(join(agentDir, 'src', f)).href);
  const [{ initiate, respond }, { createJoiner, helloFrame, parseHello, prologue, records }] = await Promise.all([load('noise.ts'), load('secure.ts')]);
  const WebSocket = createRequire(join(agentDir, 'package.json'))('ws');

  let phone = null; // the pairing enrol() made, whose key bridge() needs

  async function connect(port, id, psk, onText = null, onClose = () => {}) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const hand = initiate(psk, { prologue: prologue(id) });
    const join_ = createJoiner(20_000_000);
    const listeners = new Set();
    let session = null;
    await new Promise((res, rej) => {
      ws.on('open', () => ws.send(helloFrame(id, hand.message)));
      ws.on('error', rej);
      ws.on('close', () => { rej(new Error('the laptop program refused the check')); onClose(); });
      ws.on('message', (frame) => {
        if (!session) { session = hand.finish(frame); return res(); }
        const whole = join_(session.open(frame));
        if (!whole) return;
        onText?.(String(whole));
        for (const f of listeners) f(JSON.parse(String(whole)));
      });
    });
    return {
      send: (m) => records(Buffer.from(typeof m === 'string' ? m : JSON.stringify(m))).forEach((r) => ws.send(session.seal(r))),
      // resolves with the first message that fits
      next: (fits, what) => new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error(`${what} got no reply`)), 8000);
        const f = (m) => { if (fits(m)) { clearTimeout(t); listeners.delete(f); res(m); } };
        listeners.add(f);
      }),
      close: () => ws.close(),
    };
  }

  return {
    // the key for programs on the laptop itself
    local: (port, token) => connect(port, 'local', createHash('sha256').update(`dashy local${token}`).digest()),
    // join as a new phone and get its own key: what the app under test is then given as its saved pairing
    async enrol(port, secret) {
      const c = await connect(port, 'pair', Buffer.from(secret, 'hex'));
      const key = c.next((m) => m.type === 'key', 'signing up a phone');
      c.send({ type: 'hello', can: ['key'] });
      const { id, key: own } = await key;
      c.close();
      phone = { id, key: own };
      return JSON.stringify({ url: `ws://127.0.0.1:${port}`, id, key: own });
    },
    // For a check that reads or changes what the app and the laptop say: stands between them, decrypted on both sides.
    // `ws` and `server` look like Playwright's two ends of a routed socket, in plain strings.
    bridge(route) {
      const join_ = createJoiner(20_000_000), waiting = [];
      let session = null, laptop = null, fromPage = () => {}, fromLaptop = () => {};
      const ws = {
        send: (text) => records(Buffer.from(text)).forEach((r) => route.send(session.seal(r))),
        onMessage: (f) => { fromPage = f; },
      };
      const server = { send: (text) => (laptop ? laptop.send(text) : waiting.push(text)), onMessage: (f) => { fromLaptop = f; } };
      route.onMessage((frame) => {
        if (!session) {
          const hello = parseHello(frame);
          const made = respond(Buffer.from(phone.key, 'hex'), hello.message, { prologue: prologue(hello.id) });
          session = made.session;
          route.send(made.message);
          connect(new URL(route.url()).port, phone.id, Buffer.from(phone.key, 'hex'), (text) => fromLaptop(text), () => route.close())
            .then((c) => { laptop = c; waiting.splice(0).forEach(c.send); }, () => route.close());
          return;
        }
        const whole = join_(session.open(frame));
        if (whole) fromPage(String(whole));
      });
      route.onClose(() => laptop?.close());
      return { ws, server };
    },
  };
}
