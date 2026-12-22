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

// Shaped like LibreHardwareMonitor's data.json (HttpServer.cs): hardware nodes carry ImageURL (and,
// in newer versions, HardwareId), type groups are "Temperatures"/"Powers", sensors carry formatted text.
type N = { Text: string; Value?: string; ImageURL?: string; HardwareId?: string; Children?: N[] };
const s = (Text: string, Value: string): N => ({ Text, Value, ImageURL: 'images/transparent.png', Children: [] });
const group = (Text: string, ...Children: N[]): N => ({ Text, Value: '', ImageURL: 'images_icon/temperature.png', Children });
const hw = (Text: string, image: string, id: string | undefined, ...Children: N[]): N =>
  ({ Text, Value: '', ImageURL: `images_icon/${image}`, ...(id ? { HardwareId: id } : {}), Children });
const pc = (...Children: N[]): N => ({ Text: 'Sensor', Value: 'Value', ImageURL: '', Children: [{ Text: 'PC', ImageURL: 'images_icon/computer.png', Children }] });

const intel = (temp: string, name = 'CPU Package', id: string | undefined = '/intelcpu/0') => pc(hw('Intel Core i7', 'cpu.png', id,
  group('Temperatures', s('Core Max', '70,0 °C'), s(name, temp)),
  group('Powers', s('CPU Package', '17,5 W'), s('CPU Cores', '9,0 W'))));
const ryzen = (...temps: N[]) => hw('AMD Ryzen 7 5800H', 'cpu.png', '/amdcpu/0', group('Temperatures', ...temps), group('Powers', s('Core #1 (SMU)', '2,0 W'), s('Package', '24,3 W')));
const nvidia = hw('NVIDIA GeForce RTX 3060', 'nvidia.png', '/gpu-nvidia/0',
  group('Temperatures', s('GPU Core', '61,0 °C'), s('CPU Package', '61,0 °C'), s('Core (Tdie)', '61,0 °C')),
  group('Powers', s('GPU Package', '80,0 W'), s('Package', '80,0 W')));
const board = hw('Board', 'mainboard.png', '/motherboard',
  hw('Nuvoton NCT6798D', 'chip.png', '/lpc/nct6798d/0', group('Temperatures', s('CPU', '33,0 °C'), s('CPU Package', '33,0 °C'))));
// HttpServer.cs gives hardware types it doesn't know (e.g. an embedded controller) the cpu.png icon
const ec = hw('Embedded Controller', 'cpu.png', '/ec/0', group('Temperatures', s('CPU Package', '29,0 °C')));
const disk = hw('SSD', 'hdd.png', '/nvme/0', group('Temperatures', s('Core Average', '41,0 °C')));

test('parseLhmCpu: Intel temp and power, decimal comma tolerated', () => {
  assert.deepEqual(parseLhmCpu(intel('52,0 °C')), { temp: 52, power: 17.5 });
  assert.deepEqual(parseLhmCpu(intel('52.5 °C')), { temp: 52.5, power: 17.5 });
});
test('parseLhmCpu: an older version without HardwareId is recognised by the icon', () => {
  assert.deepEqual(parseLhmCpu(intel('52,0 °C', 'CPU Package', '')), { temp: 52, power: 17.5 });
});
test('parseLhmCpu: Ryzen temperature and Package power, never from GPU, disk, board or controller', () => {
  assert.deepEqual(parseLhmCpu(pc(board, ec, nvidia, ryzen(s('CCD1 (Tdie)', '50,0 °C'), s('Core (Tctl/Tdie)', '63,4 °C')), disk)), { temp: 63.4, power: 24.3 });
  assert.deepEqual(parseLhmCpu(pc(board, ec, nvidia, disk)), { temp: null, power: null });
});
test('parseLhmCpu: sensor names in order of preference', () => {
  const t = (...n: [string, string][]) => parseLhmCpu(pc(ryzen(...n.map(([a, b]) => s(a, b))))).temp;
  assert.equal(t(['Core (Tctl)', '70 °C'], ['Core (Tdie)', '60 °C']), 60);
  assert.equal(t(['Core (Tdie)', '60 °C'], ['Core (Tctl/Tdie)', '61 °C']), 61);
  assert.equal(t(['Core Average', '55 °C'], ['Core (Tctl)', '70 °C']), 70);
  assert.equal(t(['Core Average', '55 °C']), 55);
  assert.equal(t(['CPU Cores', '48 °C']), 48); // older AMD (Amd10Cpu)
});
test('parseLhmCpu: Fahrenheit is converted to Celsius', () => {
  assert.equal(parseLhmCpu(intel('176,0 °F')).temp, 80);
  assert.equal(parseLhmCpu(intel('32,0 °F')).temp, null); // 0 °C: no reading
});
test('parseLhmCpu: 0, absurd or missing values are no reading, and the next name is tried', () => {
  for (const v of ['0,0 °C', '0.9 °C', '151 °C', '-5 °C', '-', 'NaN °C', '']) assert.equal(parseLhmCpu(intel(v)).temp, null, v);
  assert.equal(parseLhmCpu(intel('1 °C')).temp, 1);
  assert.equal(parseLhmCpu(intel('150 °C')).temp, 150);
  assert.equal(parseLhmCpu(pc(ryzen(s('Core (Tctl/Tdie)', '0,0 °C'), s('Core (Tdie)', '58 °C')))).temp, 58);
});
// The owner's laptop: Intel processor with its integrated graphics, plus an NVIDIA card.
const igpu = hw('Intel(R) UHD Graphics', 'intel.png', '/gpu-intel-integrated/0',
  group('Temperatures', s('GPU Core', '48,0 °C')), group('Powers', s('GPU Power', '3,1 W'), s('CPU Package', '99,0 W')));
test("parseLhmCpu: Intel processor beside Intel and NVIDIA graphics", () => {
  const cpu = hw('13th Gen Intel Core i7-13700H', 'cpu.png', '/intelcpu/0',
    group('Temperatures', s('Core Max', '88,0 °C'), s('Core Average', '71,0 °C'), s('P-Core #1', '88,0 °C'), s('CPU Package', '86,0 °C'), s('P-Core #1 Distance to TjMax', '12,0 °C')),
    group('Powers', s('CPU Package', '45,2 W'), s('CPU Cores', '38,0 W')));
  for (const nodes of [[igpu, cpu, nvidia], [cpu, igpu, nvidia]]) assert.deepEqual(parseLhmCpu(pc(board, ...nodes)), { temp: 86, power: 45.2 });
  assert.deepEqual(parseLhmCpu(pc(igpu, nvidia)), { temp: null, power: null });
});
test('parseLhmCpu: empty tree or junk -> nulls', () => {
  for (const t of [null, 1, {}, { nope: 1 }, pc(), { Children: [null] }]) assert.deepEqual(parseLhmCpu(t), { temp: null, power: null });
});
