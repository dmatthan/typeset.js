/** Where the reader is running, as far as it needs to know. */
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

/** Safari itself (not Chrome or Firefox on iOS, which wrap WebKit with their own bars). */
export const isSafari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Android/.test(ua);
