// Recent copies: the last things copied on the laptop, kept in memory only. Off until it is turned on.
import { randomBytes } from 'node:crypto';

export type Peek = { kind: 'text'; text: string } | { kind: 'image'; png: Buffer; preview: string } | { kind: 'none' };
export type CopySource = { seq(): Promise<number>; peek(): Promise<Peek> }; // seq changes whenever anything is copied
export type Copy =
  | { id: string; at: number; kind: 'text'; text: string }
  | { id: string; at: number; kind: 'image'; png: Buffer; preview: string };

const MAX_ITEMS = 20, MAX_BYTES = 40 * 1024 * 1024, GIVE_UP_AFTER = 3;
const sizeOf = (c: Copy) => (c.kind === 'text' ? Buffer.byteLength(c.text) : c.png.length + c.preview.length);
const same = (c: Copy, p: Exclude<Peek, { kind: 'none' }>) =>
  c.kind === 'text' ? p.kind === 'text' && c.text === p.text : p.kind === 'image' && c.png.equals(p.png);

export function createRecentCopies(o: { source: CopySource; now?: () => number; everyMs?: number }) {
  const { source, now = Date.now, everyMs = 1000 } = o;
  let items: Copy[] = []; // newest first
  let timer: ReturnType<typeof setInterval> | undefined;

  const add = (p: Peek) => {
    if (p.kind === 'none' || (p.kind === 'text' && !p.text)) return;
    const old = items.find((c) => same(c, p));
    const item = old ? { ...old, at: now() } : ({ ...p, id: randomBytes(12).toString('hex'), at: now() } as Copy);
    let bytes = 0;
    items = [item, ...items.filter((c) => c !== old)].filter((c, i) => i < MAX_ITEMS && (bytes += sizeOf(c)) <= MAX_BYTES);
  };

  // One watch per turning-on: an answer that arrives after it was turned off belongs to nobody.
  const watch = () => {
    let last: number | null = null, busy = false, fails = 0, failSeq = 0;
    const mine: ReturnType<typeof setInterval> = setInterval(() => void look(), everyMs);
    mine.unref?.();
    const look = async () => {
      if (busy || (timer !== undefined && timer !== mine)) return;
      busy = true;
      let seq: number | null = null;
      try {
        seq = await source.seq();
        if (last === null || seq === last) { last = seq; return; } // the first look only notes what is already there
        const p = await source.peek();
        if (timer !== mine) return;
        add(p);
        last = seq;
      } catch {
        // tried again next time, but not forever: something Windows can't hand over is left
        if (seq === null) return;
        fails = failSeq === seq ? fails + 1 : 1;
        failSeq = seq;
        if (fails >= GIVE_UP_AFTER) last = seq;
      } finally { busy = false; }
    };
    timer = mine;
    void look();
  };

  return {
    set(on: boolean): void {
      if (on === (timer !== undefined)) return;
      if (on) return watch();
      clearInterval(timer);
      timer = undefined;
      items = [];
    },
    on: (): boolean => timer !== undefined,
    list: (): Copy[] => [...items],
    get: (id: string): Copy | null => items.find((c) => c.id === id) ?? null,
    remove(id: string): void { items = items.filter((c) => c.id !== id); },
    clear(): void { items = []; },
  };
}
