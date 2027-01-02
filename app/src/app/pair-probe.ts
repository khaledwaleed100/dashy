import { InjectionToken } from '@angular/core';
import type { Pairing } from './protocol';
import { secureSocket } from './secure-socket';

export type ProbeStep = 'opening' | 'checking' | 'done';
export type ProbeResult = { ok: true; name: string | null } | { ok: false; reason: 'unreachable' | 'badCode' | 'other' };

export const PAIR_MESSAGES: Record<'unreachable' | 'badCode' | 'other' | 'refused' | 'awayOff' | 'awayLimit', string> = {
  unreachable: "Can't reach your laptop. Make sure Rabtix is running on it and both are on the same Wi‑Fi. If Windows asked about the firewall, allow Rabtix on private networks. If the laptop restarted or changed Wi‑Fi, its address may have changed: scan its QR code again.",
  badCode: 'That code is old. Scan the QR code on your laptop again.',
  awayOff: 'Your laptop is off, asleep, or has away from home turned off.',
  awayLimit: 'Away from home is used up for today. It works again tomorrow; at home nothing changes.',
  refused: "Your laptop didn't accept this phone. If you made a new code, scan it again.",
  other: 'Something went wrong while connecting. Try again.',
};

/** Open a short-lived socket to the laptop and log in, to learn why pairing would fail. Always closes its socket. */
export function probePairing(
  p: Pairing,
  onStep: (s: ProbeStep) => void,
  opts: { socketFactory?: (url: string, p: Pairing) => WebSocket; openTimeoutMs?: number; readyTimeoutMs?: number } = {},
): Promise<ProbeResult> {
  const factory = opts.socketFactory ?? ((_url: string, pairing: Pairing) => secureSocket(pairing));
  return new Promise((resolve) => {
    let settled = false;
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ws: WebSocket;
    const finish = (r: ProbeResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { ws?.close(); } catch {}
      resolve(r);
    };
    onStep('opening');
    try { ws = factory(p.url, p); } catch { finish({ ok: false, reason: 'unreachable' }); return; }
    timer = setTimeout(() => finish({ ok: false, reason: 'unreachable' }), opts.openTimeoutMs ?? 8000);
    ws.onopen = () => {
      opened = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => finish({ ok: false, reason: 'other' }), opts.readyTimeoutMs ?? 6000);
      onStep('checking');
      ws.send(JSON.stringify({ type: 'hello' }));
    };
    ws.onmessage = (e) => {
      let m: { type?: string; name?: unknown };
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m?.type === 'ready') {
        onStep('done');
        finish({ ok: true, name: typeof m.name === 'string' && m.name ? m.name : null });
      }
    };
    ws.onerror = () => {}; // close always follows
    ws.onclose = (e) => {
      if (!opened) finish({ ok: false, reason: 'unreachable' });
      else if (e?.code === 1008 && e.reason === 'unauthorized') finish({ ok: false, reason: 'badCode' });
      else finish({ ok: false, reason: 'other' });
    };
  });
}

/** Injectable so pages can be tested without sockets. */
export const PAIR_PROBE = new InjectionToken<typeof probePairing>('pair-probe', { providedIn: 'root', factory: () => probePairing });
