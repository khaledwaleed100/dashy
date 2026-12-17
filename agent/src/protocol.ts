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
export const CMDS = [
  'controls.get', 'volume.set', 'mute.toggle', 'brightness.set',
  'media.playPause', 'media.next', 'media.prev', 'gpu.reset', 'pc.lock', 'pc.sleep',
] as const;
export type Cmd = (typeof CMDS)[number];
export type CmdArgs = { level?: number };
export type ControlsState = { volume: number; muted: boolean; brightness: number | null };

export type ClientMsg =
  | { type: 'hello'; token: string }
  | { type: 'cmd'; id: number; cmd: Cmd; args?: CmdArgs };
export type ServerMsg =
  | { type: 'ready' }
  | ({ type: 'stats' } & Stats)
  | { type: 'result'; id: number; ok: boolean; data?: unknown; error?: string };

export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 4096) return null;
  try {
    const m = JSON.parse(raw);
    if (!m || typeof m !== 'object') return null;
    if (m.type === 'hello' && typeof m.token === 'string') return { type: 'hello', token: m.token };
    if (m.type === 'cmd' && Number.isInteger(m.id) && (CMDS as readonly string[]).includes(m.cmd)) {
      // args are validated by the dispatcher so a bad level gets an error reply, not silence
      return { type: 'cmd', id: m.id, cmd: m.cmd, args: m.args && typeof m.args === 'object' ? m.args : undefined };
    }
  } catch {}
  return null;
}
