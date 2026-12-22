import { firstLetter, searchApps } from './app-search';
import type { AppEntry } from './protocol';

const apps = (...names: string[]): AppEntry[] => names.map((name, i) => ({ id: `id${i}`, name }));
const names = (list: AppEntry[], q: string) => searchApps(list, q).map((r) => r.app.name);
/** The original letters the ranges point at. */
const marked = (name: string, q: string) => searchApps(apps(name), q)[0]?.ranges.map(([a, b]) => name.slice(a, b));

describe('searchApps', () => {
  it('an empty query, or only spaces, gives everything by name with nothing marked', () => {
    const r = searchApps(apps('Zoom', 'calculator', 'Notepad'), '  ');
    expect(r.map((x) => x.app.name)).toEqual(['calculator', 'Notepad', 'Zoom']);
    expect(r.every((x) => x.ranges.length === 0)).toBe(true);
  });

  it('orders: name starts, a word starts, initials, contains, near match; by name inside each', () => {
    expect(names(apps('Network', 'WordPad', 'Word'), 'wo')).toEqual(['Word', 'WordPad', 'Network']);
    expect(names(apps('Hexcode', 'Cove', 'Visual Studio Code', 'Create Old Data Easily', 'Code Writer'), 'code'))
      .toEqual(['Code Writer', 'Visual Studio Code', 'Create Old Data Easily', 'Hexcode', 'Cove']);
    expect(names(apps('Exzel Viewer', 'Unexcelled', 'Microsoft Excel', 'Excel'), 'excel')).toEqual(['Excel', 'Microsoft Excel', 'Unexcelled', 'Exzel Viewer']);
  });

  it('finds initials, also when the last word is typed out, and not only from the first word', () => {
    const list = apps('Network', 'Visual Studio Code', 'Microsoft Visual Studio Code');
    expect(names(list, 'vsc')).toEqual(['Microsoft Visual Studio Code', 'Visual Studio Code']);
    expect(names(list, 'vs code')).toEqual(['Microsoft Visual Studio Code', 'Visual Studio Code']);
    expect(marked('Visual Studio Code', 'vsc')).toEqual(['V', 'S', 'C']);
    expect(marked('Visual Studio Code', 'vs code')).toEqual(['V', 'S', 'Code']);
  });

  it('ignores capitals, accents and spaces on both sides', () => {
    for (const q of ['éxcel', 'EXCEL ', ' excel']) expect(names(apps('Word', 'Excel'), q)).toEqual(['Excel']);
    expect(names(apps('Ex Cel'), 'ex  cel')).toEqual(['Ex Cel']);
    expect(names(apps('Ex Cel'), 'excel')).toEqual(['Ex Cel']);
    expect(names(apps('Pokémon Café'), 'cafe')).toEqual(['Pokémon Café']);
    expect(names(apps('Straße', 'Łódź'), 'strasse')).toEqual(['Straße']);
    expect(names(apps('Straße', 'Łódź'), 'lodz')).toEqual(['Łódź']);
  });

  it('treats the Arabic letter variants and vowel marks as the same letter', () => {
    expect(names(apps('آلة حاسبة'), 'الة')).toEqual(['آلة حاسبة']);
    expect(names(apps('آلة حاسبة'), 'اله')).toEqual(['آلة حاسبة']);
    expect(names(apps('أخبار', 'إعدادات'), 'اعدادات')).toEqual(['إعدادات']);
    expect(names(apps('مستشفى'), 'مستشفي')).toEqual(['مستشفى']);
    expect(names(apps('مُحَرِّر'), 'محرر')).toEqual(['مُحَرِّر']);
    expect(names(apps('محرر'), 'مُحَرِّر')).toEqual(['محرر']);
    expect(names(apps('كتـــاب'), 'كتاب')).toEqual(['كتـــاب']);
  });

  it('takes symbols as typed, and ignores the ones in the name when none are typed', () => {
    expect(names(apps('Cobra', 'C++ Builder', 'Visual C++'), 'c++')).toEqual(['C++ Builder', 'Visual C++']);
    expect(names(apps('Notepad', 'Notepad++'), 'notepad+')).toEqual(['Notepad++', 'Notepad']); // one symbol too many is one typo
    expect(names(apps('7-Zip'), '7zip')).toEqual(['7-Zip']);
    expect(marked('7-Zip', '7zip')).toEqual(['7', 'Zip']);
    expect(names(apps('Wi-Fi'), 'wi-fi')).toEqual(['Wi-Fi']);
    for (const q of ['(', '[', '\\', '.*', '$&', '<b>']) expect(names(apps('Word'), q)).toEqual([]);
  });

  it('forgives one typo from four letters on: missing, extra, wrong or swapped', () => {
    for (const q of ['exel', 'exccel', 'excol', 'ecxel']) expect(names(apps('Word', 'Excel'), q), q).toEqual(['Excel']);
    expect(names(apps('Excel'), 'exzzl')).toEqual([]);
    expect(names(apps('Visual Studio Code'), 'visul stuio')).toEqual(['Visual Studio Code']);
  });

  it('forgives nothing under four letters', () => {
    expect(names(apps('Excel', 'Word'), 'exl')).toEqual([]);
    expect(names(apps('Word'), 'wrd')).toEqual([]);
    expect(names(apps('C++'), 'c+-+')).toEqual([]);
    expect(names(apps('Office 2024'), '2025')).toEqual([]);
  });

  it('ranges point at the original letters when folding changes their number', () => {
    expect(marked('Le\u0301 Cafe\u0301 App', 'cafe')).toEqual(['Cafe\u0301']);
    expect(marked('مُحَرِّر', 'حرر')).toEqual(['حَرِّر']);
    expect(marked('O\uFB03ce Tools', 'tools')).toEqual(['Tools']);       // the ffi ligature is one letter here, three when folded
    expect(marked('O\uFB03ce', 'offi')).toEqual(['O\uFB03']);
    expect(marked('😀 Straße Map', 'map')).toEqual(['Map']);
    expect(marked('👨‍👩‍👧 Family', '👩')).toEqual(['👨‍👩‍👧']);              // never cut an emoji apart
    expect(marked('Visual Studio', 'visualst')).toEqual(['Visual', 'St']);
    expect(marked('İstanbul Kart', 'kart')).toEqual(['Kart']);
  });

  it('ranges are in order, apart, and inside the name for any mix', () => {
    const bits = ['e\u0301', 'ﬁ', 'ß', 'آ', 'ة', '\u064E', '👨‍👩‍👧', '🇪🇬', ' ', 'İ', '++', '™', 'Word', '-', '\uD83D', '\u200F'];
    let seed = 7;
    const pick = () => bits[(seed = (seed * 1103515245 + 12345) % 2147483648) % bits.length];
    for (let n = 0; n < 1500; n++) {
      const name = Array.from({ length: 1 + (n % 7) }, pick).join('');
      const q = Array.from({ length: 1 + (n % 4) }, pick).join('');
      for (const { ranges } of searchApps(apps(name), q)) {
        let last = -1;
        for (const [a, b] of ranges) { expect(a).toBeGreaterThan(last); expect(b).toBeGreaterThan(a); last = b; }
        expect(last).toBeLessThanOrEqual(name.length);
      }
    }
  });

  it('leaves the given list alone', () => {
    const list = apps('b', 'a');
    searchApps(list, ''); searchApps(list, 'a');
    expect(list.map((a) => a.name)).toEqual(['b', 'a']);
  });

  it('answers in under 16 ms with 400 programs', () => {
    const list = apps(...Array.from({ length: 400 }, (_, i) => `${['Microsoft Visual Studio Code', 'Café Müller Éditeur', 'آلة حاسبة متقدمة', 'Network Connections'][i % 4]} ${i}`));
    searchApps(list, 'x'); // the first letter also reads the names
    for (const q of ['v', 'vsc', 'visul studio cod', 'حاسبه', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '']) {
      const ms = Math.min(...[0, 1, 2].map(() => { const t = performance.now(); searchApps(list, q); return performance.now() - t; }));
      expect(ms, `"${q}"`).toBeLessThan(16);
    }
  });
});

describe('firstLetter', () => {
  it('is a whole letter, also for emoji and accents, and never empty', () => {
    expect(firstLetter('excel')).toBe('E');
    expect(firstLetter('👨‍👩‍👧 Family')).toBe('👨‍👩‍👧');
    expect(firstLetter('  e\u0301dit')).toBe('E\u0301');
    expect(firstLetter('')).toBe('?');
  });
});
