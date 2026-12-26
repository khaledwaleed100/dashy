// What the panel by the clock shows (trayPanel.cs draws it) and what its buttons do. The rules are the window's:
// state and actions are ui/api.ts's. A state is one line: records split by U+001E, their fields by U+001F.
import type { UiApi, UiState } from './ui/api.ts';

const RECORD = '\x1e', FIELD = '\x1f', EVERY = 800;
// controls, line breaks and the marks that turn text around (they can make "exe.jpg" out of "gpj.exe")
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

const clean = (s: string, max = 80): string => {
  const all = [...s.replace(UNSAFE, ' ').trim()];
  return all.length > max ? all.slice(0, max - 1).join('') + '…' : all.join('');
};
// a file name loses its middle, never its end: the end says what kind of file it is
const file = (s: string, max: number): string => {
  const all = [...clean(s, Infinity)];
  return all.length > max ? `${all.slice(0, max - 11).join('')}…${all.slice(-10).join('')}` : all.join('');
};
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 10485760 ? `${(n / 1048576).toFixed(1)} MB` : n < 1073741824 ? `${Math.round(n / 1048576)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const left = (s: number) => (s < 60 ? many(Math.max(1, Math.round(s)), 'second') : s < 3600 ? many(Math.round(s / 60), 'minute') : many(Math.round(s / 3600), 'hour')) + ' left';
const degrees = (temp: number | null | undefined, load: number | null | undefined) => (temp != null ? `${Math.round(temp)}°` : load != null ? `${Math.round(load)}%` : '–');
const title = (t: UiState['transfers'][number]) => (t.count === 1 ? file(t.files[0]?.name ?? 'file', 32) : many(t.count, 'file'));
const flag = (v: boolean) => (v ? '1' : '0');

export function panelLine(s: UiState, secret: string | string[] = ''): string {
  const out: string[][] = [['look', s.look.theme, s.look.mode, flag(s.look.photo !== null)]];
  const live = s.transfers.filter((t) => t.state === 'running' || t.state === 'waiting' || t.state === 'asking');
  const phones = s.phones || s.background;
  const name = phones === 1 ? clean(s.phoneName ?? live.find((t) => t.phone)?.phone ?? '', 14) : '';
  out.push(['head', phones === 0 ? 'No phone connected' : phones > 1 ? `${phones} phones are connected` : `${name || 'Your phone'} is connected`, flag(phones > 0)]);

  const offer = live.find((t) => t.state === 'asking' && t.dir === 'in');
  const moving = live.filter((t) => t.state !== 'asking');
  const t = moving[0] ?? live[0];
  if (offer) {
    const shown = offer.files.slice(0, offer.count > 3 ? 2 : 3).map((f) => file(f.name, 44));
    if (offer.count > shown.length) shown.push(`and ${offer.count - shown.length} more`);
    const answer = offer.secondsLeft == null ? '' : `, ${offer.secondsLeft} s to answer`;
    out.push(['offer', offer.id, `${clean(offer.phone, 30) || 'Your phone'} wants to send ${many(offer.count, 'file')}`, size(offer.total) + answer, ...shown]);
  } else if (t) {
    const pct = t.total ? Math.min(100, Math.floor((t.done / t.total) * 100)) : 0;
    let detail = t.state === 'asking' ? 'Waiting for your phone to say yes' : t.state === 'waiting' ? `${pct}%, waiting for the connection`
      : [`${pct}%`, t.rate == null ? '' : `${size(t.rate)} a second`, t.left == null ? '' : left(t.left)].filter(Boolean).join(', ');
    if (live.length > 1) detail += `, and ${live.length - 1} more`;
    out.push(['xfer', t.id, title(t), detail, String(pct), t.dir, flag(t.state === 'running')]);
  }

  out.push(['can', flag(s.can.files), flag(s.can.link), flag(s.can.ring), s.ring]);
  const r = s.reading;
  out.push(['stats', degrees(r?.cpuTemp, r?.cpu), degrees(r?.gpuTemp, r?.gpu), r?.battery ? `${Math.round(r.battery.percent)}%` : '–']);
  if (s.clips.on) {
    out.push(['copies']);
    const items = s.clips.items.filter((c) => ![secret].flat().some((x) => x && c.text?.includes(x))).slice(0, 2);
    for (const c of items) out.push(['copy', c.id, c.kind === 'text' ? clean(c.text ?? '') : 'Copied picture', flag(c.kind === 'text' ? s.can.link : s.can.files)]);
  }
  return out.map((f) => f.join(FIELD)).join(RECORD);
}

export function createPanel(o: {
  api: Pick<UiApi, 'state' | 'actions'>;
  send(line: string): boolean; // to the tray helper
  show(page?: 'link' | 'phones'): void; // the full window
  say(text: string): void;
  secret?: () => string | string[];
  every?: (fn: () => void) => () => void; // returns what stops it
}) {
  const every = o.every ?? ((fn: () => void) => { const h = setInterval(fn, EVERY); h.unref(); return () => clearInterval(h); });
  let stop: (() => void) | null = null, last = '', ringing = false, turn = 0, asking = false, again = false, picking = false;

  // one question at a time; an answer for a panel that has closed since is dropped
  const update = async () => {
    if (asking) { again = true; return; }
    asking = true;
    const mine = turn;
    try {
      const s = await o.api.state();
      if (mine === turn) {
        ringing = s.ring === 'ringing';
        const line = panelLine(s, o.secret?.());
        if (line !== last && o.send(line)) last = line;
      }
    } catch { /* the next turn tries again */ }
    asking = false;
    if (again) { again = false; void update(); }
  };

  const run = async (path: string, body: Record<string, unknown>) => {
    try { await o.api.actions[path](body); } catch (e) {
      // a system error can name a path
      o.say((e as NodeJS.ErrnoException).code ? "That didn't work." : (e as Error).message);
    }
    last = ''; // the panel greys a pressed button until it hears again
    if (stop) void update();
  };

  return {
    // one state with the panel shut, so the first opening isn't empty
    once(): void { last = ''; void update(); },
    opened(): void {
      if (stop) return;
      last = '';
      stop = every(() => void update());
      void update();
    },
    closed(): void {
      stop?.();
      stop = null;
      turn++;
    },
    action(action: string, id?: string): void {
      if (!stop) return;
      if (action === 'full') return o.show();
      if (action === 'link') return o.show('link');
      if (action === 'add') return o.show('phones');
      if (action === 'ring') return void run('/api/ring', { on: !ringing });
      if (action === 'files') {
        if (picking) return;
        picking = true;
        return void run('/api/send/pick', {}).finally(() => { picking = false; });
      }
      if (!id) return;
      if (action === 'cancel') void run('/api/transfers/cancel', { id });
      else if (action === 'receive' || action === 'decline') void run('/api/transfers/answer', { id, accept: action === 'receive' });
      else if (action === 'copy') void run('/api/clips/send', { id });
    },
  };
}
