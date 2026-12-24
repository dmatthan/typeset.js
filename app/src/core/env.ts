/** What the browser is, and when it is idle. */
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

/** Safari itself (not Chrome or Firefox on iOS, which wrap WebKit with their own bars). */
export const isSafari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Android/.test(ua);

/** Runs `f` in idle time. Safari has no `requestIdleCallback`: there it runs just after a frame is
 *  drawn, or `wait` ms after that. Returns a function that cancels it. */
export function whenIdle(f: () => void, wait = 0): () => void {
  if (window.requestIdleCallback) {
    const h = window.requestIdleCallback(f, { timeout: 400 });
    return () => window.cancelIdleCallback(h);
  }
  let t = 0;
  const raf = requestAnimationFrame(() => (t = window.setTimeout(f, wait)));
  return () => {
    cancelAnimationFrame(raf);
    clearTimeout(t);
  };
}
