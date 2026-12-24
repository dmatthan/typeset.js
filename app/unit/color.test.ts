/** Unit tests of the colour functions (reader/color.ts), each on hundreds of colours. */
import { expect, test } from 'vitest';
import { contrast, fitContrast, fromOklch, hexToRgb, toOklch } from '../src/reader/color';

/** Pseudo-random colours, the same in every run. */
function* colours(n: number) {
  let x = 7;
  for (let i = 0; i < n; i++) {
    x = (x * 48271) % 2147483647;
    yield '#' + (x % 0x1000000).toString(16).padStart(6, '0');
  }
}

test('a colour converted to OKLCH and back is the same', () => {
  for (const c of colours(400)) {
    const back = hexToRgb(fromOklch(...toOklch(hexToRgb(c)!)))!;
    hexToRgb(c)!.forEach((v, i) => expect(Math.abs(v - back[i]) * 255, c).toBeLessThan(3));
  }
});

test('fitContrast() reaches the contrast asked for where black or white ink could', () => {
  const inks = [...colours(120)];
  [...colours(120)].reverse().forEach((paper, i) => {
    const most = Math.max(contrast(paper, '#000000'), contrast(paper, '#ffffff'));
    const got = contrast(paper, fitContrast(paper, inks[i], 4.5, 13));
    if (most > 7) expect(got, `${inks[i]} on ${paper}`).toBeGreaterThan(4.4);
  });
});
