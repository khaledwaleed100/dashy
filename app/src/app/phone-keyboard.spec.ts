import { TestBed } from '@angular/core/testing';
import { PhoneKeyboard } from './phone-keyboard';

describe('PhoneKeyboard', () => {
  const size = (width: number, height: number) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    window.dispatchEvent(new Event('resize'));
  };
  let field: HTMLInputElement, slider: HTMLInputElement;
  beforeEach(() => {
    size(360, 780);
    field = document.body.appendChild(document.createElement('input'));
    slider = document.body.appendChild(document.createElement('input'));
    slider.type = 'range';
  });
  afterEach(() => { field.remove(); slider.remove(); vi.unstubAllGlobals(); });

  it('is open while a text field has the focus and the screen has shrunk', () => {
    const k = TestBed.inject(PhoneKeyboard);
    size(360, 480);
    expect(k.open()).toBe(false); // split screen, not a keyboard
    size(360, 780);
    field.focus();
    expect(k.open()).toBe(false); // a keyboard on a cable
    size(360, 480);
    expect(k.open()).toBe(true);
    size(360, 780);
    expect(k.open()).toBe(false); // put away with Back: the field keeps the focus
  });

  it('closing it lets go of the field', () => {
    const k = TestBed.inject(PhoneKeyboard);
    field.focus();
    size(360, 480);
    k.close();
    expect(document.activeElement).not.toBe(field);
    expect(k.open()).toBe(false);
  });

  it('is not fooled by turning the phone, or by a slider', () => {
    const k = TestBed.inject(PhoneKeyboard);
    slider.focus();
    size(360, 480);
    expect(k.open()).toBe(false);
    field.focus();
    size(780, 360);
    field.blur();
    expect(k.open()).toBe(false);
  });

  it('counts the Touchpad strip, after the phone keyboard', () => {
    const k = TestBed.inject(PhoneKeyboard);
    const hide = vi.fn();
    k.strip.set(hide);
    expect(k.open()).toBe(true);
    field.focus();
    size(360, 480);
    k.close();
    expect(hide).not.toHaveBeenCalled();
    k.close();
    expect(hide).toHaveBeenCalledOnce();
  });
});
