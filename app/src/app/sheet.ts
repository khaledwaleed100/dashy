import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injectable, effect, inject, input, model, signal, untracked, viewChild } from '@angular/core';

/** Tracks the open sheets so Android Back can close the top one, and keeps the page behind them still. */
@Injectable({ providedIn: 'root' })
export class Sheets {
  private readonly stack: (() => void)[] = [];
  private readonly count = signal(0);
  readonly openCount = this.count.asReadonly();

  register(close: () => void): () => void {
    this.stack.push(close);
    this.sync();
    return () => {
      const i = this.stack.indexOf(close);
      if (i >= 0) this.stack.splice(i, 1);
      this.sync();
    };
  }

  closeTop(): boolean {
    const top = this.stack[this.stack.length - 1];
    if (!top) return false;
    top();
    return true;
  }

  private sync(): void {
    this.count.set(this.stack.length);
    document.documentElement.classList.toggle('sheet-open', this.stack.length > 0);
  }
}

@Component({
  selector: 'app-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div class="backdrop" (click)="open.set(false)"></div>
      <div #panel class="sheet" role="dialog" aria-modal="true" [attr.aria-label]="title()" tabindex="-1" (keydown.escape)="open.set(false)" (keydown.tab)="trap($event)" (keydown.shift.tab)="trap($event)">
        <div class="grab" aria-hidden="true"></div>
        <h3>{{ title() }}</h3>
        <ng-content />
      </div>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; z-index: 10; background: rgba(0, 0, 0, .45); animation: fade .2s var(--ease); }
    .sheet {
      position: fixed; z-index: 11; left: 0; right: 0; bottom: 0; max-height: 85dvh; overflow-y: auto; overscroll-behavior: contain; outline: none;
      padding: 10px var(--page-x) calc(var(--s5) + var(--sab, 0px)); border-radius: 28px 28px 0 0;
      background: var(--tabbar); color: var(--text); border-top: 1px solid var(--glass-border);
      -webkit-backdrop-filter: blur(30px) saturate(1.6); backdrop-filter: blur(30px) saturate(1.6); box-shadow: 0 -10px 30px var(--shadow);
      animation: up .28s var(--ease);
    }
    .grab { width: 40px; height: 5px; border-radius: 5px; background: var(--text); opacity: .3; margin: 0 auto 12px; }
    h3 { margin: 0 0 10px; font-size: 15px; }
    @keyframes up { from { transform: translateY(100%); } }
    @keyframes fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .backdrop, .sheet { animation: none; } }
  `,
})
export class Sheet {
  readonly open = model(false);
  readonly title = input.required<string>();
  private readonly sheets = inject(Sheets);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private unregister: (() => void) | null = null;
  private opener: HTMLElement | null = null;

  constructor() {
    effect(() => {
      const el = this.panel()?.nativeElement;
      if (this.open() && el) {
        untracked(() => {
          if (this.unregister) return;
          this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          this.unregister = this.sheets.register(() => this.open.set(false));
          el.focus();
        });
      } else if (!this.open()) {
        untracked(() => this.release());
      }
    });
    inject(DestroyRef).onDestroy(() => this.release(false));
  }

  /** Keep Tab / Shift+Tab inside the open sheet: wrap from the last control to the first and back. */
  protected trap(e: Event): void {
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !(el as HTMLButtonElement).disabled);
    if (!items.length) { e.preventDefault(); return; }
    const back = (e as KeyboardEvent).shiftKey;
    const at = document.activeElement;
    const edge = back ? items[0] : items[items.length - 1];
    if (at === panel && back) { e.preventDefault(); items[items.length - 1].focus(); }
    else if (at === edge || !panel.contains(at)) { e.preventDefault(); (back ? items[items.length - 1] : items[0]).focus(); }
  }

  private release(restore = true): void {
    if (!this.unregister) return;
    this.unregister();
    this.unregister = null;
    if (restore) this.opener?.focus();
    this.opener = null;
  }
}
