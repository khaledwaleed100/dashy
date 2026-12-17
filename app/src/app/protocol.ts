export type Stats = {
  ts: number;
  cpu: { load: number; temp: number | null; power: number | null };
  ram: { used: number; total: number };
  gpu: { name: string; load: number; temp: number; vramUsed: number; vramTotal: number; fan: number | null; power: number | null } | null;
  disk: { used: number; total: number } | null;
  net: { rx: number; tx: number };
  battery: { percent: number; charging: boolean } | null;
  procs: { name: string; cpu: number; mem: number }[];
};
export type Pairing = { url: string; token: string };
