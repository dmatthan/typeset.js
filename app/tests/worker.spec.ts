/** The engine in its worker: started when needed, ended when not, started again after a fault. */
import { cur, expect, openSample, settled, test } from './fixtures';

test('a fault in the engine: a plain message, and the engine starts again', async ({ page: p }) => {
  await openSample(p);
  const out = await p.evaluate(async () => {
    const R = (window as any).__typeset.reader,
      core = R.core,
      id = R.book.id;
    // a layout already asked for when the fault comes is answered by the new engine
    const late = core.layout(id, [0], R.appearance.params(R.M)).then(
      () => 'ok',
      (e: Error) => e.message,
    );
    const fault = await core.faultForTest().then(
      () => 'no fault',
      (e: Error) => e.message,
    );
    const after = await core.layout(id, [1], R.appearance.params(R.M)).then(
      () => 'ok',
      (e: Error) => e.message,
    );
    return { fault, late: await late, after, title: (await core.open(id)).title };
  });
  expect(out.fault).toMatch(/^The reader hit a bug of its own \(a fault made on purpose, lib\.rs:\d+\)\.$/);
  expect(out).toMatchObject({ late: 'ok', after: 'ok', title: 'The Man Who Was Thursday' });
  // and the reader still turns
  const k = await cur(p);
  await p.keyboard.press('ArrowRight');
  await settled(p);
  expect(await cur(p)).toBe(k + 1);
});

test('an engine out of stack still answers, and starts again', async ({ page: p, browserName }) => {
  // (Playwright's headless Chromium dies of any WebAssembly read out of bounds; Chrome does not)
  test.skip(browserName === 'chromium', 'the headless shell has no trap handler');
  await openSample(p);
  const out = await p.evaluate(async () => {
    const R = (window as any).__typeset.reader;
    const said = (q: Promise<unknown>) =>
      Promise.race([
        q.then(
          () => 'ok',
          (e: Error) => e.message,
        ),
        new Promise(r => setTimeout(() => r('no answer'), 5000)),
      ]);
    return [await said(R.core.faultForTest(true)), await said(R.core.layout(R.book.id, [1], R.appearance.params(R.M)))];
  });
  expect(out[0]).toMatch(/^The reader’s engine stopped \(.+; \d+ MB in use\)\.$/);
  expect(out[1]).toBe('ok');
});

test('the engine starts when needed and ends when no book is open; the library needs it not', async ({ page: p }) => {
  await openSample(p);
  expect(await p.evaluate(() => (window as any).__typeset.reader.core.running())).toBe(true);
  await p.keyboard.press('q');
  await expect(p.locator('.shelf')).toBeVisible();
  // (the real wait is minutes) and what is asked meanwhile does not keep it: a search,
  // the offline cache's question every 30 s
  await p.evaluate(async () => {
    const c = (window as any).__typeset.reader.core;
    c.idle(600);
    await c.fetched();
    await c.searchLibrary('syme');
  });
  expect(await p.evaluate(() => (window as any).__typeset.reader.core.running())).toBe(true);
  await expect
    .poll(() => p.evaluate(() => (window as any).__typeset.reader.core.running()), { timeout: 4000 })
    .toBe(false);
  // the library, its covers, a book added: all without the engine of reading
  await p.reload();
  await p.locator('.book[data-id]').first().waitFor();
  // (after the reader's first measurements, which start it)
  await expect
    .poll(() =>
      p.evaluate(() => {
        const c = (window as any).__typeset.reader.core;
        c.idle(0);
        return new Promise(r => setTimeout(() => r(c.running()), 100));
      }),
    )
    .toBe(false);
  await expect(p.locator('.book[data-id]')).toHaveCount(1);
  await p.setInputFiles('input[type=file]', {
    name: 'small.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Title: Small\n\n' + 'Words of a book. '.repeat(300)),
  });
  await expect(p.locator('.book[data-id]')).toHaveCount(2);
  // and a book opens as before, the engine started again
  await p.locator('.book[data-id]').first().click();
  await p.waitForFunction(() => {
    const r = (window as any).__typeset.reader;
    return r.reading && r.strip && r.strip.layouts.size === r.book.sections.length;
  });
  await expect(p.locator('.col .ln').first()).toBeVisible();
});
