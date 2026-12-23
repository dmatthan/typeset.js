// volumen.page's own script (the page and the privacy page): the book embedded on the page
// opens on a page of its text, and each code block has a button that copies it, and its parts
// in their colours.
(() => {
  // the book on this page opens at its Imprint (Standard Ebooks' page, with its picture):
  // the book's second page, from 0.0016 to 0.0042 of it in its box (493 by 650), so the
  // middle of that, which is the second page in a book of 290 to 570 pages, whatever the
  // box a phone gives it (a test holds it there)
  addEventListener(
    'typeset-ready',
    e => {
      // (the event comes from a <typeset-book>: one with goTo)
      const book = /** @type {HTMLElement & { goTo(where: { at: number }): void }} */ (e.target);
      if (book.closest?.('.demo')) book.goTo({ at: 0.0029 });
    },
    { once: true },
  );

  // a snippet's parts (tags, attributes, values, commands) in their colours; the text is
  // the same, so what is copied is too
  const TOKENS = /(<\/?)([\w-]+)|([\w-]+)(=)("[^"]*")|(>)|^(npm|npx)\b/gm;
  /** @param {string} s */
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /** @param {string} cls
   *  @param {string} s */
  const k = (cls, s) => `<span class="k-${cls}">${esc(s)}</span>`;
  /** @param {Element} code */
  function colour(code) {
    const t = code.textContent;
    let out = '',
      at = 0;
    for (const m of t.matchAll(TOKENS)) {
      const [, open, tag, attr, , str, close, cmd] = m;
      out +=
        esc(t.slice(at, m.index)) +
        (open
          ? k('p', open) + k('tag', tag)
          : attr
            ? k('attr', attr) + k('p', '=') + k('str', str)
            : close
              ? k('p', close)
              : k('cmd', cmd));
      at = m.index + m[0].length;
    }
    code.innerHTML = out + esc(t.slice(at));
  }

  function copies() {
    for (const code of document.querySelectorAll('pre.code code, .opts code')) colour(code);
    for (const pre of document.querySelectorAll('pre.code')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'copy';
      b.textContent = 'Copy';
      b.onclick = async () => {
        try {
          await navigator.clipboard.writeText(/** @type {HTMLElement} */ (pre.querySelector('code')).textContent);
        } catch {
          return;
        }
        b.textContent = 'Copied';
        b.classList.add('done');
        setTimeout(() => {
          b.textContent = 'Copy';
          b.classList.remove('done');
        }, 1600);
      };
      pre.append(b);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', copies);
  else copies();
})();
