import { expect, test } from 'vitest';
import { fileAt, filesFor } from '../src/core/fonts';

test("a family's file for a weight is the one CSS's font matching takes", () => {
  const at = (w: number) => fileAt('Charis', w, false)!.replace(/^Charis-|\.ttf$/g, '');
  expect([300, 400, 430, 500, 520, 600, 650, 900].map(at)).toEqual([
    'Regular',
    'Regular',
    'Medium',
    'Medium',
    'SemiBold',
    'SemiBold',
    'Bold',
    'Bold',
  ]);
  expect(fileAt('Charis~ext', 700, true)).toBe('Charis-BoldItalic.ext.ttf');
  // a variable face has one for every weight, a family of no bundled face none
  expect([400, 650].map(w => fileAt('Literata', w, true))).toEqual(['Literata-Italic.ttf', 'Literata-Italic.ttf']);
  expect(fileAt('Georgia', 400, false)).toBeUndefined();
});

test('text is set in the first file of the chain that has each character, and no other is asked for', () => {
  const has: Record<string, string> = {
    'Charis-Regular.ttf': 'é',
    'Charis-Regular.ext.ttf': 'ж',
    'Charis-Italic.ttf': 'é',
    'Literata.ttf': 'é',
    'Literata.ext.ttf': 'жἈ',
    'JetBrainsMono.ttf': 'é',
  };
  const files = (...faces: [number, string][]) =>
    filesFor(
      { chain: ['Charis', 'Literata'], wght: 400, bold: 700 },
      faces,
      (file, c) => !!has[file]?.includes(String.fromCodePoint(c)),
    ).map(f => f.join(': '));
  expect(files([0, ''])).toEqual(['Charis: Charis-Regular.ttf']);
  // a letter two have comes from the first; one none has brings nothing
  expect(files([0, 'éж'], [0, 'Ἀא'])).toEqual([
    'Charis: Charis-Regular.ttf',
    'Charis~ext: Charis-Regular.ext.ttf',
    'Literata~ext: Literata.ext.ttf',
  ]);
  // italic, bold; the monospaced face, then the theme's; the regular weight, whatever the theme's
  expect(files([1, 'é'], [2, ''])).toEqual(['Charis: Charis-Italic.ttf', 'Charis: Charis-Bold.ttf']);
  expect(files([4, 'éж'])).toEqual(['JetBrains Mono: JetBrainsMono.ttf', 'Charis~ext: Charis-Regular.ext.ttf']);
  const heavy = filesFor({ chain: ['Charis'], wght: 500, bold: 700 }, [[8, '']], () => false);
  expect(heavy).toEqual([['Charis', 'Charis-Regular.ttf']]);
});
