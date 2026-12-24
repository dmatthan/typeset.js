import { devices, test as pw, expect } from '@playwright/test';

/** `CPU=4` slows each test's page to a quarter of this machine's speed (in Chromium), to find tests
 *  that depend on timing. Pages in contexts that a test creates itself are not slowed. */
const CPU = Number(process.env.CPU) || 0;

/** A phone's screen and touch, in the project's own browser. */
const { defaultBrowserType: _, ...iphone } = devices['iPhone 13'];
export const phone = iphone;

/** The reader's default is reduced motion. The tests check the animations, so their pages follow
 *  the system's setting instead, which is full motion. `motion: null` leaves the storage alone. */
export const test = pw.extend<{ motion: 'system' | null }>({
  motion: ['system', { option: true }],
  page: async ({ page, browserName, motion }, use) => {
    if (CPU > 1 && browserName === 'chromium')
      await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU });
    if (motion)
      await page.addInitScript(() => {
        try {
          const k = 'typeset.settings',
            s = JSON.parse(localStorage.getItem(k) || '{}');
          if (!('motion' in s)) localStorage.setItem(k, JSON.stringify({ ...s, motion: 'system' }));
        } catch {
          /* storage unavailable */
        }
      });
    await use(page);
  },
});
export { expect };
