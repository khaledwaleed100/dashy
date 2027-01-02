// Who may connect, and with which key. The QR code's secret lets a new phone in once; the laptop then gives it a key
// of its own. Keys are never printed or logged.
import { createHash, randomBytes } from 'node:crypto';
import type { Config } from './config.ts';

const MAX_PHONES = 8, MAX_UNUSED = 4; // unused: keys handed out whose phone has not yet signed in with them

export const localKey = (token: string) => createHash('sha256').update(`dashy local${token}`).digest();

export type Keyring = {
  psk(id: string): Buffer | null; // the 32-byte key for 'pair', 'local' or a phone's id
  enrol(): { id: string; key: string };
  signedIn(id: string): boolean; // true the first time a new phone uses its key: it has joined, and the QR secret is replaced
  reset(): void; // "New code": every phone has to scan again
  confirmedKeys(): Buffer[]; // of the phones that have joined
};

export function createKeyring(config: Config, save: () => void): Keyring {
  // Saved, or not changed at all.
  const change = (edit: () => void) => {
    const before = { token: config.token, pairSecret: config.pairSecret, phones: config.phones.map((p) => ({ ...p })), ...(config.away ? { away: config.away } : {}) };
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
        // a phone that has joined is never removed by one that may not finish
        const unused = config.phones.filter((p) => !p.confirmed).slice(1 - MAX_UNUSED);
        config.phones = [...config.phones.filter((p) => p.confirmed), ...unused, { ...phone, confirmed: false }];
      });
      return phone;
    },
    signedIn(id) {
      const phone = config.phones.find((p) => p.id === id);
      if (!phone) return false;
      // the list is kept in the order the phones were last used
      const joined = () => config.phones.filter((p) => p.confirmed && p.id !== id);
      if (phone.confirmed) {
        if (config.phones.filter((p) => p.confirmed).at(-1)?.id !== id) change(() => { config.phones = [...joined(), phone, ...config.phones.filter((p) => !p.confirmed)]; });
        return false;
      }
      // whatever else was made with the same QR secret goes with it
      change(() => {
        config.phones = [...joined(), { ...phone, confirmed: true }].slice(-MAX_PHONES);
        config.pairSecret = randomBytes(32).toString('hex');
      });
      return true;
    },
    confirmedKeys: () => config.phones.filter((p) => p.confirmed).map((p) => Buffer.from(p.key, 'hex')),
    reset() {
      change(() => {
        if (config.away) config.away = { ...config.away, secret: randomBytes(32).toString('hex') }; // a new room too
        config.token = randomBytes(16).toString('hex');
        config.pairSecret = randomBytes(32).toString('hex');
        config.phones = [];
      });
    },
  };
}
