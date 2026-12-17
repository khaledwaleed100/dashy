import type { ClipContent, ClipItem, ServerMsg } from './protocol.ts';

export type ClipSource = {
  seq(): Promise<number>; // changes whenever anything is copied; cheap to poll
  read(): Promise<ClipContent | null>;
  write(c: ClipContent): Promise<void>;
};
export const noClipboard: ClipSource = { seq: async () => 0, read: async () => null, write: async () => { throw new Error('The clipboard is not available on this laptop.'); } };

// In-memory stand-in for development and non-Windows machines. copy() plays the part of Ctrl+C on the laptop.
export function createFakeClipboard() {
  let seq = 1, cur: ClipContent | null = null;
  return {
    source: { seq: async () => seq, read: async () => cur, write: async (c: ClipContent) => { cur = c; seq++; } } as ClipSource,
    copy(c: ClipContent) { cur = c; seq++; },
  };
}

const MAX_ITEMS = 20, MAX_BYTES = 40_000_000;
const sizeOf = (c: ClipContent) => (c.kind === 'text' ? c.text.length : c.image.length);
const same = (a: ClipContent, b: ClipContent) => a.kind === b.kind && (a.kind === 'text' ? a.text === (b as typeof a).text : a.image === (b as typeof a).image);

export function createClipboardHub(o: { source: ClipSource; emit: (m: ServerMsg) => void; now?: () => number }) {
  const { source, emit, now = Date.now } = o;
  let items: ClipItem[] = []; // newest first
  let nextId = 1;
  let lastSeq: number | null = null;

  const add = (c: ClipContent, from: ClipItem['from']) => {
    const item = { ...c, id: nextId++, at: now(), from } as ClipItem;
    items.unshift(item);
    emit({ type: 'clipAdd', item });
    let bytes = 0;
    items = items.filter((it, i) => {
      bytes += sizeOf(it);
      const keep = i < MAX_ITEMS && (bytes <= MAX_BYTES || i === 0);
      if (!keep) emit({ type: 'clipDel', id: it.id });
      return keep;
    });
  };

  return {
    // Called about once a second. The first call only notes the current state, so whatever was
    // already on the clipboard (maybe a password) is never imported.
    async poll(): Promise<void> {
      const s = await source.seq();
      if (lastSeq === null) { lastSeq = s; return; }
      if (s === lastSeq) return;
      const c = await source.read(); // if this throws, lastSeq stays and the next poll retries
      lastSeq = s;
      if (c && !(items[0] && same(items[0], c))) add(c, 'laptop');
    },
    async send(c: ClipContent): Promise<void> {
      await source.write(c);
      lastSeq = await source.seq(); // our own write must not come back as a laptop copy
      if (!(items[0] && same(items[0], c))) add(c, 'phone');
    },
    async use(id: number): Promise<void> {
      const it = items.find((i) => i.id === id);
      if (!it) throw new Error('That clipboard item is gone.');
      await source.write(it.kind === 'text' ? { kind: 'text', text: it.text } : { kind: 'image', image: it.image });
      lastSeq = await source.seq();
    },
    remove(id: number): void {
      if (items.some((i) => i.id === id)) { items = items.filter((i) => i.id !== id); emit({ type: 'clipDel', id }); }
    },
    snapshot: (): Extract<ServerMsg, { type: 'clipList' }> => ({ type: 'clipList', items }),
  };
}
export type ClipboardHub = ReturnType<typeof createClipboardHub>;
