import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ScrollFade } from './scroll-fade';
import { fitWithin, timeAgo } from './cliputil';
import type { ClipFull, ClipItem } from './protocol';
import { SAVE_FILE, savedText } from './save-file';
import { openOnLaptop, webLink } from './send-link';
import { Session } from './session';

const FULL_TIMEOUT_MS = 30_000; // a big full picture takes longer than a normal command over Wi-Fi
const MAX_SIDE = 2048; // phone photos are shrunk to this before sending

@Component({
  selector: 'app-clipboard',
  imports: [ScrollFade],
  template: `
    <section class="send glass">
      <textarea #box dir="auto" rows="3" aria-label="Text to send to your laptop" placeholder="Type or paste text to send to your laptop" (input)="typed.set(box.value)"></textarea>
      <div class="actions">
        <button class="btn" [disabled]="busy()" (click)="sendText(box)">Send text</button>
        @if (link()) { <button class="btn open" [disabled]="busy()" (click)="openLink(box)">Open on laptop</button> }
        <button class="btn ghost" [disabled]="busy()" (click)="pasteFromPhone(box)">Paste from phone</button>
      </div>
      <input #file type="file" accept="image/*" hidden (change)="photo(file)" />
      <button class="btn ghost" [disabled]="busy()" (click)="file.click()">Send a photo</button>
      <p class="hint">Whatever you send is ready to paste (Ctrl+V) on your laptop.</p>
    </section>

    <h2>On your laptop's clipboard</h2>
    <div class="scroll-area clips">
    @for (it of conn().clips(); track it.id) {
      <article class="item glass" [attr.aria-busy]="busyId() === it.id ? 'true' : null" animate.enter="item-in" animate.leave="item-out">
        <header>
          <span class="who" [class.phone]="it.from === 'phone'">{{ it.from === 'phone' ? 'From this phone' : 'From your laptop' }}</span>
          <span class="when">{{ ago(it) }}</span>
          <button class="x rip" aria-label="Remove from history" (click)="remove(it)">✕</button>
        </header>
        @if (it.kind === 'text') { <p class="txt" dir="auto">{{ it.text }}</p> } @else { <img [src]="it.image" alt="Copied picture" /> }
        <footer>
          <button class="btn ghost small" [disabled]="busyId() === it.id" (click)="copyToPhone(it)">Copy to phone</button>
          <button class="btn ghost small" [disabled]="busyId() === it.id" (click)="putOnLaptop(it)">Put on laptop</button>
          @if (it.kind === 'image') { <button class="btn ghost small" [disabled]="busyId() === it.id" (click)="save(it)">{{ savingId() === it.id ? 'Saving…' : 'Save' }}</button> }
        </footer>
      </article>
    } @empty {
      <p class="empty">Nothing here yet. Copy something on your laptop (Ctrl+C) and it shows up, text or pictures. Send things the other way with the box above.</p>
    }
    </div>`,
  styles: `
    :host { display: block; }
    .send { display: grid; gap: var(--gap); padding: var(--card-pad); }
    .clips { padding: var(--s2) var(--s2) var(--s5); margin: calc(var(--s2) * -1) calc(var(--s2) * -1) 0; } /* room for the card shadows inside the scroll box */
    textarea { width: 100%; padding: var(--s4); background: var(--panel); color: var(--text); border: 1px solid var(--line); border-radius: 16px; font: 400 16px/1.4 Barlow, sans-serif; resize: vertical; min-height: 84px; }
    textarea:focus { outline: none; border-color: var(--mint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--mint) 15%, transparent); }
    .actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--gap); }
    .actions .btn { padding: 0 var(--s3); white-space: nowrap; }
    .actions .open ~ .btn { grid-column: 1 / -1; }
    .hint, .empty { margin: 0; font-size: 14px; color: var(--dim); }
    .empty { margin-top: var(--s4); }
    h2 { margin: var(--s5) 0 0; font: 600 15px/1 Barlow, sans-serif; color: var(--dim); }
    .item { margin-top: var(--gap); padding: var(--card-pad); display: grid; gap: var(--gap); }
    header { display: flex; align-items: center; gap: var(--s2); font-size: 13px; color: var(--dim); }
    .who { padding: 2px 10px; border-radius: 99px; border: 1px solid var(--line); color: var(--mint-text); }
    .who.phone { color: var(--sky-text); }
    .when { flex: 1; }
    .x { width: var(--tap); height: var(--tap); border: 0; border-radius: 50%; background: none; color: var(--dim); font-size: 16px; cursor: pointer; }
    .x:focus-visible { outline: 2px solid var(--mint); }
    .txt { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
    img { width: 100%; max-height: 240px; object-fit: contain; border-radius: 14px; background: var(--panel); }
    footer { display: flex; flex-wrap: wrap; gap: var(--s2); }
    .small { width: auto; min-height: var(--tap); padding: 0 var(--s4); font-size: 14px; }
`,
})
export class ClipboardTab {
  private readonly session = inject(Session);
  protected readonly conn = () => this.session.conn;
  protected readonly busy = signal(false);
  protected readonly busyId = signal<number | null>(null); // the card whose full picture is being fetched
  protected readonly savingId = signal<number | null>(null); // the card being saved, from the fetch to the last byte
  private readonly saveFile = inject(SAVE_FILE);
  private readonly now = signal(Date.now());
  protected readonly typed = signal(''); // what is in the box
  protected readonly link = computed(() => webLink(this.typed()));

  constructor() {
    const id = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
  }

  protected ago = (it: ClipItem) => timeAgo(it.at, this.now());

  protected async sendText(box: HTMLTextAreaElement): Promise<void> {
    if (!box.value.trim()) { this.tell('Type or paste something first.', true); return; }
    if (await this.cmd('clip.send', { kind: 'text', text: box.value }, 'Sent. Ready to paste on your laptop.')) this.fill(box, '');
  }

  protected async openLink(box: HTMLTextAreaElement): Promise<void> {
    if (await openOnLaptop(this.session, box.value)) this.fill(box, '');
  }

  private fill(box: HTMLTextAreaElement, text: string): void {
    box.value = text;
    this.typed.set(text);
  }

  protected async pasteFromPhone(box: HTMLTextAreaElement): Promise<void> {
    try {
      // a picture on the phone's clipboard is sent straight away; text goes into the box so you can check it first
      const entries = await navigator.clipboard.read();
      for (const e of entries) {
        const type = e.types.find((t) => t.startsWith('image/'));
        if (type) { await this.sendImage(await e.getType(type)); return; }
      }
      this.fill(box, await navigator.clipboard.readText());
    } catch {
      this.tell("Couldn't read the phone's clipboard. Press and hold in the box and choose Paste.", true);
    }
  }

  protected async photo(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0];
    input.value = '';
    if (f) await this.sendImage(f);
  }

  private async sendImage(blob: Blob): Promise<void> {
    this.busy.set(true);
    try {
      const bmp = await createImageBitmap(blob);
      const { w, h } = fitWithin(bmp.width, bmp.height, MAX_SIDE);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
      await this.cmd('clip.send', { kind: 'image', image: c.toDataURL('image/jpeg', 0.85) }, 'Photo sent. Ready to paste on your laptop.');
    } catch {
      this.tell("Couldn't read that picture.", true);
    } finally {
      this.busy.set(false);
    }
  }

  protected async copyToPhone(it: ClipItem): Promise<void> {
    if (it.kind === 'text') {
      try { await navigator.clipboard.writeText(it.text); this.tell('Copied to this phone.', false); }
      catch { this.tell("Couldn't copy. Press and hold the text to select it.", true); }
      return;
    }
    await this.withFull(it.id, async (full) => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await this.toPng(full) })]); // Android only accepts PNG here
        this.tell('Copied to this phone.', false);
      } catch {
        this.tell("Couldn't copy the picture. Use Save instead.", true);
      }
    });
  }

  /** Fetches the full picture for one card (busy meanwhile); a failure shows the agent's message. */
  private async withFull(id: number, then: (image: string) => Promise<void>): Promise<void> {
    if (this.busyId() !== null) return;
    this.busyId.set(id);
    try {
      let full: ClipFull;
      try { full = (await this.conn().send('clip.get', { id }, FULL_TIMEOUT_MS)) as ClipFull; }
      catch (e) { this.tell((e as Error).message, true); return; }
      await then(full.image);
    } finally {
      this.busyId.set(null);
    }
  }

  protected putOnLaptop(it: ClipItem): void { void this.cmd('clip.use', { id: it.id }, 'Copied on your laptop.'); }
  protected remove(it: ClipItem): void { void this.cmd('clip.delete', { id: it.id }); }

  protected async save(it: ClipItem): Promise<void> {
    if (it.kind !== 'image' || this.busyId() !== null) return;
    this.savingId.set(it.id);
    await this.withFull(it.id, async (full) => {
      try {
        const blob = await (await fetch(full)).blob();
        const { where } = await this.saveFile(blob, `dashy-${it.id}.${blob.type.split('/')[1] ?? 'png'}`);
        if (where) this.tell(savedText(where), false);
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') this.tell("Couldn't save the picture.", true); // closing the share sheet is not an error
      }
    });
    this.savingId.set(null);
  }

  private async toPng(dataUrl: string): Promise<Blob> {
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
  }

  private async cmd(name: string, args: Record<string, unknown>, okText?: string): Promise<boolean> {
    try {
      await this.conn().send(name, args);
      if (okText) this.tell(okText, false);
      return true;
    } catch (e) {
      this.tell((e as Error).message, true);
      return false;
    }
  }

  private tell(text: string, bad: boolean): void { this.session.say(text, bad); }
}
