import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { EXTRAS_PLUGIN } from './native/extras';
import type { SentItem } from './protocol';
import { Session } from './session';

type Text = { text?: string; error?: string };

/** "From the laptop": a link to open, or a text to copy. */
@Component({
  selector: 'app-sent-card',
  template: `
    @for (it of items(); track it.id) {
      <article class="glass card">
        <h2>From the laptop</h2>
        @if (it.kind === 'link') {
          <p class="what" dir="ltr">{{ it.url }}</p>
          <button class="btn" type="button" (click)="open(it.url)">Open</button>
        } @else if (texts()[it.id]; as t) {
          @if (t.text !== undefined) {
            <p class="what text" dir="auto">{{ t.text }}</p>
            <button class="btn" type="button" (click)="copy(t.text)">Copy</button>
          } @else { <p class="hint" role="status">{{ t.error }}</p> }
        } @else { <p class="hint" role="status">Getting it from your laptop…</p> }
      </article>
    }`,
  styles: `
    :host { display: block; }
    .card { display: grid; gap: var(--s2); padding: var(--card-pad); margin-bottom: var(--gap); }
    h2, .hint { margin: 0; }
    .what { margin: 0; overflow-wrap: anywhere; }
    .text { white-space: pre-wrap; max-height: 9em; overflow: auto; }`,
})
export class SentCard {
  private readonly session = inject(Session);
  private readonly extras = inject(EXTRAS_PLUGIN);
  protected readonly items = () => this.session.conn.sent?.() ?? [];
  protected readonly texts = signal<Record<string, Text>>({});
  private readonly seen = new Set<string>();
  private readonly asked = new Set<string>();

  private readonly unseen = new Set<string>(); // shown while the app was out of view: the notification stays

  constructor() {
    const look = () => { if (document.visibilityState === 'visible') for (const id of [...this.unseen]) this.shown(id); };
    document.addEventListener('visibilitychange', look);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', look));
    effect(() => {
      const online = this.session.conn.state() === 'online';
      const list: SentItem[] = this.items();
      untracked(() => {
        for (const it of list) {
          if (it.kind === 'link') this.shown(it.id);
          else if (online && !this.asked.has(it.id)) { this.asked.add(it.id); void this.fetch(it.id); }
        }
      });
    });
  }

  private shown(id: string): void {
    if (this.seen.has(id)) return;
    if (document.visibilityState !== 'visible') { this.unseen.add(id); return; }
    this.unseen.delete(id);
    this.seen.add(id);
    void this.extras?.sentSeen({ id }).catch(() => undefined);
  }

  private async fetch(id: string): Promise<void> {
    let out: Text;
    try {
      const r = (await this.session.conn.send('sent.get', { id })) as { text?: unknown } | null;
      out = typeof r?.text === 'string' ? { text: r.text } : { error: "That isn't there any more." };
    } catch (e) {
      out = { error: (e as Error).message };
    }
    this.texts.update((t) => ({ ...t, [id]: out }));
    if (out.text !== undefined) this.shown(id);
  }

  protected async open(url: string): Promise<void> {
    try {
      if (this.extras) await this.extras.openLink({ url });
      else window.open(url, '_blank', 'noopener');
    } catch (e) { this.session.say((e as Error).message, true); }
  }

  protected async copy(text: string): Promise<void> {
    try {
      if (this.extras) await this.extras.copy({ text });
      else await navigator.clipboard.writeText(text);
      this.session.say('Copied to this phone.');
    } catch { this.session.say("Couldn't copy. Press and hold the text to select it.", true); }
  }
}
