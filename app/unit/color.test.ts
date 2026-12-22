/** Colours (reader/color.ts), over many of them. */
import { expect, test } from 'vitest';
import { contrast, fitContrast, fromOklch, hexToRgb, tame, toOklch } from '../src/reader/color';

/** The same colours each run. */
function* colours(n: number) {
  let x = 7;
  for (let i = 0; i < n; i++) {
    x = (x * 48271) % 2147483647;
    yield '#' + (x % 0x1000000).toString(16).padStart(6, '0');
  }
}

test('a colour taken to OKLCH and back is the same colour', () => {
  for (const c of colours(400)) {
    const back = hexToRgb(fromOklch(...toOklch(hexToRgb(c)!)))!;
    hexToRgb(c)!.forEach((v, i) => expect(Math.abs(v - back[i]) * 255, c).toBeLessThan(3));
  }
});

test('ink fitted to any paper has the contrast asked for, where black or white can give it', () => {
  const inks = [...colours(120)];
  [...colours(120)].reverse().forEach((paper, i) => {
    const most = Math.max(contrast(paper, '#000000'), contrast(paper, '#ffffff'));
    const got = contrast(paper, fitContrast(paper, inks[i], 4.5, 13));
    if (most > 7) expect(got, `${inks[i]} on ${paper}`).toBeGreaterThan(4.4);
  });
});

test("a desktop's colours made fit to read: the text and the accent legible, on paper of its own lightness", () => {
  expect(tame('#1a1b26', '#c0caf5', '#7aa2f7')).toMatchObject({ dark: true });
  expect(tame('#fdf6e3', '#657b83', '#268bd2')).toMatchObject({ dark: false });
  const t = tame('#fdf6e3', '#fdf6e3', '#fdf6e3')!; // (a theme whose text cannot be seen)
  expect(contrast(t.paper, t.ink)).toBeGreaterThan(6.9);
  expect(contrast(t.paper, t.accent)).toBeGreaterThan(3.1);
  expect(tame('no colour', '#000', '#000')).toBeNull();
});
