import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

// Light backgrounds need dark icons (Light), dark backgrounds need light icons (Dark). No-op off-device.
export async function setBarStyle(
  lightBackground: boolean,
  plugin: Pick<typeof SystemBars, 'setStyle'> = SystemBars,
  native: boolean = Capacitor.isNativePlatform(),
): Promise<void> {
  if (!native) return;
  await plugin.setStyle({ style: lightBackground ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
}
