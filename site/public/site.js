// volumen.page's own script, on each of its pages: the book embedded on the page
// opens on a page of its text, and each code block has a button that copies it, and its parts
// in their colours.
(() => {
  // the book on this page opens at its Imprint (Standard Ebooks' page, with its picture), by
  // its name in the contents
  addEventListener(
    'typeset-ready',
    e => {
      // (the event comes from a <typeset-book>: one with goTo)
      const book = /** @type {HTMLElement & { goTo(where: { section: number }): void }} */ (e.target);
      const { contents } = /** @type {CustomEvent<{ contents: { section: number, title: string }[] }>} */ (e).detail;
      const imprint = contents.find(c => c.title === 'Imprint');
      if (imprint && book.closest?.('.demo')) book.goTo(imprint);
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
      b.setAttribute('aria-live', 'polite');
      b.onclick = async () => {
        try {
          await navigator.clipboard.writeText(/** @type {HTMLElement} */ (pre.querySelector('code')).textContent);
          b.textContent = 'Copied';
        } catch {
          b.textContent = 'Not copied';
        }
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
