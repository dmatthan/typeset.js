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

test('find: what is found, marked in the book and gone to; asked again, the last answer stands', async ({
  page: p,
}) => {
  await show(p);
  const f = p.frameLocator('typeset-book iframe');
  const found: any = await call(p, 'find', 'Rusticus');
  expect(found.total).toBeGreaterThan(1);
  expect(found.results).toHaveLength(found.total);
  expect(found.results.map((r: any) => r.result)).toEqual(found.results.map((_: unknown, i: number) => i + 1));
  const [{ contents }] = await heardOf(p, 'ready');
  for (const r of found.results) {
    expect(r.match).toMatch(/rusticus/i);
    expect(contents).toContainEqual({ section: r.section, chapter: r.chapter, title: r.title });
  }
  // gone to: its part of the book, its words marked there
  const last = found.results.at(-1);
  await call(p, 'goTo', { result: last.result });
  await expect.poll(() => where(p)).toMatchObject({ section: last.section });
  await expect(f.locator('.col mark.h6').filter({ hasText: /rusticus/i })).toBeInViewport();
  await expect(f.getByRole('searchbox')).toHaveCount(0);
  const there = await where(p);
  await call(p, 'goTo', { result: found.total + 1 });
  // two at once: each its own
  const two: any = await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    return Promise.all([b.find('virtue'), b.find('Rusticus')]);
  });
  expect(two[1].total).toBe(found.total);
  expect(two[0].results.every((r: any) => /virtue/i.test(r.match))).toBe(true);
  // nothing asked, nothing marked
  expect(await call(p, 'find', '')).toEqual({ total: 0, results: [] });
  expect(await where(p)).toEqual(there);
  // the book opened again: what was asked of the one before is answered, one way or the other
  const gone = await p.evaluate(() => {
    const b = document.querySelector('typeset-book') as any;
    const asked = b.find('virtue').then(
      () => 'answered',
      (e: Error) => e.message,
    );
    b.setAttribute('theme', 'linen');
    return asked;
  });
  expect(gone).toMatch(/opened again/);
});
