import { test } from 'node:test';
import { keys } from './client.ts';
import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readLhmCpu } from '../src/lhm.ts';
import { createCollector } from '../src/collect.ts';
import { createDispatcher, fakeControls } from '../src/controls.ts';
import { fakeHistory, fakeLhm, fakeStats } from '../src/fakeStats.ts';
import { CMDS, parseClientMsg } from '../src/protocol.ts';

const sensor = (Text: string, Value: string) => ({ Text, Value, Children: [] });
const tree = (temp: string | null) => ({ Text: 'Sensor', Children: [{ Text: 'PC', Children: temp === null ? [] : [{
  Text: 'Intel Core i7', HardwareId: '/intelcpu/0', Children: [{ Text: 'Temperatures', Children: [sensor('CPU Package', temp)] }, { Text: 'Powers', Children: [sensor('CPU Package', '17,5 W')] }],
}] }] });

async function serve(handler: RequestListener) {
  const hits = { n: 0 };
  const server = createServer((req, res) => { hits.n++; handler(req, res); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/data.json`, hits,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
const answer = (status: number, body: string): RequestListener => (_req, res) => { res.writeHead(status); res.end(body); };
// The command as the phone gets it, through the collector and the real reader.
const ask = (url: string) => {
  const c = createCollector({ readLhm: () => readLhmCpu(url) });
  return createDispatcher(fakeControls(), { sensors: c.sensors });
};

const cases: [string, RequestListener, string, number | null][] = [
  ['a working reading', answer(200, JSON.stringify(tree('52,0 °C'))), 'ok', 52],
  ['0 °C', answer(200, JSON.stringify(tree('0,0 °C'))), 'no-temp', null],
  ['a tree without a processor', answer(200, JSON.stringify(tree(null))), 'no-temp', null],
  ['a password wanted', answer(401, 'Unauthorized'), 'locked', null],
  ['a web page', answer(200, '<!doctype html><title>Router</title>'), 'off', null],
  ['some other JSON', answer(200, '{"status":"ok"}'), 'off', null],
  ['not found', answer(404, '{"Children":[]}'), 'off', null],
  ['null', answer(200, 'null'), 'off', null],
  ['another tree with children', answer(200, '{"Text":"Home","Children":[]}'), 'off', null],
];
for (const [name, handler, lhm, temp] of cases) {
  test(`sensors.get: ${name} is "${lhm}"`, async () => {
    const s = await serve(handler);
    try {
      assert.deepEqual(await ask(s.url)('sensors.get'), { lhm });
      assert.equal((await readLhmCpu(s.url)).temp, temp);
    } finally { await s.close(); }
  });
}

test('sensors.get: nothing listening is "off"', async () => {
  const s = await serve(answer(200, '{}'));
  await s.close();
  assert.deepEqual(await ask(s.url)('sensors.get'), { lhm: 'off' });
});

test('sensors.get: a slow answer, headers or body, is given up after 1 s', async () => {
  for (const handler of [() => {}, ((_q, res) => { res.writeHead(200); res.write('{"Children":['); }) as RequestListener]) {
    const s = await serve(handler);
    try {
      const t = Date.now();
      assert.deepEqual(await ask(s.url)('sensors.get'), { lhm: 'off' });
      assert.ok(Date.now() - t < 2500, `${Date.now() - t} ms`);
    } finally { await s.close(); }
  }
});

test('sensors.get: callers at the same time share one read; the next one reads afresh', async () => {
  const s = await serve((_q, res) => setTimeout(() => res.end(JSON.stringify(tree('52,0 °C'))), 50));
  try {
    const d = ask(s.url);
    assert.deepEqual(await Promise.all([d('sensors.get'), d('sensors.get'), d('sensors.get')]), Array(3).fill({ lhm: 'ok' }));
    assert.equal(s.hits.n, 1);
    await d('sensors.get');
    assert.equal(s.hits.n, 2);
  } finally { await s.close(); }
});

test('sensors.get: it reads nothing until asked, and no error text reaches the phone', async () => {
  let reads = 0;
  const c = createCollector({ readLhm: async () => { reads++; throw new Error('connect ECONNREFUSED 127.0.0.1:8085'); } });
  assert.equal(reads, 0);
  assert.deepEqual(await createDispatcher(fakeControls(), { sensors: c.sensors })('sensors.get'), { lhm: 'off' });
  const failing = createDispatcher(fakeControls(), { sensors: async () => { throw new Error('http://127.0.0.1:8085 C:\\secret'); } });
  await assert.rejects(failing('sensors.get'), { message: "Couldn't check the temperature sensor." });
  await assert.rejects(createDispatcher(fakeControls())('sensors.get'), { message: "This laptop can't check its temperature sensor." });
  assert.ok(CMDS.includes('sensors.get'));
  assert.equal(parseClientMsg('{"type":"cmd","id":1,"cmd":"sensors.get"}')?.type, 'cmd');
});

test('Stats are as before: the reason is not in them', async () => {
  const s = await serve(answer(200, JSON.stringify(tree('52,0 °C'))));
  try {
    const stats = await createCollector({ readLhm: () => readLhmCpu(s.url) }).full();
    assert.deepEqual([stats.cpu.temp, stats.cpu.power, Object.keys(stats.cpu).sort()], [52, 17.5, ['load', 'power', 'temp']]);
  } finally { await s.close(); }
});

test('FAKE_LHM: only the three states count, and they hide the made-up processor temperature', () => {
  for (const s of ['off', 'locked', 'no-temp'] as const) assert.equal(fakeLhm(s), s);
  for (const s of [undefined, '', 'ok', 'broken']) assert.equal(fakeLhm(s), 'ok');
  assert.equal(fakeStats(0, true).cpu.temp, null);
  assert.equal(typeof fakeStats(0).cpu.temp, 'number');
  assert.equal(typeof fakeStats(0, true).gpu!.temp, 'number');
  assert.ok(fakeHistory(0, true).every((p) => p[2] === null && typeof p[4] === 'number'));
  assert.ok(fakeHistory(0).every((p) => typeof p[2] === 'number'));
});
