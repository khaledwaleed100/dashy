/** Base64 for file chunks. Big buffers are converted in slices so nothing overflows the stack or builds a string byte by byte. */
const SLICE = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += SLICE) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + SLICE) as unknown as number[]));
  }
  return btoa(parts.join(''));
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** "0 B", "1.5 KB", "12.3 MB", "1.2 GB". Anything that is not a positive number reads "0 B". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  if (v.toFixed(1) === '1024.0' && u < units.length - 1) { v = 1; u++; } // 1023.96 KB reads "1.0 MB"
  return `${v.toFixed(1)} ${units[u]}`;
}
