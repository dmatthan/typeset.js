import { expect, test } from 'vitest';
import { filesAt } from '../src/core/fonts';

const files = (name: string, ...weights: number[]) => filesAt(name, weights)?.map(f => f.file);

test("a family's files are those CSS's font matching takes for the weights asked", () => {
  const upright = (w: number) => files('Charis', w)![0].replace(/^Charis-|\.ttf$/g, '');
  expect([300, 400, 430, 500, 520, 600, 650, 900].map(upright)).toEqual([
    'Regular',
    'Regular',
    'Medium',
    'Medium',
    'SemiBold',
    'SemiBold',
    'Bold',
    'Bold',
  ]);
  expect(files('Charis~ext', 400, 700)).toEqual([
    'Charis-Regular.ext.ttf',
    'Charis-Italic.ext.ttf',
    'Charis-Bold.ext.ttf',
    'Charis-BoldItalic.ext.ttf',
  ]);
});

test('a variable face has one file for every weight, and a family of no bundled face none', () => {
  expect(files('Literata', 400, 650)).toEqual(['Literata.ttf', 'Literata-Italic.ttf']);
  expect(files('JetBrains Mono', 400, 700)).toEqual(['JetBrainsMono.ttf']);
  expect(files('Georgia', 400)).toBeUndefined();
});
