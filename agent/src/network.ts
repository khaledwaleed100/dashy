import type { NetworkInterfaceInfo } from 'node:os';

const rank = (ip: string) => {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const second = Number(ip.split('.')[1]);
  return ip.startsWith('172.') && second >= 16 && second <= 31 ? 2 : -1;
};

export function pickLanAddress(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string | null {
  const ips = Object.values(ifaces)
    .flatMap((l) => l ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)
    .filter((ip) => rank(ip) >= 0);
  // stable sort keeps adapter order within a rank
  return ips.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

// Just after Windows starts there may be no network yet: ask again every 5 s, for 5 minutes at most.
export async function waitForAddress(o: {
  interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>; now?: () => number; wait?: (ms: number) => Promise<unknown>; timeoutMs?: number; everyMs?: number;
}): Promise<string | null> {
  const { interfaces, now = () => performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 300_000, everyMs = 5_000 } = o;
  for (const start = now(); ;) {
    const ip = pickLanAddress(interfaces());
    if (ip || now() - start >= timeoutMs) return ip;
    await wait(everyMs);
  }
}

// What the QR code holds. v2: the link is encrypted, so an app from before can't read it and says so.
export const pairingPayload = (ip: string, port: number, secret: string) =>
  JSON.stringify({ v: 2, url: `ws://${ip}:${port}`, secret });
