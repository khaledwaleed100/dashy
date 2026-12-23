import { installStatusBarHiding } from './status-bar-hide';

describe('the phone status bar while scrolling', () => {
  const setup = () => {
    const calls: string[] = [];
    const plugin = { hide: async () => { calls.push('hide'); }, show: async () => { calls.push('show'); } };
    const doc = document.implementation.createHTMLDocument('t');
    const bar = installStatusBarHiding(doc, plugin as never, () => '36px');
    const list = doc.createElement('div'); list.className = 'scroll-area'; doc.body.append(list);
    const to = (el: Element, y: number) => { Object.defineProperty(el, 'scrollTop', { value: y, configurable: true }); el.dispatchEvent(new Event('scroll')); };
    return { calls, doc, list, to, bar };
  };

  it('hides on the way down and shows on the way up', () => {
    const { calls, list, to } = setup();
    to(list, 10);
    expect(calls).toEqual([]);
    to(list, 80); to(list, 140);
    expect(calls).toEqual(['hide']);
    to(list, 100);
    expect(calls).toEqual(['hide', 'show']);
  });
  it('keeps the space at the top while hidden, so the page does not jump', () => {
    const { doc, list, to } = setup();
    to(list, 80);
    expect(doc.documentElement.style.getPropertyValue('--sat')).toBe('36px');
    to(list, 0);
    expect(doc.documentElement.style.getPropertyValue('--sat')).toBe('');
  });
  it('shows again when the page changes', () => {
    const { calls, list, to, bar } = setup();
    to(list, 80);
    bar.show();
    expect(calls).toEqual(['hide', 'show']);
  });
  it('ignores boxes that scroll by themselves, such as the lyrics', () => {
    const { calls, doc, to } = setup();
    const lyrics = doc.createElement('div'); doc.body.append(lyrics);
    to(lyrics, 300);
    expect(calls).toEqual([]);
  });
});
