/** The reader's page (embed.html), in a frame on another site's page (core/embed.ts): the
 *  engine, the stored state, then the reader. */
import { mount } from 'svelte';
import './styles/tokens.css';
import './styles/reader.css';
import { webCore } from './core/web';
import { initKV } from './core/kv';
import { embedOpts } from './core/embed';
import { watchTouch, noPageZoom, followKeyboard } from './ui/touch';
import { ringFollowsKeys } from './ui/ring';

watchTouch();
noPageZoom();
followKeyboard();
ringFollowsKeys();

const target = document.getElementById('app')!;
try {
  // (nothing of the reader's is kept unless the page asked for it; the book is, a day: `visited`)
  await initKV({ memory: !embedOpts.remember });
  // (loaded only once the state is: its modules read their stored settings as they load)
  const { default: Embed } = await import('./ui/Embed.svelte');
  mount(Embed, { target, props: { core: webCore() } });
} catch (e) {
  // never a blank page: what went wrong, and what to try
  const p = document.createElement('p');
  p.className = 'failed';
  p.textContent = `The reader could not start (${(e as Error)?.message || e}). Reloading the page usually helps.`;
  target.append(p);
  throw e;
}
