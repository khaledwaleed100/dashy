export type Stats = {
  ts: number;
  cpu: { load: number };
  ram: { used: number; total: number };
  gpu: { load: number; temp: number };
};
export type Pairing = { url: string; token: string };
