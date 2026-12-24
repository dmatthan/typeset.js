// The script of the website's pages: goes to a page of the demo book, colours the code examples and
// adds a copy button to each.
(() => {
  // The demo book opens at its Imprint, a page with a picture and text, which is found by its title
  // in the contents.
  addEventListener(
    'typeset-ready',
    e => {
      // The event's target is a <typeset-book>.
      const book = /** @type {HTMLElement & { goTo(where: { section: number }): void }} */ (e.target);
      const { contents } = /** @type {CustomEvent<{ contents: { section: number, title: string }[] }>} */ (e).detail;
      const imprint = contents.find(c => c.title === 'Imprint');
      if (imprint && book.closest?.('.demo')) book.goTo(imprint);
    },
    { once: true },
  );

  // Colours the tags, attributes, values and commands of a code example. The text stays the same.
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
