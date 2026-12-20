import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ScrollFade } from './scroll-fade';

@Component({ imports: [ScrollFade], template: `<div class="scroll-area"></div>` })
class Host {}

function setup(scrollHeight: number, clientHeight: number, scrollTop: number): HTMLElement {
  const fixture = TestBed.createComponent(Host);
  const el = fixture.nativeElement.querySelector('.scroll-area') as HTMLElement;
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
  el.scrollTop = scrollTop;
  Object.defineProperty(el, 'scrollTop', { configurable: true, value: scrollTop });
  fixture.detectChanges();
  el.dispatchEvent(new Event('scroll'));
  return el;
}

describe('ScrollFade', () => {
  it('fades only the bottom at the top of a long list', () => {
    const el = setup(600, 200, 0);
    expect(el.classList.contains('fade-bottom')).toBe(true);
    expect(el.classList.contains('fade-top')).toBe(false);
  });
  it('fades both edges in the middle', () => {
    const el = setup(600, 200, 200);
    expect(el.classList.contains('fade-bottom')).toBe(true);
    expect(el.classList.contains('fade-top')).toBe(true);
  });
  it('fades only the top at the end', () => {
    const el = setup(600, 200, 400);
    expect(el.classList.contains('fade-bottom')).toBe(false);
    expect(el.classList.contains('fade-top')).toBe(true);
  });
  it('fades nothing when everything fits', () => {
    const el = setup(200, 200, 0);
    expect(el.classList.contains('fade-bottom')).toBe(false);
    expect(el.classList.contains('fade-top')).toBe(false);
  });
});
