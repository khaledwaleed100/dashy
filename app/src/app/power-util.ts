import type { PowerInfo } from './protocol';

/** The sentence under the Keep awake switch: "" when off, otherwise until when (12-hour clock of the phone's locale). */
export function describeUntil(info: Pick<PowerInfo, 'keepAwake' | 'until'>, now: Date): string {
  if (!info.keepAwake) return '';
  if (info.until === null) return 'Keeping your laptop awake until you turn it off.';
  const at = new Date(info.until);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, ' ').toLowerCase();
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return `Keeping your laptop awake until ${sameDay ? '' : 'tomorrow '}${time}.`;
}
