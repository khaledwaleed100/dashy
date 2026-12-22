// @ts-ignore: Node's modules have no types in the app's test setup
import { readdirSync, readFileSync } from 'node:fs';

// Live blur makes the phone redraw everything behind each card on every frame: the photo is blurred once instead (blur-photo.ts).
describe('glass', () => {
  it('nothing in app/src blurs live', () => {
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.(ts|scss|css|html)$/.test(f) && !f.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(50);
    const found = files.filter((f) => /backdrop-filter|(?<![.\w])blur\(/i.test(readFileSync(`src/${f}`, 'utf8')));
    expect(found).toEqual([]);
  });
});
