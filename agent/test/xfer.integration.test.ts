import { test } from 'node:test';
import { keys } from './client.ts';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { createXfer, fileSource } from '../src/xfer.ts';
import { nodeFileStore } from '../src/nodeFileStore.ts';

const SIZE = 300 * 1024 * 1024;

test('300 MB each way, 4 on their way at once, the connection cut 5 times', { timeout: 240_000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'dashy-xfer-')));
  const store = nodeFileStore({ dir: join(root, 'Rabtix') });
  let server: Awaited<ReturnType<typeof startServer>>;
  const xfer = createXfer({ store, room: () => store.room(), push: (d, m) => server.toFiles(d, m), announce: () => {} });
  server = await startServer({ port: 0, keys: keys('tok'), xfer, dispatchFor: (clipboard) => createDispatcher(fakeControls(), { clipboard }) });
  const before = process.memoryUsage().rss;
  let peak = before;
  const watch = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 100);
  const phone = fork(fileURLToPath(new URL('./fixtures/xferPhone.mjs', import.meta.url)), [String(server.port), String(SIZE)], { execArgv: [] });
  const next = (type: string) => new Promise<any>((res, rej) => {
    phone.on('message', (m: any) => { if (m.type === type) res(m); });
    phone.once('exit', (code) => rej(new Error(`the phone stopped (${code})`)));
  });
  try {
    await next('offered');
    await xfer.answer('a'.repeat(24), true);
    const uploaded = next('uploaded');
    phone.send({ type: 'go' });
    const up = await uploaded;
    assert.equal(up.cuts, 5);
    const got = createHash('sha256');
    for await (const b of fs.createReadStream(join(root, 'Rabtix', up.name))) got.update(b);
    assert.equal(got.digest('hex'), up.sha);
    assert.deepEqual(fs.readdirSync(join(root, 'Rabtix')).filter((n) => n.endsWith('.part')), []);

    const { id } = xfer.offerOut([await fileSource(join(root, 'Rabtix', up.name))]);
    const downloaded = next('downloaded');
    phone.send({ type: 'download', id });
    const down = await downloaded;
    assert.equal(down.cuts, 5);
    assert.equal(down.sha, up.sha);
    assert.equal(xfer.list()[0].state, 'done');
    // about 70 MB whatever the size (measured at 300 MB and 1.2 GB), 89 MB once on a busy machine; holding the file would be 300
    assert.ok(peak - before < 150 * 1024 * 1024, `memory grew by ${Math.round((peak - before) / 1048576)} MB`);
  } finally {
    clearInterval(watch);
    phone.kill();
    await xfer.close(); await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
