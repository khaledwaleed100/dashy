import { Component, computed, effect, inject, signal } from '@angular/core';
import { bytes } from '../format';
import { HoldButton } from '../hold-button';
import { PageHead } from '../page-head';
import type { TaskGroup } from '../protocol';
import { ScrollFade } from '../scroll-fade';
import { Session } from '../session';
import { filterTasks, sortTasks, type TaskSort } from '../tasks-util';

@Component({
  selector: 'app-tasks-page',
  imports: [PageHead, HoldButton, ScrollFade],
  template: `
    <app-page-head section="tasks" />
    <input class="search" type="search" aria-label="Search running programs" placeholder="Search programs" autocomplete="off"
      [value]="query()" (input)="query.set($any($event.target).value)" />
    <div class="sort" role="radiogroup" aria-label="Sort by">
      @for (o of sorts; track o.id) {
        <button class="chip" role="radio" [attr.aria-checked]="sort() === o.id" [class.on]="sort() === o.id" (click)="sort.set(o.id)">{{ o.label }}</button>
      }
    </div>
    <div class="scroll-area list">
      @for (t of shown(); track t.name) {
        <section class="glass task">
          <span class="tile" aria-hidden="true">{{ t.name.charAt(0).toUpperCase() }}</span>
          <div class="info">
            <b class="nm">{{ t.name }}@if (t.count > 1) { <small> · {{ t.count }} processes</small> }</b>
            <small>CPU {{ t.cpu }}% · {{ bytes(t.mem) }}</small>
          </div>
          <div class="acts">
            <button class="btn ghost front" (click)="front(t)">Bring to front</button>
            @if (t.canEnd) {
              <span class="ghostlike"><app-hold-button label="End task" (confirmed)="end(t)" /></span>
            } @else {
              <span class="self">Dashy</span>
            }
          </div>
        </section>
      } @empty {
        <p class="hint" role="status">{{ loaded() ? 'No matching programs.' : 'Reading your laptop…' }}</p>
      }
    </div>
    <p class="hint">Closing a program loses its unsaved work. Closing parts of Windows can disturb the laptop.</p>`,
  styles: `
    :host { display: block; }
    .search { width: 100%; min-height: var(--tap); padding: 0 var(--s4); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 500 16px Barlow, sans-serif;
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .sort { display: flex; gap: var(--s2); margin: var(--s3) 0; }
    .chip { flex: 1; min-height: var(--tap); border-radius: 16px; border: 1px solid var(--glass-border); background: var(--glass); color: var(--text); font: 600 15px Barlow, sans-serif; cursor: pointer;
      &.on { background: var(--glass-strong); border-color: var(--mint); }
      &:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; } }
    .list { --scroll-max: 56dvh; }
    .task { display: grid; grid-template-columns: auto 1fr; gap: var(--s2) var(--s3); padding: var(--s3); align-items: center; }
    .tile { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--glass-strong); font: 700 18px Barlow, sans-serif; }
    .info { min-width: 0; display: grid; gap: 2px; }
    .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 16px Barlow, sans-serif; }
    small { color: var(--dim); font-size: 13px; font-weight: 500; }
    .acts { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); align-items: center; }
    .acts .btn { min-height: var(--tap); padding: 0 var(--s3); font-size: 15px; }
    .acts app-hold-button { --hold-fill: color-mix(in srgb, var(--text) 14%, transparent); }
    .self { text-align: center; color: var(--dim); font: 600 14px Barlow, sans-serif; }`,
})
export class TasksPage {
  private readonly session = inject(Session);
  private readonly conn = this.session.conn;
  protected readonly bytes = bytes;
  protected readonly sorts: { id: TaskSort; label: string }[] = [{ id: 'cpu', label: 'CPU' }, { id: 'mem', label: 'Memory' }];
  protected readonly sort = signal<TaskSort>('cpu');
  protected readonly query = signal('');
  private readonly all = signal<TaskGroup[]>([]);
  protected readonly loaded = signal(false);
  protected readonly shown = computed(() => sortTasks(filterTasks(this.all(), this.query()), this.sort()));
  private busy = false;
  private again = false; // an End finished while a poll was in flight: that poll may predate it, so read once more as soon as it lands

  constructor() {
    // Refresh every 2 s while this page is open and the link is up; one request at a time, a failure keeps the last list.
    effect((onCleanup) => {
      if (this.conn.state() !== 'online') return;
      void this.refresh();
      const id = setInterval(() => void this.refresh(), 2000);
      onCleanup(() => clearInterval(id));
    });
  }

  private async refresh(force = false): Promise<void> {
    if (this.busy) { if (force) this.again = true; return; }
    this.busy = true;
    try {
      const list = await this.conn.send('tasks.list');
      if (Array.isArray(list)) { this.all.set(list as TaskGroup[]); this.loaded.set(true); }
    } catch { /* quiet: the connection banner tells the story; keep the last list */ } finally {
      this.busy = false;
      if (this.again) { this.again = false; void this.refresh(); }
    }
  }

  protected async front(t: TaskGroup): Promise<void> {
    if ((await this.session.run('tasks.focus', { name: t.name })).ok) this.session.say(`Brought ${t.name} to the front`);
  }

  protected async end(t: TaskGroup): Promise<void> {
    const r = await this.session.run('tasks.end', { name: t.name });
    if (r.ok) {
      const d = r.data as { refused?: unknown } | undefined;
      this.session.say(typeof d?.refused === 'number' && d.refused > 0 ? `Closed ${t.name} (some parts Windows kept open)` : `Closed ${t.name}`);
    }
    void this.refresh(true);
  }
}
