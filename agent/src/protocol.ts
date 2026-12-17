export type Stats = {
  ts: number;
  cpu: { load: number };
  ram: { used: number; total: number };
  gpu: { load: number; temp: number };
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
