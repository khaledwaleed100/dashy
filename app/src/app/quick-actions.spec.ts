import { TestBed } from '@angular/core/testing';
import { QUICK_MAX, QuickActions, batches, loadQuick, moveItem, saveQuick } from './quick-actions';

const q = (n: number) => ({ id: `id${n}`, name: `App ${n}` });

describe('quick actions', () => {
  beforeEach(() => localStorage.clear());

  it('loadQuick ignores garbage JSON, wrong shapes and duplicates, and keeps at most 8', () => {
    localStorage.setItem('quick-actions-v1', '{not json');
    expect(loadQuick()).toEqual([]);
    localStorage.setItem('quick-actions-v1', '{"a":1}');
    expect(loadQuick()).toEqual([]);
    localStorage.setItem('quick-actions-v1', JSON.stringify([q(1), { id: 2, name: 'x' }, null, 'str', { id: 'a' }, q(1), q(2)]));
    expect(loadQuick()).toEqual([q(1), q(2)]);
    localStorage.setItem('quick-actions-v1', JSON.stringify(Array.from({ length: 12 }, (_, i) => q(i))));
    expect(loadQuick().length).toBe(QUICK_MAX);
    expect(saveQuick([q(1)])).toBe(true);
    expect(loadQuick()).toEqual([q(1)]);
  });

  it('add refuses a duplicate and a ninth item and says which', () => {
    const s = TestBed.inject(QuickActions);
    expect(s.add(q(1))).toBe('ok');
    expect(s.add(q(1))).toBe('duplicate');
    for (let i = 2; i <= 8; i++) expect(s.add(q(i))).toBe('ok');
    expect(s.add(q(9))).toBe('full');
    expect(s.items().length).toBe(8);
  });

  it('remove and move persist; moveItem leaves the list alone for out-of-range indexes', () => {
    const s = TestBed.inject(QuickActions);
    [1, 2, 3].forEach((i) => s.add(q(i)));
    s.move(0, 2);
    expect(s.items().map((a) => a.id)).toEqual(['id2', 'id3', 'id1']);
    expect(loadQuick().map((a) => a.id)).toEqual(['id2', 'id3', 'id1']);
    s.remove('id3');
    expect(loadQuick().map((a) => a.id)).toEqual(['id2', 'id1']);
    const list = [1, 2, 3];
    expect(moveItem(list, -1, 1)).toBe(list);
    expect(moveItem(list, 0, 3)).toBe(list);
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 0, 2)).toEqual([2, 3, 1]);
  });

  it('setIcons merges and persists under quick-icons-v1', () => {
    const s = TestBed.inject(QuickActions);
    s.setIcons({ a: 'data:x' });
    s.setIcons({ b: null });
    expect(s.icons()).toEqual({ a: 'data:x', b: null });
    expect(JSON.parse(localStorage.getItem('quick-icons-v1')!)).toEqual({ a: 'data:x', b: null });
  });

  it('removing a program forgets its icon, so trying many programs cannot fill the phone\'s storage', () => {
    const s = TestBed.inject(QuickActions);
    s.add(q(1)); s.add(q(2));
    s.setIcons({ id1: 'data:x', id2: 'data:y' });
    s.remove('id1');
    expect(s.icons()).toEqual({ id2: 'data:y' });
    expect(JSON.parse(localStorage.getItem('quick-icons-v1')!)).toEqual({ id2: 'data:y' });
  });

  it('batches splits into groups of at most 24', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    expect(batches(items, 24).map((b) => b.length)).toEqual([24, 24, 2]);
    expect(batches([], 24)).toEqual([]);
  });
});
