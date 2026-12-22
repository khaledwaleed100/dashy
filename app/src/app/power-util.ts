import type { PowerInfo } from './protocol';

/** "3:40 pm": the 12-hour clock of the phone's locale. */
export function clockTime(at: Date): string {
  return at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, ' ').toLowerCase();
}

/** The sentence under the Keep awake switch: "" when off, otherwise until when (12-hour clock of the phone's locale). */
export function describeUntil(info: Pick<PowerInfo, 'keepAwake' | 'until'>, now: Date): string {
  if (!info.keepAwake) return '';
  if (info.until === null) return 'Keeping your laptop awake until you turn it off.';
  const at = new Date(info.until);
  const time = clockTime(at);
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return `Keeping your laptop awake until ${sameDay ? '' : 'tomorrow '}${time}.`;
}

/** Which "Keep awake for" choice a read-back deadline stands for: the deadline is a little under 60 or 120 minutes away, null means until turned off. */
export function lengthFor(until: number | null, now: number, current: 0 | 60 | 120): 0 | 60 | 120 {
  if (until === null) return 0;
  const rem = (until - now) / 60000;
  return rem <= 65 ? 60 : rem <= 125 ? 120 : current;
}
