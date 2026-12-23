// Test stand-ins for the native plugin and the connection (used by specs only).
import { signal } from '@angular/core';
import { vi } from 'vitest';
import type { ConnState } from './connection';
import type { Stats } from './protocol';
import type { WatchPlugin, WatchStatus } from './watch';

export function fakePlugin() {
  let status: WatchStatus = { running: false, state: 'off', notifications: true, batteryUnrestricted: true };
  const calls: string[] = [];
  const read = (name: string) => async () => { calls.push(name); return { ...status }; };
  const act = (name: string, then?: () => void) => async () => { calls.push(name); then?.(); };
  return {
    calls,
    set(s: Partial<WatchStatus>) { status = { ...status, ...s }; },
    start: vi.fn<WatchPlugin['start']>(act('start', () => { status = { ...status, running: true, state: 'watching' }; })),
    stop: vi.fn(act('stop', () => { status = { ...status, running: false, state: 'off' }; })),
    status: vi.fn(read('status')),
    askNotifications: vi.fn(read('askNotifications')),
    openBatterySettings: vi.fn(act('openBatterySettings')),
    openNotificationSettings: vi.fn(act('openNotificationSettings')),
  };
}

export function fakeConn(send: (cmd: string, args?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown> = async () => ({})) {
  return {
    state: signal<ConnState>('online'), features: signal<string[] | null>(['watch', 'history', 'alerts']),
    stats: signal<Stats | null>(null), laptopName: signal(''), badCode: signal(false), send, connect: () => {}, disconnect: () => {},
  };
}
