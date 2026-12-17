// LibreHardwareMonitor's optional local web server (Options -> Remote Web Server) exposes a JSON sensor tree.
type Node = { Text?: string; Value?: string; Children?: Node[] };

const value = (v: string | undefined) => {
  const n = parseFloat((v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

function find(n: Node, group: string, inGroup = false): number | null {
  if (inGroup && n.Text === 'CPU Package') return value(n.Value);
  for (const c of n.Children ?? []) {
    const r = find(c, group, inGroup || n.Text === group);
    if (r !== null) return r;
  }
  return null;
}

export function parseLhmCpu(tree: unknown): { temp: number | null; power: number | null } {
  if (!tree || typeof tree !== 'object') return { temp: null, power: null };
  const t = tree as Node;
  return { temp: find(t, 'Temperatures'), power: find(t, 'Powers') };
}

export async function readLhmCpu(url = 'http://127.0.0.1:8085/data.json') {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return parseLhmCpu(await r.json());
  } catch {
    return { temp: null, power: null }; // LHM not running: CPU temp shows "—"
  }
}
