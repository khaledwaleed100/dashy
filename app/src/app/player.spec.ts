import { TestBed } from '@angular/core/testing';
import { BG_DEFAULT, saveBg } from './bg-prefs';
import { BLUR_PHOTO } from './blur-photo';
import { Player } from './player';
import type { ArtState, TrackState } from './protocol';

const cover = (n: string) => `data:image/png;base64,${btoa(n)}`;
const track = (key: string, more: Partial<TrackState> = {}) => ({ key, title: key, artist: 'a', album: 'b', playing: true, position: 5, duration: 100, at: Date.now(), ...more }) as TrackState;

describe('player cover glow', () => {
  let blur: ReturnType<typeof vi.fn<(b: Blob, px: number) => Promise<Blob>>>;
  let urls: number, freed: string[];
  beforeEach(() => {
    urls = 0; freed = []; localStorage.clear();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:${urls++}`, revokeObjectURL: (u: string) => { freed.push(u); } }));
    blur = vi.fn(async () => new Blob(['soft']));
    TestBed.configureTestingModule({ providers: [{ provide: BLUR_PHOTO, useValue: blur }] });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function mount(t: TrackState, a: ArtState) {
    const f = TestBed.createComponent(Player);
    f.componentRef.setInput('track', t); f.componentRef.setInput('art', a);
    await f.whenStable();
    return f;
  }
  const glow = (f: { nativeElement: HTMLElement }) => f.nativeElement.querySelector('.ambient')?.getAttribute('src');

  it('blurs the cover once per song, not on every update', async () => {
    const f = await mount(track('one'), { key: 'one', data: cover('1') } as ArtState);
    await vi.waitFor(async () => { await f.whenStable(); expect(glow(f)).toBe('blob:0'); });
    f.componentRef.setInput('track', track('one', { position: 9, playing: false }));
    f.componentRef.setInput('art', { key: 'one', data: cover('1') } as ArtState);
    await f.whenStable();
    expect(blur).toHaveBeenCalledTimes(1);
    f.componentRef.setInput('track', track('two')); f.componentRef.setInput('art', { key: 'two', data: cover('2') } as ArtState);
    await vi.waitFor(async () => { await f.whenStable(); expect(glow(f)).toBe('blob:1'); });
    expect(blur).toHaveBeenCalledTimes(2);
    expect(freed).toContain('blob:0');
    f.destroy();
    expect(freed).toContain('blob:1');
  });

  it('a slow blur of the last song never shows behind the next one', async () => {
    let slow!: (b: Blob) => void;
    blur.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    const f = await mount(track('one'), { key: 'one', data: cover('1') } as ArtState);
    await vi.waitFor(() => expect(blur).toHaveBeenCalledTimes(1));
    f.componentRef.setInput('track', track('two')); f.componentRef.setInput('art', { key: 'two', data: cover('2') } as ArtState);
    await vi.waitFor(async () => { await f.whenStable(); expect(glow(f)).toBe('blob:0'); });
    slow(new Blob(['late']));
    await new Promise((r) => setTimeout(r, 10)); await f.whenStable();
    expect(glow(f)).toBe('blob:0');
    expect(urls).toBe(1);
  });

  it('no glow when the cover cannot be blurred, and the cover still shows', async () => {
    blur.mockRejectedValue(new Error('bad'));
    const f = await mount(track('one'), { key: 'one', data: cover('1') } as ArtState);
    await vi.waitFor(() => expect(blur).toHaveBeenCalled());
    await f.whenStable();
    expect(glow(f)).toBeUndefined();
    expect(f.nativeElement.querySelector('.art img').getAttribute('src')).toBe(cover('1'));
  });

  it('does not blur a cover over the owner\'s photo, where the glow is not shown', async () => {
    saveBg({ ...BG_DEFAULT, photo: true });
    const f = await mount(track('one'), { key: 'one', data: cover('1') } as ArtState);
    await new Promise((r) => setTimeout(r, 30)); await f.whenStable();
    expect(blur).not.toHaveBeenCalled();
    expect(glow(f)).toBeUndefined();
  });
});
