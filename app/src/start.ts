/** A page's start, the app's (main.ts) or a book's on another site's page (embed.ts): the
 *  engine for its platform, the stored state, then the page's own shell. */
import { mount, type Component } from 'svelte';
import './styles/tokens.css';
import './styles/reader.css';
import { makeCore } from './core';
import type { Core } from './core/types';
import { initKV } from './core/kv';
import { at, PACKAGE } from './core/root';
import { embedded, embedOpts } from './core/embed';
import { toast } from './state.svelte';
import { watchTouch, noPageZoom, followKeyboard } from './ui/touch';
import { ringFollowsKeys } from './ui/ring';

/** Starts the page with its shell, loaded only once the state is (its modules read their
 *  stored settings as they load). */
export async function start(shell: () => Promise<{ default: Component<{ core: Core }> }>) {
  watchTouch();
  noPageZoom();
  followKeyboard();
  ringFollowsKeys();

  let core: Core | undefined;
  try {
    // (a book on someone else's page keeps nothing, unless it was asked to: core/embed.ts)
    await initKV({
      memory: embedded && !embedOpts.remember,
      // (someone else's page is not the place to say so)
      onfail: () => {
        if (!embedded)
          toast('There is no room left here for your latest changes: they last while this page is open.', 8000);
      },
    });
    core = await makeCore();
    const { default: Shell } = await shell();
    mount(Shell, { target: document.getElementById('app')!, props: { core } });
  } catch (e) {
    // never a blank page: what went wrong, and what to try
    const p = document.createElement('p');
    p.className = 'failed';
    p.textContent = `The reader could not start (${(e as Error)?.message || e}). Reloading the page usually helps.`;
    document.getElementById('app')!.append(p);
    throw e;
  }

  // the web build works offline once visited (sw.js); never in development or the desktop app
  // (not the package's: a service worker would take a part of someone else's site)
  if (import.meta.env.PROD && !PACKAGE && 'serviceWorker' in navigator && !('__TAURI_INTERNALS__' in window)) {
    navigator.serviceWorker.register(at('sw.js')).catch(() => {});
    // tell it what was fetched before it was in charge; and again now and then, as books
    // open (it keeps only what it lacks)
    const keep = async () => {
      const reg = await navigator.serviceWorker.ready;
      const urls = [...performance.getEntriesByType('resource').map(e => e.name), ...((await core?.fetched?.()) ?? [])];
      reg.active?.postMessage({ keep: urls });
    };
    void keep();
    setInterval(() => void keep(), 30000);
  }
}
