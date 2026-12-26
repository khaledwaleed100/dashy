import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION } from './session';
import { StayCard } from './stay-card';
import { WATCH_PLUGIN, type WatchStatus } from './watch';

describe('StayCard', () => {
  let status: WatchStatus, el: HTMLElement, f: ReturnType<typeof TestBed.createComponent<StayCard>>;
  const features = signal<string[] | null>(['watch']);
  const plugin = { start: vi.fn(async () => { status = { ...status, running: true, state: 'watching' }; }), stop: vi.fn(async () => {}), status: async () => status,
    askNotifications: async () => status, openBatterySettings: vi.fn(async () => {}), openNotificationSettings: async () => {} };
  const flush = async () => { for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r)); f.detectChanges(); } };
  const make = async (p: unknown = plugin) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: CONNECTION, useValue: { features } }, { provide: WATCH_PLUGIN, useValue: p }] });
    f = TestBed.createComponent(StayCard); el = f.nativeElement; await flush();
  };
  const tap = async (label: string) => { [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!.click(); await flush(); };
  beforeEach(() => {
    localStorage.clear(); vi.clearAllMocks(); features.set(['watch']);
    localStorage.setItem('pairing', JSON.stringify({ url: 'ws://1.2.3.4:8787', id: '0123456789ab', key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));
    status = { running: false, state: 'off', notifications: true, batteryUnrestricted: false };
  });

  it('offers to stay connected, turns it on, then asks for the battery setting', async () => {
    await make();
    expect(el.textContent).toContain('Stay connected when you leave Rabtix');
    await tap('Turn on');
    expect(plugin.start).toHaveBeenCalledOnce();
    expect(el.textContent).toContain('One more step');
    await tap('Open battery setting');
    expect(plugin.openBatterySettings).toHaveBeenCalledOnce();
  });
  it('says nothing once it is on and allowed to run', async () => {
    status = { running: true, state: 'watching', notifications: true, batteryUnrestricted: true };
    await make();
    expect(el.textContent!.trim()).toBe('');
  });
  it('stays away after Not now', async () => {
    await make(); await tap('Not now');
    expect(el.textContent!.trim()).toBe('');
    await make();
    expect(el.textContent!.trim()).toBe('');
  });
  it('is not shown in a browser or with an older laptop program', async () => {
    await make(null);
    expect(el.textContent!.trim()).toBe('');
    features.set([]); await make();
    expect(el.textContent!.trim()).toBe('');
  });
});
