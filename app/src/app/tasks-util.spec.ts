import { filterTasks, sortTasks } from './tasks-util';
import type { TaskGroup } from './protocol';

const t = (name: string, cpu: number, mem: number): TaskGroup => ({ name, count: 1, cpu, mem, canEnd: true });

describe('tasks-util', () => {
  it('sortTasks orders by cpu or memory descending with the name as a stable tiebreak', () => {
    const list = [t('b', 5, 100), t('a', 5, 300), t('c', 9, 200)];
    expect(sortTasks(list, 'cpu').map((x) => x.name)).toEqual(['c', 'a', 'b']);
    expect(sortTasks(list, 'mem').map((x) => x.name)).toEqual(['a', 'c', 'b']);
    expect(sortTasks([t('b', 1, 1), t('a', 1, 1)], 'cpu').map((x) => x.name)).toEqual(['a', 'b']);
    expect(list.map((x) => x.name)).toEqual(['b', 'a', 'c']); // input untouched
  });

  it('filterTasks matches case-insensitively, trims, and returns everything for an empty query', () => {
    const list = [t('Chrome', 1, 1), t('node', 1, 1), t('Notepad', 1, 1)];
    expect(filterTasks(list, ' NO ').map((x) => x.name)).toEqual(['node', 'Notepad']);
    expect(filterTasks(list, '   ')).toEqual(list);
    expect(filterTasks(list, '')).toEqual(list);
    expect(filterTasks(list, 'zzz')).toEqual([]);
  });
});
