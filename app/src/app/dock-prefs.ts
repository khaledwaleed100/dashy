import { Injectable, signal } from '@angular/core';
import { SECTIONS, type SectionId } from './sections';

export const DOCK_DEFAULT: SectionId[] = ['media', 'youtube', 'clipboard', 'controls'];
const KEY = 'dock-v1';

function valid(ids: unknown): ids is SectionId[] {
  return Array.isArray(ids) && ids.length === 4
    && ids.every((id) => typeof id === 'string' && id !== 'settings' && Object.hasOwn(SECTIONS, id))
    && new Set(ids).size === 4;
}

export function loadDock(storage: Storage = localStorage): SectionId[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    if (valid(saved)) return [...saved];
  } catch { /* fall through to the default */ }
  return [...DOCK_DEFAULT];
}

export function saveDock(ids: SectionId[], storage: Storage = localStorage): boolean {
  if (!valid(ids)) return false;
  try { storage.setItem(KEY, JSON.stringify(ids)); return true; } catch { return false; }
}

/** The dock's four slots: one source of truth shared by the dock and the Settings picker. */
@Injectable({ providedIn: 'root' })
export class DockSlots {
  private readonly _slots = signal<SectionId[]>(loadDock());
  readonly slots = this._slots.asReadonly();

  set(ids: SectionId[]): boolean {
    const ok = saveDock(ids);
    if (ok) this._slots.set([...ids]);
    return ok;
  }
}
