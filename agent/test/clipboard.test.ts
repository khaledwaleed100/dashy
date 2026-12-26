import { test } from 'node:test';
import { Phone, keys } from './client.ts';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createClipboardHub, createFakeClipboard } from '../src/clipboard.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { CMDS, parseClientMsg, type ServerMsg } from '../src/protocol.ts';
import { startServer } from '../src/server.ts';

const IMG = 'data:image/png;base64,iVBORw0KGgo=';
const mk = () => {
  const fake = createFakeClipboard();
  const out: ServerMsg[] = [];
  let t = 1000;
  const hub = createClipboardHub({ source: fake.source, files: fake.files, emit: (m) => out.push(m), now: () => t++ });
  return { fake, out, hub };
};
const b64 = (u: string) => u.slice(u.indexOf(',') + 1);
const adds = (out: ServerMsg[]) => out.filter((m) => m.type === 'clipAdd') as Extract<ServerMsg, { type: 'clipAdd' }>[];

test('hub: what was on the clipboard before start is not imported; later laptop copies are', async () => {
  const { fake, out, hub } = mk();
  fake.copy({ kind: 'text', text: 'old secret' });
  await hub.poll();
  assert.equal(adds(out).length, 0);
  fake.copy({ kind: 'text', text: 'hello' });
  await hub.poll(); await hub.poll();
  assert.deepEqual(adds(out).map((m) => [m.item.kind, (m.item as any).text, m.item.from]), [['text', 'hello', 'laptop']]);
});

test('hub: copying the same thing twice in a row is one item; text then image are two', async () => {
  const { fake, out, hub } = mk();
  await hub.poll();
  fake.copy({ kind: 'text', text: 'a' }); await hub.poll();
  fake.copy({ kind: 'text', text: 'a' }); await hub.poll();
  fake.copy({ kind: 'image', image: IMG }); await hub.poll();
  assert.deepEqual(adds(out).map((m) => m.item.kind), ['text', 'image']);
});

test('hub: send() puts it on the laptop clipboard and in history once (no echo from the next poll)', async () => {
  const { fake, out, hub } = mk();
  await hub.poll();
  await hub.send({ kind: 'text', text: 'from phone' });
  await hub.poll();
  assert.deepEqual(await fake.source.read(), { kind: 'text', text: 'from phone' });
  assert.deepEqual(adds(out).map((m) => [(m.item as any).text, m.item.from]), [['from phone', 'phone']]);
});

test('hub: keeps the 20 newest and tells clients which ids were dropped', async () => {
  const { out, hub } = mk();
  for (let i = 0; i < 25; i++) await hub.send({ kind: 'text', text: `t${i}` });
  const snap = hub.snapshot();
  assert.equal(snap.type, 'clipList');
  assert.equal(snap.items.length, 20);
  assert.equal((snap.items[0] as any).text, 't24');
  assert.equal(out.filter((m) => m.type === 'clipDel').length, 5);
});

test('hub: use() re-copies an older item; remove() deletes; unknown ids give a clear error', async () => {
  const { fake, out, hub } = mk();
  await hub.send({ kind: 'text', text: 'one' });
  await hub.send({ kind: 'text', text: 'two' });
  const one = adds(out)[0].item.id;
  await hub.use(one);
  assert.deepEqual(await fake.source.read(), { kind: 'text', text: 'one' });
  hub.remove(one);
  assert.ok(out.some((m) => m.type === 'clipDel' && m.id === one));
  await assert.rejects(hub.use(one), /gone/);
});

test('hub: a failed read is retried on the next poll instead of being lost', async () => {
  let fail = true;
  const fake = createFakeClipboard();
  const src = { ...fake.source, read: async () => { if (fail) { fail = false; throw new Error('locked'); } return fake.source.read(); } };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source: src, files: fake.files, emit: (m) => out.push(m) });
  await hub.poll();
  fake.copy({ kind: 'text', text: 'x' });
  await hub.poll().catch(() => {});
  await hub.poll();
  assert.equal(adds(out).length, 1);
});

const IMG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

test('hub: a laptop picture arrives as its preview; the full file stays on the agent', async () => {
  const { fake, out, hub } = mk();
  let raw: any = null;
  const read = fake.source.read;
  fake.source.read = async () => (raw = await read());
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  await hub.poll();
  const [m] = adds(out);
  assert.equal(raw.kind, 'image');
  const preview = 'data:image/png;base64,' + (await fake.files.read(raw.preview)).toString('base64');
  assert.equal((m.item as any).image, preview);
  assert.equal(b64((m.item as any).image), b64(IMG));
  assert.ok(!JSON.stringify(m.item).includes(raw.file), 'the full file path never leaves the agent');
  assert.ok(!('file' in m.item) && !('preview' in m.item));
  assert.ok(!JSON.stringify(hub.snapshot()).includes(raw.file));
});

test('hub: get(id) returns PNG when its data URL fits in 16,000,000 chars, else JPEG; refused when the JPEG data URL is over too', async () => {
  const fake = createFakeClipboard();
  const sizes = new Map<string, number>();
  const jpegs: string[] = [];
  const files = { ...fake.files, size: async (p: string) => sizes.get(p) ?? fake.files.size(p) };
  const source = { ...fake.source, jpegOf: async (f: string) => { const j = await fake.source.jpegOf(f); jpegs.push(j); return j; } };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files, emit: (m) => out.push(m) });
  let last: any = null;
  source.read = async () => (last = await fake.source.read());
  await hub.poll();

  fake.copy({ kind: 'image', image: IMG }); await hub.poll();
  sizes.set(last.file, 11_900_000); // data URL ≈ 15.87 M chars: fits
  const small = adds(out)[0].item.id;
  assert.deepEqual(await hub.get(small), { image: 'data:image/png;base64,' + b64(IMG) });
  assert.equal(jpegs.length, 0);

  fake.copy({ kind: 'image', image: IMG2 }); await hub.poll();
  sizes.set(last.file, 12_500_000); // data URL ≈ 16.67 M chars: too long as PNG
  const big = adds(out)[1].item.id;
  const got = await hub.get(big);
  assert.equal(jpegs.length, 1);
  assert.equal(got.image, 'data:image/jpeg;base64,' + b64(IMG2));
  assert.ok(fake.removed.includes(jpegs[0]), 'the temporary JPEG is removed after sending');

  const jpegOf = source.jpegOf;
  source.jpegOf = async (f: string) => { const j = await jpegOf(f); sizes.set(j, 12_500_000); return j; }; // JPEG data URL also over 16,000,000 chars
  await assert.rejects(hub.get(big), { message: 'That picture is too big to send.' });
  assert.ok(fake.removed.includes(jpegs[1]));
  await assert.rejects(hub.get(999), { message: 'That clipboard item is gone.' });
});

test('hub: a phone picture is imported to a file and listed as a preview; use() writes the full file back', async () => {
  const fake = createFakeClipboard();
  const imported: { file: string; preview: string }[] = [], written: string[] = [];
  const source = {
    ...fake.source,
    importImage: async (u: string) => { const r = await fake.source.importImage(u); imported.push(r); return r; },
    writeImage: async (f: string) => { written.push(f); return fake.source.writeImage(f); },
  };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files: fake.files, emit: (m) => out.push(m) });
  await hub.poll();
  await hub.send({ kind: 'image', image: IMG });
  assert.equal(imported.length, 1);
  assert.deepEqual(written, [imported[0].file]);
  const [m] = adds(out);
  assert.equal(m.item.from, 'phone');
  assert.equal(b64((m.item as any).image), b64(IMG));
  assert.ok(!JSON.stringify(m.item).includes(imported[0].file));
  await hub.poll();
  assert.equal(adds(out).length, 1, 'our own picture does not echo back');
  await hub.send({ kind: 'text', text: 'between' });
  await hub.use(m.item.id);
  assert.deepEqual(written, [imported[0].file, imported[0].file], 'use() writes the full file, never the preview');
  const now = await fake.source.read();
  assert.equal(now?.kind, 'image');
  assert.equal((await fake.files.read((now as any).file)).toString('base64'), b64(IMG), 'the laptop clipboard holds the full picture again');
});

test('hub: a read that never settles does not stop later polls from returning', async () => {
  const fake = createFakeClipboard();
  let reads = 0;
  const source = { ...fake.source, read: () => { reads++; return new Promise<never>(() => {}); } };
  const hub = createClipboardHub({ source, files: fake.files, emit: () => {}, readTimeoutMs: 400 });
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  const first = hub.poll().then(() => 'ok', (e: Error) => e.message); // stuck until the hub's read timeout
  const second = await Promise.race([hub.poll().then(() => 'returned'), wait(200).then(() => 'stuck')]);
  assert.equal(second, 'returned');
  assert.equal(reads, 1, 'no second read piles up behind the stuck one');
  assert.match(await first, /took too long/);

  const s = await startServer({ port: 0, keys: keys('t'), intervalMs: 20, clipboard: source, clipFiles: fake.files, clipReadTimeoutMs: 100 });
  try {
    const a = await join(s.port);
    await wait(100);
    fake.copy({ kind: 'text', text: 'y' });
    await wait(100);
    const t0 = Date.now();
    a.ws.send(JSON.stringify({ type: 'cmd', id: 7, cmd: 'volume.set', args: { level: 30 } }));
    await wait(150);
    assert.equal(a.msgs.find((m) => m.type === 'result' && m.id === 7)?.ok, true);
    assert.ok(Date.now() - t0 < 1000);
    a.ws.close();
  } finally { await s.close(); }
});

test('hub: reads that never settle time out, count as failed tries, and polling carries on', async () => {
  const fake = createFakeClipboard();
  const logs: string[] = [];
  let stuck = true, reads = 0;
  const source = { ...fake.source, read: () => { reads++; return stuck ? new Promise<never>(() => {}) : fake.source.read(); } };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files: fake.files, emit: (m) => out.push(m), log: (m) => logs.push(m), readTimeoutMs: 30 });
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  for (let i = 0; i < 3; i++) await assert.rejects(hub.poll(), /took too long/);
  assert.equal(reads, 3);
  assert.deepEqual(logs, ['clipboard picture skipped after 3 failures']);
  await hub.poll();
  assert.equal(reads, 3, 'the skipped sequence is not read again');
  stuck = false;
  fake.copy({ kind: 'text', text: 'after' });
  await hub.poll();
  assert.deepEqual(adds(out).map((m) => (m.item as any).text), ['after']);
});

test('hub: three failed reads of the same sequence skip it and log once; the next copy still arrives', async () => {
  const fake = createFakeClipboard();
  const logs: string[] = [];
  let reads = 0, broken = true;
  const source = { ...fake.source, read: async () => { if (broken) { reads++; throw new Error('helper timed out'); } return fake.source.read(); } };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files: fake.files, emit: (m) => out.push(m), log: (m) => logs.push(m) });
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  for (let i = 0; i < 3; i++) await hub.poll().catch(() => {});
  assert.equal(reads, 3);
  assert.deepEqual(logs, ['clipboard picture skipped after 3 failures']);
  await hub.poll(); await hub.poll();
  assert.equal(reads, 3, 'the skipped sequence is not read again');
  assert.equal(logs.length, 1);
  broken = false;
  fake.copy({ kind: 'text', text: 'next' });
  await hub.poll();
  assert.deepEqual(adds(out).map((m) => (m.item as any).text), ['next']);
});

test('hub: history counts full file sizes and removes files of items that fall off, are deleted, or at clearAll', async () => {
  const fake = createFakeClipboard();
  const made: { file: string; preview: string }[] = [];
  const source = { ...fake.source, read: async () => { const r = await fake.source.read(); if (r?.kind === 'image') made.push(r); return r; } };
  const files = { ...fake.files, size: async (p: string) => (made.some((m) => m.file === p) ? 15e6 : fake.files.size(p)) };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files, emit: (m) => out.push(m) });
  await hub.poll();
  for (const img of [IMG, IMG2, IMG]) { fake.copy({ kind: 'image', image: img }); await hub.poll(); }
  const ids = adds(out).map((m) => m.item.id);
  assert.equal(ids.length, 3);
  assert.deepEqual(out.filter((m) => m.type === 'clipDel').map((m: any) => m.id), [ids[0]], 'three 15 MB pictures exceed 40 MB: the oldest goes');
  assert.ok(fake.removed.includes(made[0].file) && fake.removed.includes(made[0].preview));
  assert.equal(hub.snapshot().items.length, 2);

  hub.remove(ids[1]);
  await wait(10);
  assert.ok(fake.removed.includes(made[1].file) && fake.removed.includes(made[1].preview));
  assert.ok(!fake.removed.includes(made[2].file));

  await fake.files.clearAll();
  assert.ok(fake.removed.includes(made[2].file) && fake.removed.includes(made[2].preview));
});

test('hub: text history still counts characters (a big text is not mistaken for a file)', async () => {
  const { out, hub } = mk();
  await hub.send({ kind: 'text', text: 'small' });
  await hub.send({ kind: 'text', text: 'x'.repeat(900_000) });
  assert.equal(out.filter((m) => m.type === 'clipDel').length, 0);
});

test('dispatcher: clip.get validates the id and returns the full picture', async () => {
  const { out, hub } = mk();
  const d = createDispatcher(fakeControls(), { clipboard: hub });
  await d('clip.send', { kind: 'image', image: IMG });
  const id = adds(out)[0].item.id;
  assert.deepEqual(await d('clip.get', { id }), { image: 'data:image/png;base64,' + b64(IMG) });
  await assert.rejects(d('clip.get', { id: 1.5 }), /Which item\?/);
  await assert.rejects(d('clip.get', {}), /Which item\?/);
  await assert.rejects(d('clip.get', { id: 999 }), /gone/);
  await d('clip.send', { kind: 'text', text: 'words' });
  await assert.rejects(d('clip.get', { id: adds(out)[1].item.id }), /isn't a picture/);
  assert.ok(CMDS.includes('clip.get'));
});

test('parseClientMsg: size limit is a parameter (big clipboard messages need it)', () => {
  const big = JSON.stringify({ type: 'cmd', id: 1, cmd: 'clip.send', args: { kind: 'text', text: 'x'.repeat(10000) } });
  assert.equal(parseClientMsg(big), null);
  assert.equal(parseClientMsg(big, 20_000_000)?.type, 'cmd');
});

test('dispatcher: clip.send validates kind, size and image format', async () => {
  const { hub } = mk();
  const d = createDispatcher(fakeControls(), { clipboard: hub });
  await d('clip.send', { kind: 'text', text: 'ok' });
  await assert.rejects(d('clip.send', { kind: 'text', text: '' }), /Nothing to send/);
  await assert.rejects(d('clip.send', { kind: 'text', text: 'x'.repeat(1_000_001) }), /too large/);
  await assert.rejects(d('clip.send', { kind: 'image', image: 'http://evil/x.png' }), /picture/);
  await assert.rejects(d('clip.send', { kind: 'image', image: 'data:image/svg+xml;base64,AAAA' }), /picture/);
  await assert.rejects(d('clip.send', { kind: 'image', image: 'data:image/png;base64,' + 'A'.repeat(11_600_000) }), /too large/);
  await assert.rejects(d('clip.send', { kind: 'file' as any }), /Nothing to send/);
  await d('clip.send', { kind: 'image', image: IMG });
  await assert.rejects(d('clip.use', { id: 1.5 }), /Which/);
  await assert.rejects(d('clip.delete', {}), /Which/);
  await assert.rejects(createDispatcher(fakeControls())('clip.send', { kind: 'text', text: 'x' }), /not available/);
});

const join = (port: number, token = 't') => new Promise<{ ws: WebSocket; msgs: any[] }>((resolve) => {
  const ws = new Phone(`ws://127.0.0.1:${port}`, token); const msgs: any[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token })); resolve({ ws, msgs }); });
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('server: a clipboard item sent by one phone reaches every phone; late joiners get the list; big messages work after login', async () => {
  const fake = createFakeClipboard();
  const s = await startServer({ port: 0, keys: keys('t'), intervalMs: 40, clipboard: fake.source, clipFiles: fake.files });
  try {
    const a = await join(s.port), b = await join(s.port);
    await wait(150);
    const big = 'x'.repeat(200_000);
    a.ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'clip.send', args: { kind: 'text', text: big } }));
    await wait(300);
    assert.equal(a.msgs.find((m) => m.type === 'result' && m.id === 1)?.ok, true);
    for (const c of [a, b]) assert.equal(c.msgs.find((m) => m.type === 'clipAdd')?.item.text.length, 200_000);
    assert.deepEqual(await fake.source.read(), { kind: 'text', text: big });
    fake.copy({ kind: 'text', text: 'from laptop' });
    await wait(300);
    assert.ok(b.msgs.some((m) => m.type === 'clipAdd' && (m.item as any).text === 'from laptop' && m.item.from === 'laptop'));
    const late = await join(s.port); await wait(200);
    assert.equal(late.msgs.find((m) => m.type === 'clipList')?.items.length, 2);
    [a, b, late].forEach((c) => c.ws.close());
  } finally { await s.close(); }
});

test('hub: lastSeq never moves backwards when a phone send finishes while a laptop copy is being added', async () => {
  const fake = createFakeClipboard();
  const out: ServerMsg[] = [];
  let gate: Promise<void> | null = null, entered!: () => void;
  const inside = new Promise<void>((r) => { entered = r; });
  const files = { ...fake.files, read: async (p: string) => { if (gate) { entered(); await gate; } return fake.files.read(p); } };
  const hub = createClipboardHub({ source: fake.source, files, emit: (m) => out.push(m) });
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  let release!: () => void;
  gate = new Promise<void>((r) => { release = r; });
  const polling = hub.poll();
  await inside;
  gate = null;
  await hub.send({ kind: 'text', text: 'from phone' }); // finishes while addRaw waits
  release();
  await polling;
  await hub.poll();
  const texts = adds(out).filter((m) => m.item.kind === 'text').map((m) => (m.item as any).text);
  assert.deepEqual(texts, ['from phone']);
  assert.deepEqual(adds(out).map((m) => m.item.from), ['phone', 'laptop'], 'our own write does not echo back as a laptop item');
});

test('hub: a picture file that vanishes during get says the item is gone, without a path', async () => {
  const fake = createFakeClipboard();
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source: fake.source, files: fake.files, emit: (m) => out.push(m) });
  await hub.poll();
  fake.copy({ kind: 'image', image: IMG });
  await hub.poll();
  await fake.files.clearAll(); // the folder was emptied under us
  await assert.rejects(hub.get(adds(out)[0].item.id), { message: 'That clipboard item is gone.' });
});

test('hub: use() hides helper failures (raw .NET text, temp paths) behind a plain message', async () => {
  const fake = createFakeClipboard();
  let fail = false;
  const raw = new Error('Exception calling "FromFile" C:\\Users\\me\\AppData\\Local\\Temp\\dashy-clips\\abc.png: out of memory');
  const source = { ...fake.source, writeImage: async (f: string) => { if (fail) throw raw; return fake.source.writeImage(f); }, writeText: async (t: string) => { if (fail) throw raw; return fake.source.writeText(t); } };
  const out: ServerMsg[] = [];
  const hub = createClipboardHub({ source, files: fake.files, emit: (m) => out.push(m) });
  await hub.send({ kind: 'text', text: 'hi' });
  await hub.send({ kind: 'image', image: IMG });
  const [t, i] = adds(out).map((m) => m.item.id);
  fail = true;
  await assert.rejects(hub.use(t), (e: Error) => e.message === 'That clipboard item is gone.');
  await assert.rejects(hub.use(i), (e: Error) => e.message === 'That clipboard item is gone.');
});
