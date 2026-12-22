/** Sticky modifiers and text chunking for the Touchpad keyboard. Pure TypeScript. */
export type Sticky = { ctrl: boolean; alt: boolean; shift: boolean; win: boolean };

const ORDER: (keyof Sticky)[] = ['ctrl', 'alt', 'shift', 'win'];
export const MAX_TEXT = 500; // UTF-16 units per input.text call, same as the agent

export function createSticky(): { state: Sticky; tap(m: keyof Sticky): void; consume(): string[]; clear(): void } {
  const state: Sticky = { ctrl: false, alt: false, shift: false, win: false };
  return {
    state,
    tap(m) { if (ORDER.includes(m)) state[m] = !state[m]; },
    consume() {
      const out = ORDER.filter((m) => state[m]);
      for (const m of out) state[m] = false;
      return out;
    },
    clear() { for (const m of ORDER) state[m] = false; },
  };
}

/** Splits text into pieces of at most `max` UTF-16 units without cutting a surrogate pair. */
export function chunkText(text: string, max = MAX_TEXT): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + max, text.length);
    if (end < text.length) {
      const c = text.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end--; // the cut would land between the halves of a pair
    }
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}
