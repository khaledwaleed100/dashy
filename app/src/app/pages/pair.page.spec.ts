import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import * as probe from '../pair-probe';
import { PAIR_SCANNER } from '../scan';

import { Session } from '../session';
import { PairPage } from './pair.page';

const GOOD = '{"url":"ws://1.2.3.4:8787","id":"0123456789ab","key":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';
const probePairing = vi.fn<typeof probe.probePairing>();
const scanner = { canScan: vi.fn(() => false), scan: vi.fn() };

describe('PairPage', () => {
  let pairWith: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    pairWith = vi.fn();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: probe.PAIR_PROBE, useValue: probePairing }, { provide: PAIR_SCANNER, useValue: scanner }, { provide: Session, useValue: { pairWith, error: signal('') } }] });
  });
  afterEach(() => { vi.restoreAllMocks(); probePairing.mockReset(); scanner.scan.mockReset(); scanner.canScan.mockReturnValue(false); });

  async function submit() {
    const f = TestBed.createComponent(PairPage);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Start Rabtix on your laptop');
    expect(el.textContent).toContain('Start Rabtix.bat');
    expect(el.textContent).not.toContain('Next');
    expect(el.querySelectorAll('.bar i.on').length).toBe(2);
    const ta = el.querySelector('textarea')!;
    ta.value = GOOD;
    [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Connect'))!.click();
    return { f, el };
  }
  const text = (el: HTMLElement) => el.textContent ?? '';

  it('walks the three steps and lands on Home after success', async () => {
    let step!: (s: probe.ProbeStep) => void;
    let done!: (r: probe.ProbeResult) => void;
    probePairing.mockImplementation((_p, onStep) => { step = onStep; return new Promise((r) => { done = r; }); });
    const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const { f, el } = await submit();
    await f.whenStable();
    expect(text(el)).toContain('Connecting');
    expect(el.querySelectorAll('.bar i.on').length).toBe(3);
    step('checking'); await f.whenStable();
    expect(text(el)).toContain('Laptop found');
    expect(text(el)).toContain('Checking the code');
    done({ ok: true, name: 'DESK' }); step('done');
    await f.whenStable();
    expect(text(el)).toContain('Connected');
    expect(pairWith).toHaveBeenCalledWith({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, 'DESK');
    expect(nav).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 650));
    expect(nav).toHaveBeenCalledWith('/home');
  });

  it('shows the unreachable message with Try again', async () => {
    probePairing.mockResolvedValue({ ok: false, reason: 'unreachable' });
    const { f, el } = await submit();
    await f.whenStable();
    expect(text(el)).toContain(probe.PAIR_MESSAGES.unreachable);
    expect(text(el)).toContain('Try again');
    expect(pairWith).not.toHaveBeenCalled();
  });

  it('shows the old-code message with Scan again', async () => {
    probePairing.mockResolvedValue({ ok: false, reason: 'badCode' });
    const { f, el } = await submit();
    await f.whenStable();
    expect(text(el)).toContain(probe.PAIR_MESSAGES.badCode);
    expect(text(el)).toContain('Scan again');
    expect(pairWith).not.toHaveBeenCalled();
  });

  it('a late probe result after the page is gone does nothing', async () => {
    let done!: (r: probe.ProbeResult) => void;
    probePairing.mockImplementation(() => new Promise((r) => { done = r; }));
    const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const { f } = await submit();
    f.destroy();
    done({ ok: true, name: 'X' });
    await new Promise((r) => setTimeout(r, 650));
    expect(pairWith).not.toHaveBeenCalled();
    expect(nav).not.toHaveBeenCalled();
  });

  it('scanning probes the scanned code', async () => {
    scanner.scan.mockResolvedValue({ url: 'ws://9.9.9.9:1', id: '0123456789ab', key: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' });
    const spy = probePairing.mockResolvedValue({ ok: false, reason: 'other' });
    scanner.canScan.mockReturnValue(true);
    const f = TestBed.createComponent(PairPage);
    await f.whenStable();
    (f.componentInstance as unknown as { scan(): Promise<void> }).scan();
    await f.whenStable();
    expect(spy.mock.calls[0][0]).toEqual({ url: 'ws://9.9.9.9:1', id: '0123456789ab', key: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' });
  });

  it('in re-pair mode shows a back arrow to Settings', async () => {
    TestBed.overrideProvider(ActivatedRoute, { useValue: { snapshot: { queryParamMap: convertToParamMap({ again: '1' }) } } });
    const f = TestBed.createComponent(PairPage);
    await f.whenStable();
    const a = (f.nativeElement as HTMLElement).querySelector('a.back')!;
    expect(a.getAttribute('aria-label')).toBe('Back to Settings');
    expect(a.getAttribute('href')).toBe('/settings');
    expect(pairWith).not.toHaveBeenCalled();
  });

  it('has no back arrow in the first pairing', async () => {
    const f = TestBed.createComponent(PairPage);
    await f.whenStable();
    expect((f.nativeElement as HTMLElement).querySelector('a.back')).toBeNull();
  });
});
