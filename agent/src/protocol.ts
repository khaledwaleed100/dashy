export type Stats = {
  ts: number;
  cpu: { load: number; temp: number | null; power: number | null };
  ram: { used: number; total: number };
  gpu: { name: string; load: number; temp: number; vramUsed: number; vramTotal: number; fan: number | null; power: number | null } | null;
  disk: { used: number; total: number } | null;
  net: { rx: number; tx: number }; // bytes per second
  battery: { percent: number; charging: boolean } | null;
  procs: { name: string; cpu: number; mem: number }[]; // top by CPU, mem in bytes
};
export type ClientMsg = { type: 'hello'; token: string };
export type ServerMsg = { type: 'ready' } | ({ type: 'stats' } & Stats);

export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 4096) return null;
  try {
    const m = JSON.parse(raw);
    if (m && m.type === 'hello' && typeof m.token === 'string') return { type: 'hello', token: m.token };
  } catch {}
  return null;
}
