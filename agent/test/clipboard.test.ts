import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createClipboardHub, createFakeClipboard } from '../src/clipboard.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { parseClientMsg, type ServerMsg } from '../src/protocol.ts';
import { startServer } from '../src/server.ts';

const IMG = 'data:image/png;base64,iVBORw0KGgo=';
const mk = () => {
  const fake = createFakeClipboard();
  const out: ServerMsg[] = [];
  let t = 1000;
  const hub = createClipboardHub({ source: fake.source, emit: (m) => out.push(m), now: () => t++ });
  return { fake, out, hub };
};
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
  const hub = createClipboardHub({ source: src, emit: (m) => out.push(m) });
  await hub.poll();
  fake.copy({ kind: 'text', text: 'x' });
  await hub.poll().catch(() => {});
  await hub.poll();
  assert.equal(adds(out).length, 1);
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
  const ws = new WebSocket(`ws://127.0.0.1:${port}`); const msgs: any[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token })); resolve({ ws, msgs }); });
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('server: a clipboard item sent by one phone reaches every phone; late joiners get the list; big messages work after login', async () => {
  const fake = createFakeClipboard();
  const s = await startServer({ port: 0, token: 't', intervalMs: 40, clipboard: fake.source });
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
