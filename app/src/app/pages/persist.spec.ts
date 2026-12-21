import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Session } from '../session';
import { ControlsPage } from './controls.page';
import { StatsPage } from './stats.page';

function setup(run: () => Promise<{ ok: boolean; data?: unknown }>) {
  const conn = { stats: signal(null), history: signal([]), state: signal('idle') };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Session, useValue: { conn, run, say: () => {} } }] });
}

describe('state that outlives a page', () => {
  it('keeps the Cancel shutdown button after leaving and returning to Controls', async () => {
    setup(() => Promise.resolve({ ok: true }));
    const a = TestBed.createComponent(ControlsPage);
    await (a.componentInstance as any).shutdown();
    a.detectChanges();
    expect(a.nativeElement.textContent).toContain('Cancel shutdown');
    a.destroy();
    const b = TestBed.createComponent(ControlsPage);
    b.detectChanges();
    expect(b.nativeElement.textContent).toContain('Cancel shutdown');
    await (b.componentInstance as any).cancelShutdown();
    b.detectChanges();
    expect(b.nativeElement.textContent).not.toContain('Cancel shutdown');
  });

  it('keeps boosting true across a Stats recreate while the command is pending', async () => {
    let done!: (v: { ok: boolean }) => void;
    setup(() => new Promise((r) => (done = r)));
    const a = TestBed.createComponent(StatsPage);
    const p = (a.componentInstance as any).boost();
    a.destroy();
    const b = TestBed.createComponent(StatsPage);
    expect((b.componentInstance as any).boosting()).toBe(true);
    done({ ok: false });
    await p;
    expect((b.componentInstance as any).boosting()).toBe(false);
  });
});
