/** The engine in its worker: started when needed, ended when not, started again after a fault. */
import { cur, expect, openSample, settled, test } from './fixtures';

test('a fault in the engine: a plain message, and the engine starts again', async ({ page: p }) => {
  await openSample(p);
  const out = await p.evaluate(async () => {
    const R = (window as any).__typeset.reader,
      core = R.core,
      id = R.book.id;
    // a layout already asked for when the fault comes is answered by the new engine
    const late = core.layout(id, [0], R.appearance.params(R.M), [['Literata', 'Literata.ttf']]).then(
      () => 'ok',
      (e: Error) => e.message,
    );
    const fault = await core.faultForTest().then(
      () => 'no fault',
      (e: Error) => e.message,
    );
    const after = await core.layout(id, [1], R.appearance.params(R.M), [['Literata', 'Literata.ttf']]).then(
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
    return [
      await said(R.core.faultForTest(true)),
      await said(R.core.layout(R.book.id, [1], R.appearance.params(R.M), [['Literata', 'Literata.ttf']])),
    ];
  });
  expect(out[0]).toMatch(/^The reader’s engine stopped \(.+; \d+ MB in use\)\.$/);
  expect(out[1]).toBe('ok');
});

test('a file already read is known by what is in it, and not read again', async ({ page: p }) => {
  await openSample(p);
  const out = await p.evaluate(async () => {
    const { core } = (window as any).__typeset.reader;
    const file = () => new TextEncoder().encode('Chapter One\n\nA short book.');
    const { id } = await core.importFile(file(), 'a.txt');
    const part = await core.importFile(file(), 'a.txt', [1, 1]);
    await core.remove(id);
    // (it is gone: named as one there is, it is not read, so there is none to open)
    const again = await core.importFile(file(), 'b.txt', undefined, [id]);
    const opened = await core.open(again.id).then(
      () => 'opened',
      (e: Error) => e.message,
    );
    return { same: again.id === id, part: part.id === id, opened };
  });
  expect(out).toMatchObject({ same: true, part: false });
  expect(out.opened).toMatch(/no longer kept/);
});
