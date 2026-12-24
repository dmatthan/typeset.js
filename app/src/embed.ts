/** The script of the reader's page (embed.html), which typeset.js loads in an iframe. It loads the
 *  stored state, then starts the engine and the reader. */
import { mount } from 'svelte';
import './styles/tokens.css';
import './styles/reader.css';
import { webCore } from './core/web';
import { initKV } from './core/kv';
import { embedOpts, tellPage } from './core/embed';
import { watchTouch, noPageZoom, followKeyboard } from './ui/touch';
import { ringFollowsKeys } from './ui/ring';

// The element on the host page checks for this attribute, to know that the reader has loaded
// (`arrived` in book.js).
document.documentElement.dataset.reader = '';
watchTouch();
noPageZoom();
followKeyboard();
ringFollowsKeys();

const target = document.getElementById('app')!;
try {
  // The user's state is stored only if the page sets `remember`. Without it, the book itself is
  // still stored for a day (`visited` in core/db.ts).
  initKV({ memory: !embedOpts.remember });
  // Imported after the state is loaded, because its modules read the stored settings as they load.
  const { default: Embed } = await import('./ui/Embed.svelte');
  mount(Embed, { target, props: { core: webCore() } });
} catch (e) {
  // The page shows what went wrong and what to do.
  const message = `The reader could not start (${(e as Error)?.message || e}). Reloading the page usually helps.`;
  const p = document.createElement('p');
  p.className = 'failed';
  p.textContent = message;
  target.append(p);
  tellPage('error', { message });
  throw e;
}
