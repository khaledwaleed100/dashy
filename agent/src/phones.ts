// Who may connect, and with which key. The QR code's secret lets a new phone in once; the laptop then gives it a key
// of its own. Keys are never printed or logged.
import { createHash, randomBytes } from 'node:crypto';
import type { Config } from './config.ts';

const MAX_PHONES = 8;

export const localKey = (token: string) => createHash('sha256').update(`dashy local${token}`).digest();

export type Keyring = {
  psk(id: string): Buffer | null; // the 32-byte key for 'pair', 'local' or a phone's id
  enrol(): { id: string; key: string };
  signedIn(id: string): void; // the first time a new phone uses its key, the QR secret is replaced
  reset(): void; // "New code": every phone has to scan again
};

export function createKeyring(config: Config, save: () => void): Keyring {
  // Saved, or not changed at all.
  const change = (edit: () => void) => {
    const before = { token: config.token, pairSecret: config.pairSecret, phones: config.phones.map((p) => ({ ...p })) };
    edit();
    try { save(); } catch (e) { Object.assign(config, before); throw e; }
  };
  return {
    psk(id) {
      if (id === 'pair') return Buffer.from(config.pairSecret, 'hex');
      if (id === 'local') return localKey(config.token); // for this computer only: server.ts sees to that
      const phone = config.phones.find((p) => p.id === id);
      return phone ? Buffer.from(phone.key, 'hex') : null;
    },
    enrol() {
      const phone = { id: randomBytes(6).toString('hex'), key: randomBytes(32).toString('hex') };
      change(() => {
        const list = [...config.phones, { ...phone, confirmed: false }];
        while (list.length > MAX_PHONES) list.splice(Math.max(0, list.findIndex((p) => !p.confirmed)), 1);
        config.phones = list;
      });
      return phone;
    },
    signedIn(id) {
      if (config.phones.find((p) => p.id === id)?.confirmed !== false) return;
      change(() => {
        config.phones.find((p) => p.id === id)!.confirmed = true;
        config.pairSecret = randomBytes(32).toString('hex');
      });
    },
    reset() {
      change(() => {
        config.token = randomBytes(16).toString('hex');
        config.pairSecret = randomBytes(32).toString('hex');
        config.phones = [];
      });
    },
  };
}
