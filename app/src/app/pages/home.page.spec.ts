import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HOME_GRID, SECTIONS } from '../sections';
import { Session } from '../session';
import type { ClipItem, Stats } from '../protocol';
import { HomePage } from './home.page';

const stats = (over: Partial<Stats> = {}): Stats => ({
  ts: 1, cpu: { load: 34, temp: 55, power: null }, ram: { used: 1, total: 2 },
  gpu: { name: 'x', load: 52, temp: 61, vramUsed: 1, vramTotal: 2, fan: null, power: null },
  disk: null, net: { rx: 0, tx: 0 }, battery: null, procs: [], ...over,
});

describe('HomePage', () => {
  const st = signal<Stats | null>(null);
  const clips = signal<ClipItem[]>([]);

  beforeEach(() => {
    localStorage.clear();
    st.set(null);
    clips.set([]);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Session, useValue: { conn: { stats: st, clips } } }],
    });
  });

  function render() {
    const f = TestBed.createComponent(HomePage);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }

  it('shows one card per section in grid order', () => {
    const { el } = render();
    const labels = [...el.querySelectorAll('.grid .tile .lbl')].map((x) => x.textContent!.trim());
    expect(labels).toEqual(HOME_GRID.map((id) => SECTIONS[id].label));
  });

  it('shows a skeleton until stats arrive, then the numbers', () => {
    const { f, el } = render();
    expect(el.querySelector('app-skeleton')).toBeTruthy();
    st.set(stats());
    f.detectChanges();
    expect(el.querySelector('app-skeleton')).toBeNull();
    const text = el.querySelector('.stats')!.textContent!;
    expect(text).toContain('34%');
    expect(text).toContain('52%');
    expect(text).toContain('55°');
  });

  it('uses the GPU temperature, labelled, when the CPU has none', () => {
    st.set(stats({ cpu: { load: 10, temp: null, power: null } }));
    const { el } = render();
    const text = el.querySelector('.stats')!.textContent!;
    expect(text).toContain('61°');
    expect(text).toContain('GPU temp');
  });

  it('shows — for GPU when there is none', () => {
    st.set(stats({ gpu: null }));
    const { el } = render();
    const cols = el.querySelectorAll('.stats .col');
    expect(cols[1].textContent).toContain('—');
  });

  it('shows the clipboard badge only when there is something new', () => {
    localStorage.setItem('clip-seen-at-v1', '1000');
    const { f, el } = render();
    expect(el.querySelector('.badge')).toBeNull();
    clips.set([{ id: 1, at: 2000, from: 'laptop', kind: 'text', text: 'a' }, { id: 2, at: 1500, from: 'phone', kind: 'text', text: 'b' }]);
    f.detectChanges();
    expect(el.querySelector('.badge')!.textContent!.trim()).toBe('1');
    localStorage.setItem('clip-seen-at-v1', '2000');
    const g = render();
    expect(g.el.querySelector('.badge')).toBeNull();
  });

  it('shows no badge on first run and writes a baseline', () => {
    clips.set([{ id: 1, at: 1000, from: 'laptop', kind: 'text', text: 'a' }]);
    const { el } = render();
    expect(el.querySelector('.badge')).toBeNull();
    expect(localStorage.getItem('clip-seen-at-v1')).toBe('1000');
  });

  it('badges a clip newer than the baseline', () => {
    localStorage.setItem('clip-seen-at-v1', '1000');
    clips.set([{ id: 1, at: 1001, from: 'laptop', kind: 'text', text: 'a' }]);
    const { el } = render();
    expect(el.querySelector('.badge')!.textContent!.trim()).toBe('1');
  });

  it('labels the strip with its values', () => {
    st.set(stats());
    const { el } = render();
    expect(el.querySelector('.stats')!.getAttribute('aria-label')).toBe('Stats: CPU 34%, GPU 52%, temperature 55°');
  });

  it('shows the coming-soon placeholder, not a button', () => {
    const { el } = render();
    const qa = el.querySelector('.qas')!;
    expect(qa.textContent).toContain('Add apps (coming soon)');
    expect(qa.querySelector('button')).toBeNull();
    const add = qa.querySelector('.qa.add')!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.hasAttribute('tabindex')).toBe(false);
  });
});
