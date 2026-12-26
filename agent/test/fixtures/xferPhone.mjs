// A pretend phone in its own process, so the agent's memory can be measured by itself (xfer.integration.test.ts).
// It uploads SIZE bytes, then downloads the offer the parent names, cutting its connection 5 times each way.
import { createHash, randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { Phone } from '../client.ts';

const [port, size] = process.argv.slice(2).map(Number);
const CHUNK = 262_144, BLOCK = 4 * 1024 * 1024, STEP = 40 * 1024 * 1024;
const block = randomBytes(BLOCK); // the file is this block over and over, with the chunk number stamped in
const piece = (off) => { const b = Buffer.from(block.subarray(off % BLOCK, (off % BLOCK) + CHUNK)); b.writeUInt32LE(off / CHUNK, 0); return b; };

const connect = () => new Promise((resolve, reject) => {
  const ws = new Phone(`ws://127.0.0.1:${port}`, 'tok');
  const waiting = new Map();
  let n = 0;
  const call = (cmd, args) => new Promise((res, rej) => { const id = ++n; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ type: 'cmd', id, cmd, args })); });
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'ready') return resolve({ ws, call });
    if (m.type !== 'result') return;
    const w = waiting.get(m.id); waiting.delete(m.id);
    if (m.ok) w.res(m.data); else w.rej(new Error(m.error));
  });
  ws.on('close', () => waiting.forEach((w) => w.rej(new Error('cut'))));
  ws.on('error', reject);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'files', device: 'd1', can: ['xfer'] })));
});
const next = (type) => new Promise((r) => { const on = (m) => { if (m.type === type) { process.off('message', on); r(m); } }; process.on('message', on); });
const four = (at) => [0, 1, 2, 3].map((i) => at + i * CHUNK).filter((o) => o < size);

const offerId = 'a'.repeat(24);
let phone = await connect();
await phone.call('xfer.offer', { offerId, files: [{ name: 'big.bin', size }] });
const go = next('go');
process.send({ type: 'offered' });
await go;
const sent = createHash('sha256');
for (let off = 0; off < size; off += CHUNK) sent.update(piece(off));
let at = 0, cuts = 0;
while (at < size) {
  try {
    const all = four(at).map((o) => phone.call('xfer.chunk', { offerId, file: 0, offset: o, data: piece(o).toString('base64') }));
    if (cuts < 5 && at >= (cuts + 1) * STEP) { cuts++; setImmediate(() => phone.ws.terminate()); }
    await Promise.all(all);
    at += all.length * CHUNK;
  } catch (e) {
    if (e.message !== 'cut') throw e;
    phone = await connect();
    at = (await phone.call('xfer.state', { offerId })).files[0].received;
  }
}
const { name } = await phone.call('xfer.end', { offerId, file: 0 });
const down = next('download');
process.send({ type: 'uploaded', name, sha: sent.digest('hex'), cuts });
const { id } = await down;
await phone.call('xfer.answer', { offerId: id, accept: true });
const back = createHash('sha256');
let off = 0; cuts = 0;
while (off < size) {
  try {
    const all = four(off).map((o) => phone.call('xfer.read', { offerId: id, file: 0, offset: o, length: CHUNK, saved: off }));
    if (cuts < 5 && off >= (cuts + 1) * STEP) { cuts++; setImmediate(() => phone.ws.terminate()); }
    for (const r of await Promise.all(all)) { const b = Buffer.from(r.data, 'base64'); back.update(b); off += b.length; }
  } catch (e) {
    if (e.message !== 'cut') throw e;
    phone = await connect();
  }
}
await phone.call('xfer.got', { offerId: id, file: 0 });
process.send({ type: 'downloaded', sha: back.digest('hex'), cuts });
phone.ws.close();
process.disconnect();
