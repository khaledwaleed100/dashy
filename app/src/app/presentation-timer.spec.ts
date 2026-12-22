import { TestBed } from '@angular/core/testing';
import { PresentationTimer, formatTimer } from './presentation-timer';

describe('formatTimer', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect([0, 59, 60, 725, 3599, 3600, 3723].map(formatTimer)).toEqual(['0:00', '0:59', '1:00', '12:05', '59:59', '1:00:00', '1:02:03']);
    expect(formatTimer(3661)).toBe('1:01:01');
    expect(formatTimer(-5)).toBe('0:00');
    expect([NaN, Infinity, -Infinity].map(formatTimer)).toEqual(['0:00', '0:00', '0:00']);
    expect(formatTimer(1.9)).toBe('0:01');
  });
});

describe('PresentationTimer', () => {
  beforeEach(() => { vi.useFakeTimers(); TestBed.configureTestingModule({}); });
  afterEach(() => vi.useRealTimers());

  it('counts up once a second, pauses, resumes and resets', async () => {
    const t = TestBed.inject(PresentationTimer);
    expect(t.elapsed()).toBe(0);
    t.start();
    expect(t.running()).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.elapsed()).toBe(3);
    t.pause();
    expect(t.running()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.elapsed()).toBe(3);
    t.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.elapsed()).toBe(5);
    t.reset();
    expect(t.elapsed()).toBe(0);
    expect(t.running()).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.elapsed()).toBe(0);
  });

  it('start twice does not double-count', async () => {
    const t = TestBed.inject(PresentationTimer);
    t.start();
    t.start();
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.elapsed()).toBe(4);
  });

  it('is a root service: the same instance and still running after consumers go away', async () => {
    const t = TestBed.inject(PresentationTimer);
    t.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(TestBed.inject(PresentationTimer)).toBe(t);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.elapsed()).toBe(4);
  });
});
