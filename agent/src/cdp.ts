import WebSocket from 'ws';

export type Cdp = {
  evaluate<T = unknown>(expression: string, userGesture?: boolean): Promise<T>;
  navigate(url: string): Promise<void>;
  onClose(cb: () => void): void;
  close(): void;
};

// Minimal Chrome DevTools Protocol client: just enough to run page scripts and navigate.
export function connectCdp(wsUrl: string, opts: { timeoutMs?: number } = {}): Promise<Cdp> {
  const { timeoutMs = 5000 } = opts;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
    let nextId = 1;
    const pending = new Map<number, { resolve(r: any): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
    const closeCbs: (() => void)[] = [];

    const call = (method: string, params: object): Promise<any> =>
      new Promise((res, rej) => {
        if (ws.readyState !== WebSocket.OPEN) return rej(new Error('CDP_CLOSED'));
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); rej(new Error('The laptop took too long to respond.')); }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.on('message', (d) => {
      let m: { id?: number; result?: any; error?: { message: string } };
      try { m = JSON.parse(d.toString()); } catch { return; } // events and junk are ignored
      const p = m.id !== undefined ? pending.get(m.id) : undefined;
      if (!p) return;
      pending.delete(m.id!); clearTimeout(p.timer);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    });
    ws.on('close', () => {
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP_CLOSED')); }
      pending.clear();
      closeCbs.forEach((cb) => cb());
    });
    ws.on('error', (e) => reject(e));
    ws.on('open', () => resolve({
      async evaluate<T>(expression: string, userGesture = false) {
        const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'Script failed.');
        return r.result?.value as T;
      },
      async navigate(url: string) {
        const r = await call('Page.navigate', { url });
        if (r.errorText) throw new Error(`Could not open the page: ${r.errorText}`);
      },
      onClose: (cb) => { closeCbs.push(cb); },
      close: () => ws.close(),
    }));
  });
}
