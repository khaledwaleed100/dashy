// Keeps the icon beside the clock (trayScript.ts, with the panel in trayPanel.cs) running. If it can't, one line is logged and everything else
// carries on: starting Dashy again still opens the window, and Settings has Quit.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TRAY_PS1 } from './trayScript.ts';
import type { SpawnFn } from './windowsScreen.ts';

export type PanelEvent = { kind: 'ready' | 'open' | 'closed' } | { kind: 'action'; action: string; id?: string };
export type TrayCommand = 'open' | 'pair' | 'quit';
export type WidgetEvent = { kind: 'open' | 'closed' } | { kind: 'moved'; x: number; y: number };
export type WidgetState = { on: boolean; x?: number; y?: number; connected: boolean }; // x, y: screen pixels
export type Tray = { start(): void; balloon(text: string, tag?: string): boolean; widget?(o: WidgetState): void; panel?(line: string): boolean; stop(): Promise<void> };

const RESTARTS = 3, AGAIN = 2000, STUCK = 1000, MAX_LINE = 200;
const TAG = /^[a-z0-9]{1,32}$/;
const PANEL_ACTION = /^panel (?:(full|files|link|ring|add)|(cancel|receive|decline|copy) ([A-Za-z0-9_-]{1,64}))$/;
const PANEL_CS = fileURLToPath(new URL('./trayPanel.cs', import.meta.url)); // read by the helper itself

export function createTray(o: {
  icon: string; onCommand: (c: TrayCommand) => void; onBalloon?: (tag: string) => void; onWidget?: (e: WidgetEvent) => void; onPanel?: (e: PanelEvent) => void; spawn?: SpawnFn; log?: (m: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
}): Required<Tray> {
  const { spawn = nodeSpawn as SpawnFn, onCommand } = o;
  const log = o.log ?? ((m: string) => console.warn(`[${new Date().toLocaleTimeString()}] ${m}`));
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  let running = false, ready = false, restarts = 0, child: ChildProcess | undefined;
  let widget: WidgetState | undefined; // kept, so a restarted helper shows it again

  const sendWidget = () => {
    if (!widget || !child?.stdin) return;
    const { on, x, y, connected } = widget;
    const at = Number.isFinite(x) && Number.isFinite(y) ? `${Math.round(x!)} ${Math.round(y!)}` : '- -';
    child.stdin.write(`widget ${connected ? 'connected' : 'alone'}\n${on ? `widget on ${at}` : 'widget off'}\n`);
  };

  const take = (line: string) => {
    const press = PANEL_ACTION.exec(line);
    if (line === 'ready') { ready = true; o.onPanel?.({ kind: 'ready' }); }
    else if (line === 'panel-open') o.onPanel?.({ kind: 'open' });
    else if (line === 'panel-closed') o.onPanel?.({ kind: 'closed' });
    else if (press) o.onPanel?.({ kind: 'action', action: press[1] ?? press[2], id: press[3] });
    else if (line === 'open' || line === 'pair' || line === 'quit') onCommand(line);
    else if (line === 'widget-open') o.onWidget?.({ kind: 'open' });
    else if (line === 'widget-closed') {
      if (widget) widget.on = false;
      o.onWidget?.({ kind: 'closed' });
    } else {
      const moved = /^widget-moved (-?\d{1,6}) (-?\d{1,6})$/.exec(line);
      if (moved) {
        const x = Number(moved[1]), y = Number(moved[2]);
        if (widget) Object.assign(widget, { x, y });
        o.onWidget?.({ kind: 'moved', x, y });
      } else if (line.startsWith('balloon ') && TAG.test(line.slice(8))) {
        if (o.onBalloon) o.onBalloon(line.slice(8));
        else onCommand('open');
      }
    }
  };

  const launch = () => {
    if (!running) return;
    let mine: ChildProcess | undefined, over = false, rest = '';
    const gone = () => {
      if (over) return;
      over = true;
      if (!running || child !== mine) return;
      child = undefined;
      ready = false;
      o.onPanel?.({ kind: 'closed' });
      if (restarts >= RESTARTS) return log('The icon beside the clock could not be shown. Start Dashy again to see its window.');
      if (restarts++ === 0) log('The icon beside the clock stopped; Dashy will try again.');
      setTimer(launch, AGAIN);
    };
    try {
      mine = child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', TRAY_PS1],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, DASHY_PANEL: PANEL_CS } });
    } catch {
      child = undefined;
      return gone();
    }
    mine.on('error', gone);
    mine.on('close', gone);
    mine.stdin?.on('error', () => {});
    mine.stdin?.write(`icon ${o.icon}\n`);
    sendWidget();
    mine.stdout?.on('data', (d: Buffer) => {
      if (!running || child !== mine) return;
      const parts = (rest + d.toString('latin1')).split('\n');
      rest = parts.pop()!.slice(-MAX_LINE);
      for (const part of parts) take(part.replace(/\r$/, ''));
    });
  };

  return {
    start() {
      if (running) return;
      running = true;
      launch();
    },
    // false: there is no icon to say it from.
    // A click on a tagged balloon comes back as onBalloon(tag); on any other it opens the window.
    balloon(text, tag) {
      if (!ready || !child?.stdin) return false;
      child.stdin.write(`balloon ${tag && TAG.test(tag) ? tag : '-'} ${text.replace(/[\r\n]+/g, ' ')}\n`);
      return true;
    },
    panel(line) {
      if (!ready || !child?.stdin) return false;
      child.stdin.write(`panel ${line.replace(/[\r\n]+/g, ' ')}\n`);
      return true;
    },
    widget(next) {
      widget = { on: next.on, connected: next.connected, x: next.x ?? widget?.x, y: next.y ?? widget?.y };
      sendWidget();
    },
    // Closing stdin lets the helper take its icon away; a killed one would leave a ghost until the mouse passed over it.
    stop() {
      running = false;
      ready = false;
      const c = child;
      child = undefined;
      if (!c) return Promise.resolve();
      return new Promise<void>((done) => {
        c.on('close', () => done());
        c.on('error', () => done());
        setTimer(() => { try { c.kill(); } catch { /* already gone */ } done(); }, STUCK);
        c.stdin?.end();
      });
    },
  };
}
