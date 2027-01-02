// What shows the relay who is who. Made from secrets with HMAC, so the relay learns nothing that opens a message.
import { createHash, createHmac } from 'node:crypto';

const derive = (key: Uint8Array, use: string) => createHmac('sha256', key).update(use).digest('hex');
export const hashToken = (hex: string) => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

// The laptop's: its room's name is the hash of its token, which is all the relay checks it by.
export function awayTokens(secret: string): { host: string; room: string } {
  const host = derive(Buffer.from(secret, 'hex'), 'rabtix away host');
  return { host, room: hashToken(host) };
}

// A phone's: made from its own key, so the phone and the laptop each work it out for themselves.
export const guestToken = (key: Uint8Array) => derive(key, 'rabtix away guest');
