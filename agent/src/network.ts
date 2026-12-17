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

export const pairingPayload = (ip: string, port: number, token: string) =>
  JSON.stringify({ url: `ws://${ip}:${port}`, token });
