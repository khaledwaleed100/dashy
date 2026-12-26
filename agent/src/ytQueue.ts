export type QueueItem = { id: string; title: string; channel: string; duration: string; thumb: string };

// Rabtix's own "up next" list (YouTube's built-in queue can't be driven reliably from outside the page).
export function createQueue(max = 50) {
  let items: QueueItem[] = [];
  return {
    list: () => items.slice(),
    /** Adding a video that is already queued moves it, so a double tap never queues it twice. */
    add(it: QueueItem, atFront = false): boolean {
      if (items.length >= max && !items.some((x) => x.id === it.id)) return false; // full: refuse, never drop silently
      items = items.filter((x) => x.id !== it.id);
      if (atFront) items.unshift(it); else items.push(it);
      return true;
    },
    remove(id: string) { items = items.filter((x) => x.id !== id); },
    clear() { items = []; },
    shift: () => items.shift(),
  };
}
