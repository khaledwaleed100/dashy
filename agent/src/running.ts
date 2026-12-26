import { WebSocket } from 'ws';
import { initiate, type Session } from './noise.ts';
import { localKey } from './phones.ts';
import { createJoiner, helloFrame, prologue, records } from './secure.ts';

// Is it Rabtix that holds our port? Asked as a watcher, so it does not count as a phone there.
export function isRabtixRunning(port: number, token: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    let limit: NodeJS.Timeout | undefined;
    const done = (yes: boolean) => { clearTimeout(limit); resolve(yes); ws.terminate(); };
    limit = setTimeout(() => done(false), timeoutMs);
    const hand = initiate(localKey(token), { prologue: prologue('local') });
    const join = createJoiner(100_000);
    let session: Session | null = null;
    ws.on('open', () => ws.send(helloFrame('local', hand.message)));
    ws.on('message', (data: Buffer) => {
      try {
        if (!session) {
          const s = session = hand.finish(data);
          for (const part of records(Buffer.from(JSON.stringify({ type: 'hello', role: 'watch' })))) ws.send(s.seal(part));
          return;
        }
        const whole = join(session.open(data));
        if (whole) done(whole.toString().includes('"type":"ready"'));
      } catch { done(false); } // something else answers on our port
    });
    ws.on('close', (code) => done(code === 1013)); // every watch place taken: still Rabtix
    ws.on('error', () => done(false));
  });
}
