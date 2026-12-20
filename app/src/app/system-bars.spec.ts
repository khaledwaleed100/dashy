import { SystemBarsStyle } from '@capacitor/core';
import { setBarStyle } from './system-bars';

describe('setBarStyle', () => {
  const fake = () => ({ setStyle: vi.fn().mockResolvedValue(undefined) });
  it('asks for dark icons on a light background', async () => {
    const f = fake();
    await setBarStyle(true, f as never, true);
    expect(f.setStyle).toHaveBeenCalledWith({ style: SystemBarsStyle.Light });
  });
  it('asks for light icons on a dark background', async () => {
    const f = fake();
    await setBarStyle(false, f as never, true);
    expect(f.setStyle).toHaveBeenCalledWith({ style: SystemBarsStyle.Dark });
  });
  it('does nothing in a browser', async () => {
    const f = fake();
    await setBarStyle(true, f as never, false);
    expect(f.setStyle).not.toHaveBeenCalled();
  });
});
