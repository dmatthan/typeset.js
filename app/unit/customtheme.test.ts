/** Unit tests of the themes that a host page passes to `setTheme` (reader/customtheme.ts). */
import { expect, test } from 'vitest';
import { contrast } from '../src/reader/color';
import { customTheme } from '../src/reader/customtheme';
import { STOCK } from '../src/reader/palette';
import type { Theme } from '../src/reader/themes.svelte';

const read = (fields: object) => customTheme({ format: 'typeset-theme/1', ...fields }) as Theme;

test('only `format` is required', () => {
  const t = read({});
  expect(t).toMatchObject({ name: 'Untitled', size: 13, light: STOCK.light, dark: STOCK.dark });
  expect(t.type).toEqual({ family: 'Literata', fallback: 'serif', weight: 400, bold: 650, boldText: 500, axes: {} });
  expect(t.options).toMatchObject({ lineSpacing: 1.2, margins: 0, justify: true, hyphenate: true, boldText: false });
});

test('what is not a theme is refused with a reason', () => {
  for (const v of [null, 7, 'slate']) expect(customTheme(v)).toEqual({ error: 'It is not an object.' });
  for (const v of [{}, { name: 'Harbour' }, { format: 'typeset-theme/2' }])
    expect(customTheme(v)).toEqual({ error: 'Its "format" is not "typeset-theme/1".' });
});

test('a value that is not valid gets the default, and a number out of range is limited', () => {
  const t = read({
    name: 'n'.repeat(60),
    font: { family: 'Papyrus', weight: '900', axes: { SOFT: 50, wght: 900, long_name: 1, WONK: 'yes' } },
    layout: { size: 99, lineSpacing: 0, margins: -40, justify: 'no' },
    light: { paper: 'red', ink: '#1d2b33' },
  });
  expect(t.name).toHaveLength(40);
  expect(t.type).toMatchObject({ family: 'Literata', weight: 400, axes: { SOFT: 50 } });
  expect(t.size).toBe(22);
  expect(t.options).toMatchObject({ lineSpacing: 1, margins: -10, justify: true });
  expect(t.light).toEqual({ ...STOCK.light, ink: '#1d2b33' });
});

test('a bundled font brings its own fallback, unless the theme names one', () => {
  expect(read({ font: { family: 'Nunito Sans' } }).type.fallback).toBe('sans');
  expect(read({ font: { family: 'Charis' } }).type.fallback).toBe('serif');
  expect(read({ font: { family: 'Charis', fallback: 'sans' } }).type.fallback).toBe('sans');
  // A font that is not bundled is replaced by one of the kind that the theme names.
  expect(read({ font: { family: 'Verdana', fallback: 'sans' } }).type.family).toBe('Inter');
});

test('an ink or accent that is too faint on its paper is changed, and others are kept', () => {
  const { light, dark } = read({
    light: { paper: '#eef2f4', ink: '#8a8f93', accent: '#2f6f8f' },
    dark: { paper: '#1b2328', ink: '#d3dde3', accent: '#33404a' },
  });
  expect(contrast(light!.paper, light!.ink)).toBeGreaterThanOrEqual(6.95);
  expect(light).toMatchObject({ paper: '#eef2f4', accent: '#2f6f8f' });
  expect(contrast(dark!.paper, dark!.accent)).toBeGreaterThanOrEqual(3.15);
  expect(dark).toMatchObject({ paper: '#1b2328', ink: '#d3dde3' });
});
