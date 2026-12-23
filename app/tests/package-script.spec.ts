/** What a page's own script is told and may ask, for an interface of its own (`ui="none"`). */
import type { Page } from '@playwright/test';
import { expect, test } from './base';
import { heardOf, hostPage, ready } from './page';

test.use({ motion: null });

const show = async (p: Page, attrs = 'ui="none"') => {
  await hostPage(p, `<typeset-book src="/books/meditations.epub" ${attrs} style="height: 560px"></typeset-book>`);
  await ready(p);
};
const call = (p: Page, name: string, arg: unknown) =>
  p.evaluate(([n, a]) => (document.querySelector('typeset-book') as any)[n as string](a), [name, arg] as const);
const where = (p: Page) => heardOf(p, 'progress').then(a => a.at(-1));

test('the contents, and where the reader is, in the same words', async ({ page: p }) => {
  await show(p);
  const [{ chapters, contents }] = await heardOf(p, 'ready');
  expect(contents.length).toBeGreaterThanOrEqual(chapters);
  expect(contents.map((c: any) => c.section)).toEqual(contents.map((_: unknown, i: number) => i + 1));
  expect(contents.filter((c: any) => c.chapter).map((c: any) => c.chapter)).toEqual(
    Array.from({ length: chapters }, (_, i) => i + 1),
  );
  expect(contents.every((c: any) => typeof c.title === 'string' && c.title)).toBe(true);
  // the title page is no part of it
  await expect.poll(() => where(p)).toMatchObject({ page: 1, section: null, chapter: null, title: null });
  // each kind of place, told as the contents have it
  const third = contents.find((c: any) => c.chapter === 3);
  await call(p, 'goTo', { chapter: 3 });
  await expect.poll(() => where(p)).toMatchObject(third);
  const there = await where(p);
  await call(p, 'goTo', { section: 1 });
  await expect.poll(() => where(p)).toMatchObject(contents[0]);
  await call(p, 'goTo', { section: third.section });
  await expect.poll(() => where(p)).toEqual(there);
  // a page on, told as a page on
  await p.evaluate(() => (document.querySelector('typeset-book') as any).next());
  await expect.poll(() => where(p).then(w => w.page)).toBeGreaterThan(there.page);
  // the end is the last page; none there is, nowhere
  await call(p, 'goTo', { at: 1 });
  await expect.poll(() => where(p).then(w => w.at)).toBe(1);
  const end = await where(p);
  expect(end.page).toBeLessThanOrEqual(end.pages);
  await call(p, 'goTo', { section: 999 });
  await call(p, 'goTo', { section: 0 });
  await p.waitForTimeout(600);
  expect(await where(p)).toEqual(end);
  // the window narrower: other pages, told without a turn
  await p.locator('typeset-book').evaluate(b => ((b as HTMLElement).style.width = '340px'));
  await expect.poll(() => where(p).then(w => w.pages)).not.toBe(end.pages);
});
