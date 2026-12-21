import type { TaskGroup } from './protocol';

export type TaskSort = 'cpu' | 'mem';

/** Biggest first by CPU or memory; equal values fall back to the name so the order never jumps. */
export function sortTasks(list: TaskGroup[], by: TaskSort): TaskGroup[] {
  return [...list].sort((a, b) => b[by] - a[by] || a.name.localeCompare(b.name));
}

/** Case-insensitive "contains"; an empty (or blank) query keeps everything. */
export function filterTasks(list: TaskGroup[], query: string): TaskGroup[] {
  const q = query.trim().toLowerCase();
  return q ? list.filter((t) => t.name.toLowerCase().includes(q)) : list;
}
