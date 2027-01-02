import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRoom, CLOSE, LIMITS, type Att, type Conn, type Usage } from '../core.ts';

const sha = (hex: string) => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const token = () => randomBytes(32).toString('hex');

type Fake = Conn & { got: (string | Buffer)[]; closed?: [number, string] };
function world(usage: Usage = { day: '2027-01-02', messages: 0, bytes: 0 }, now = () => Date.parse('2027-01-02T10:00:00Z')) {
  const conns: Fake[] = [];
  const room = createRoom({ conns: () => conns.filter((c) => !c.closed), usage, now });
  const join = async (name: string, t: string) => {
    let att: Att = { role: 'none' };
    const c: Fake = {
      got: [], att: () => att, save: (a) => { att = a; },
      send: (d) => { c.got.push(typeof d === 'string' ? d : Buffer.from(d)); },
      close: (code, reason) => { c.closed ??= [code, reason]; },
    };
    conns.push(c);
    await room.join(c, name, t);
    return c;
  };
  const hostToken = token(), name = sha(hostToken);
  const host = async (phones: string[] = []) => {
    const h = await join(name, hostToken);
    room.message(h, JSON.stringify({ t: 'allow', hashes: phones.map(sha) }));
    return h;
  };
  return { room, join, host, name, hostToken, usage };
}
const texts = (c: Fake) => c.got.filter((d): d is string => typeof d === 'string').map((d) => JSON.parse(d));
const bins = (c: Fake) => c.got.filter((d): d is Buffer => typeof d !== 'string');

test('a phone with an allowed token reaches the laptop and back', async () => {
  const w = world(), phone = token();
  const h = await w.host([phone]);
  const p = await w.join(w.name, phone);
  assert.deepEqual(texts(h), [{ t: 'open', n: 1 }]);
  w.room.message(p, Buffer.from('from phone'));
  assert.deepEqual(bins(h), [Buffer.concat([Buffer.of(1), Buffer.from('from phone')])]);
  w.room.message(h, Buffer.concat([Buffer.of(1), Buffer.from('from laptop')]));
  assert.deepEqual(bins(p), [Buffer.from('from laptop')]);
});

test('no laptop, or one that has not said who may come: the phone is told it is not there', async () => {
  const w = world(), phone = token();
  const early = await w.join(w.name, phone);
  assert.equal(early.closed![0], CLOSE.noHost);
  assert.deepEqual(texts(early), [{ t: 'bye', code: CLOSE.noHost }]);
  await w.join(w.name, w.hostToken);
  assert.equal((await w.join(w.name, phone)).closed![0], CLOSE.noHost);
});

test('a wrong token is refused and the laptop hears nothing', async () => {
  const w = world();
  const h = await w.host([token()]);
  for (const t of [token(), '', 'zz'.repeat(32), 'a'.repeat(5000)]) assert.equal((await w.join(w.name, t)).closed![0], CLOSE.notAllowed);
  assert.deepEqual(h.got, []);
});

test('nobody can pose as the laptop of a room', async () => {
  const w = world(), phone = token();
  const h = await w.host([phone]);
  const fake = await w.join(w.name, token()); // not the room's host token: at most a phone, and not an allowed one
  assert.equal(fake.closed![0], CLOSE.notAllowed);
  assert.equal(h.closed, undefined);
});

test('two phones at most; the same phone coming again takes its own place', async () => {
  const w = world(), a = token(), b = token(), c = token();
  const h = await w.host([a, b, c]);
  const first = await w.join(w.name, a);
  await w.join(w.name, b);
  assert.equal((await w.join(w.name, c)).closed![0], CLOSE.full);
  const again = await w.join(w.name, a);
  assert.equal(again.closed, undefined);
  assert.deepEqual(first.closed, [1000, 'replaced']);
  assert.deepEqual(texts(h).slice(-2), [{ t: 'close', n: 1 }, { t: 'open', n: 3 }]); // a new number: old frames cannot reach the new one
});

test('a phone taken off the list is cut at once', async () => {
  const w = world(), a = token(), b = token();
  const h = await w.host([a, b]);
  const pa = await w.join(w.name, a), pb = await w.join(w.name, b);
  w.room.message(h, JSON.stringify({ t: 'allow', hashes: [sha(b)] }));
  assert.equal(pa.closed![0], CLOSE.notAllowed);
  assert.equal(pb.closed, undefined);
  assert.equal((await w.join(w.name, a)).closed![0], CLOSE.notAllowed);
});

test('the laptop can drop one phone; leaving is told to the other side', async () => {
  const w = world(), a = token(), b = token();
  const h = await w.host([a, b]);
  const pa = await w.join(w.name, a), pb = await w.join(w.name, b);
  w.room.message(h, JSON.stringify({ t: 'close', n: 1, code: 1008 }));
  assert.equal(pa.closed![0], 1008);
  w.room.gone(pb);
  assert.deepEqual(texts(h).at(-1), { t: 'close', n: 2 });
});

test('the laptop leaving cuts its phones', async () => {
  const w = world(), a = token();
  const h = await w.host([a]);
  const p = await w.join(w.name, a);
  h.close(1000, '');
  w.room.gone(h);
  assert.equal(p.closed![0], CLOSE.noHost);
});

test('a newer laptop connection replaces the older one', async () => {
  const w = world(), a = token();
  const old = await w.host([a]);
  const p = await w.join(w.name, a);
  await w.host([a]);
  assert.deepEqual(old.closed, [1000, 'replaced']);
  assert.equal(p.closed![0], CLOSE.noHost);
});

test('too big, text from a phone, and junk from the laptop', async () => {
  const w = world(), a = token(), b = token();
  const h = await w.host([a, b]);
  const pa = await w.join(w.name, a), pb = await w.join(w.name, b);
  w.room.message(pa, Buffer.alloc(LIMITS.frame + 1));
  assert.equal(pa.closed![0], CLOSE.tooBig);
  w.room.message(pb, '{"t":"allow","hashes":[]}'); // a phone cannot give orders
  assert.equal(pb.closed![0], CLOSE.notAllowed);
  assert.equal(bins(h).length, 0);
  for (const junk of ['{', '[]', 'null', '{"t":"allow","hashes":"x"}', '{"t":"close","n":99}']) w.room.message(h, junk);
  w.room.message(h, Buffer.of()); w.room.message(h, Buffer.of(200, 1, 2));
  assert.equal(h.closed, undefined);
});

test('ping is answered and never forwarded', async () => {
  const w = world(), a = token();
  const h = await w.host([a]);
  const p = await w.join(w.name, a);
  w.room.message(p, 'ping');
  assert.deepEqual(p.got, ['pong']);
  assert.equal(bins(h).length, 0);
});

test('the day limit ends away for everyone until the next day', async () => {
  let at = Date.parse('2027-01-02T23:59:00Z');
  const w = world({ day: '2027-01-02', messages: LIMITS.messagesPerDay - 1, bytes: 0 }, () => at);
  const a = token(), h = await w.host([a]);
  const p = await w.join(w.name, a);
  w.room.message(p, Buffer.of(1));
  assert.equal(bins(h).length, 1);
  w.room.message(p, Buffer.of(2));
  assert.equal(bins(h).length, 1);
  assert.equal(p.closed![0], CLOSE.limit);
  assert.equal(h.closed![0], CLOSE.limit);
  assert.equal((await w.join(w.name, w.hostToken)).closed![0], CLOSE.limit);
  at = Date.parse('2027-01-03T00:00:01Z');
  assert.equal((await w.join(w.name, w.hostToken)).closed, undefined);
  assert.equal(w.usage.messages, 0);
});
