import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/** A light tap for a completed action: the native haptic engine on the phone, a 10 ms buzz elsewhere. */
export function tick(native = Capacitor.isNativePlatform()): void {
  if (native) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  else navigator.vibrate?.(10);
}
