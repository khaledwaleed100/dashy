// LibreHardwareMonitor's optional local web server (Options -> Remote Web Server) exposes a JSON sensor tree:
// computer -> hardware -> group ("Temperatures", "Powers") -> sensor, with each value as formatted text.
import type { LhmState } from './protocol.ts';

type Node = { Text?: string; Value?: string; ImageURL?: string; HardwareId?: string; Children?: (Node | null)[] };

// In order of preference: Intel, then Ryzen (Tdie is the real die temperature, Tctl can carry an offset),
// then Intel models without a package sensor, then older AMD.
const TEMPS = ['CPU Package', 'Core (Tctl/Tdie)', 'Core (Tdie)', 'Core (Tctl)', 'Core Average', 'CPU Cores'];
const POWERS = ['CPU Package', 'Package'];

// HardwareId ("/intelcpu/0") is exact. Older versions only have the icon, which newer ones also give
// to hardware they don't know, so the id wins when it is there.
const isCpu = (n: Node) => (n.HardwareId ? /^\/[a-z]*cpu\//.test(n.HardwareId) : /(^|\/)cpu\.png$/.test(n.ImageURL ?? ''));

const cpuNodes = (n: Node): Node[] => (isCpu(n) ? [n] : (n.Children ?? []).flatMap((c) => (c ? cpuNodes(c) : [])));

const number = (v: string | undefined) => {
  const n = parseFloat((v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const celsius = (v: string | undefined) => {
  let n = number(v);
  if (n === null) return null;
  if (v!.trim().endsWith('°F')) n = Math.round(((n - 32) / 1.8) * 10) / 10;
  return n >= 1 && n <= 150 ? n : null; // 0 is what Ryzen and a non-administrator run report
};

function sensor(cpu: Node, group: string, names: string[], read: (v: string | undefined) => number | null): number | null {
  const sensors = cpu.Children?.find((c) => c?.Text === group)?.Children ?? [];
  for (const name of names) {
    const v = read(sensors.find((s) => s?.Text === name)?.Value);
    if (v !== null) return v;
  }
  return null;
}

export function parseLhmCpu(tree: unknown): { temp: number | null; power: number | null } {
  if (!tree || typeof tree !== 'object') return { temp: null, power: null };
  const all = cpuNodes(tree as Node).map((c) => ({ temp: sensor(c, 'Temperatures', TEMPS, celsius), power: sensor(c, 'Powers', POWERS, number) }));
  return all.find((c) => c.temp !== null) ?? all.find((c) => c.power !== null) ?? { temp: null, power: null };
}

// state says why there is no temperature, for the phone's set-up guide.
export async function readLhmCpu(url = 'http://127.0.0.1:8085/data.json'): Promise<{ temp: number | null; power: number | null; state: LhmState }> {
  const none = (state: LhmState) => ({ temp: null, power: null, state }); // CPU temp shows "—"
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
    if (r.status === 401) return none('locked');
    const tree: unknown = await r.json();
    const cpu = parseLhmCpu(tree);
    const root = tree as Node | null;
    const isLhm = r.ok && root?.Text === 'Sensor' && Array.isArray(root.Children); // its answer is a tree of sensors
    return { ...cpu, state: cpu.temp !== null ? 'ok' : isLhm ? 'no-temp' : 'off' };
  } catch {
    return none('off');
  }
}
