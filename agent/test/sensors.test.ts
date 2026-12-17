import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNvidiaSmi } from '../src/nvidia.ts';
import { parseLhmCpu } from '../src/lhm.ts';

test('parseNvidiaSmi: normal line, MiB converted to bytes', () => {
  const g = parseNvidiaSmi('NVIDIA GeForce RTX 3060 Laptop GPU, 12, 45, 800, 6144, 33, 15.30\n');
  assert.deepEqual(g, { name: 'NVIDIA GeForce RTX 3060 Laptop GPU', load: 12, temp: 45, vramUsed: 800 * 1048576, vramTotal: 6144 * 1048576, fan: 33, power: 15.3 });
});
test('parseNvidiaSmi: [N/A] fan/power -> null; garbage/empty -> null', () => {
  assert.equal(parseNvidiaSmi('RTX, 1, 40, 10, 100, [N/A], [Not Supported]')?.fan, null);
  assert.equal(parseNvidiaSmi('RTX, 1, 40, 10, 100, [N/A], [Not Supported]')?.power, null);
  assert.equal(parseNvidiaSmi(''), null);
  assert.equal(parseNvidiaSmi('NVIDIA-SMI has failed because it could not communicate'), null);
});

const tree = (v: string, text = 'CPU Package') => ({
  Text: 'Sensor', Children: [{ Text: 'PC', Children: [{ Text: 'Intel Core i7', Children: [
    { Text: 'Temperatures', Children: [{ Text: text, Value: v, Children: [] }] },
    { Text: 'Powers', Children: [{ Text: 'CPU Package', Value: '17,5 W', Children: [] }] },
  ] }] }],
});
test('parseLhmCpu: temp and power, decimal comma tolerated', () => {
  assert.deepEqual(parseLhmCpu(tree('52,0 °C')), { temp: 52, power: 17.5 });
});
test('parseLhmCpu: no CPU package sensor or junk -> nulls', () => {
  assert.deepEqual(parseLhmCpu(tree('1', 'Other')), { temp: null, power: 17.5 });
  assert.deepEqual(parseLhmCpu(null), { temp: null, power: null });
  assert.deepEqual(parseLhmCpu({ nope: 1 }), { temp: null, power: null });
});
