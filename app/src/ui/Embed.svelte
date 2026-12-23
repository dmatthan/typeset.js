<script lang="ts">
  /** One book in another site's page (core/embed.ts): the reader and what the page allows
   *  of it, told to the page as it goes and moved by it on request. */
  import type { BookData, Core } from '../core/types';
  import { embedOpts, embeddedBook, onCommand, tellPage, type Command } from '../core/embed';
  import { kv } from '../core/kv';
  import { Asked } from '../reader/asked';
  import { carryOwn, carryPlace } from '../reader/carry';
  import { settings } from '../reader/settings.svelte';
  import { onPaper, themeById, themes, parseTheme } from '../reader/themes.svelte';
  import { anchorOf, contentsOf } from '../reader/told';
  import { ui } from '../state.svelte';
  import type { Anchor } from '../reader/strip';
  import { reading } from './reading.svelte';
  import { readerKey, type Keyed } from './keys';
  import ReaderView from './ReaderView.svelte';
  import Shell from './Shell.svelte';

  let { core }: { core: Core } = $props();
  // svelte-ignore state_referenced_locally
  const { reader, contents } = reading(core);
  let findBar: any = $state();
  let chip: any = $state();
  const keyed: Keyed = {
    reader,
    contents,
    get chip() {
      return chip;
    },
    get findBar() {
      return findBar;
    },
  };

  /** The book has changed since its reader last had it, or was read again: what they left in
   *  it goes to it as it is now, and the earlier one goes (unless another address on this site has it). */
  async function replace(old: BookData, id: string) {
    const was = old.id;
    if (was === id) return carryPlace(core, old);
    await carryOwn(core, old, id);
    const still = kv.keys('embed.').some(k => kv.get<{ id: string } | null>(k, null)?.id === was);
    if (still) return;
    await core.remove(was);
    for (const k of kv.keys('')) if (k.endsWith('.' + was)) kv.del(k);
  }

  /** The sections that are chapters, as the page counts them. */
  const chaptersOf = (b: BookData) => b.sections.flatMap((s, i) => (s.k === 1 ? [i] : []));

  /** A theme by its name, or one the page made (`typeset-theme/1`, checked as any theme
   *  file is); for this visit only. False if it is neither. */
  function useTheme(t: unknown): boolean {
    if (typeof t === 'string') {
      if (themeById(t).id !== t) return false;
      settings.theme = t;
      return true;
    }
    const parsed = t && typeof t === 'object' ? parseTheme(JSON.stringify(t)) : null;
    if (!parsed || 'error' in parsed) return false;
    themes.mine = { ...parsed.theme, id: 'page' };
    settings.theme = 'page';
    return true;
  }

  /** Where the page has a book open that was not read before (`start`): the text's beginning is
   *  its first chapter's, or in a book without chapters its first page's after the title. */
  async function start(b: BookData): Promise<Anchor | null> {
    if (!embedOpts.start) return null;
    if (String(embedOpts.start).startsWith('epubcfi(')) return led(String(embedOpts.start));
    const chapters = chaptersOf(b);
    const sec = embedOpts.start === 'text' ? (chapters[0] ?? 0) : chapters[+embedOpts.start - 1];
    if (sec !== undefined) return { leaf: 'sect', sec, off: 0 };
    console.warn(`typeset.js: start="${embedOpts.start}" is left out: the book has ${chapters.length} chapters.`);
    return null;
  }

  /** Where a CFI leads in the book; null, and the page's author told, if nowhere. */
  async function led(cfi: string): Promise<Anchor | null> {
    const { book, strip } = reader;
    const spots = await core.findCfi(book!.id, cfi).catch(() => null);
    if (spots) return anchorOf(strip!, spots[0]);
    console.warn(`typeset.js: ${cfi} leads nowhere in the book: it is no EPUB CFI, or the book no EPUB.`);
    return null;
  }

  let error = $state('');
  if (embedOpts.theme) useTheme(embedOpts.theme);
  // the page's own paper: its theme on that paper, read light or dark as the paper is (for
  // this visit; the reader may choose another in Aa)
  if (embedOpts.paper) {
    const on = onPaper(themeById(settings.theme), embedOpts.paper);
    if (on) {
      themes.paper = { of: settings.theme, ...on };
      settings.appearance = on.dark ? 'dark' : 'light';
    }
  }
  // (what is said while waiting, from the book's fetch to its first page)
  ui.busy = 'Opening the book…';
  // svelte-ignore state_referenced_locally
  embeddedBook(core)
    .then(async r => {
      if ('error' in r) {
        error = r.error;
        return;
      }
      if (r.old) await replace(r.old, r.id);
      const failed = await reader.open(r.id, start);
      if (failed) throw failed;
      tellPage('ready', {
        title: reader.book?.title ?? '',
        chapters: reader.book ? chaptersOf(reader.book).length : 0,
        contents: reader.book ? contentsOf(reader.book) : [],
      });
    })
    .catch(e => {
      error = `The book could not be opened (${(e as Error).message}).`;
    })
    .finally(() => {
      if (error) {
        ui.busy = '';
        tellPage('error', { message: error });
      }
    });

  // where the book is: its box or the page's window, as the page last said; the screen, past
  // either, the frame's own (the browser's full screen), its leaving (Escape too) whatever
  // the page last said again
  let told = embedOpts.place;
  function placed() {
    ui.place = document.fullscreenElement ? 'screen' : told;
    const boxed = ui.place === 'box' && parent !== window;
    if (boxed !== ui.boxed) {
      ui.boxed = boxed;
      reader.placeChanged();
    }
    document.documentElement.classList.toggle('boxed', ui.boxed);
  }
  placed();
  document.addEventListener('fullscreenchange', placed);
  // svelte-ignore state_referenced_locally
  const asked = new Asked(reader);
  let heard = '';
  // (their count of changes, 0 until the first)
  $effect(() => {
    if (!ui.annVersion) return;
    void asked.highlights().then(highlights => {
      // (told once: a page that gives them back as it hears of them would never be done)
      const now = JSON.stringify(highlights);
      if (now !== heard) tellPage('highlights', { highlights });
      heard = now;
    });
  });
  onCommand(c => void command(c));
  async function command(c: Command) {
    if (c.type === 'place') {
      told = c.place;
      placed();
      return;
    }
    if (!reader.book || !reader.strip) return;
    if (c.type === 'turn') {
      reader.step(c.by);
      return;
    }
    // (a place named before the whole book is set would be travelled to by estimate)
    await reader.whole;
    if (!reader.strip) return;
    // (a theme is a face and its spacing as much as colours: the text is set again for it)
    if (c.type === 'theme') {
      if (useTheme(c.theme)) await reader.settingsChanged('layout');
      return;
    }
    if (c.type === 'ask') {
      const answer = await asked.answer(c.what, c.detail).then(
        value => ({ value }),
        (e: Error) => ({ error: e.message }),
      );
      tellPage('answer', { id: c.id, ...answer });
      return;
    }
    if (c.result !== undefined) {
      if (c.result >= 1 && c.result <= reader.finder.hits.length) reader.finder.go(c.result - 1);
      return;
    }
    if (c.highlight !== undefined) {
      asked.goTo(c.highlight);
      return;
    }
    if (c.cfi !== undefined) {
      const at = await led(c.cfi);
      if (at && reader.strip) asked.show(at);
      return;
    }
    // a chapter or an entry of the contents (counted from 1, as the page counts them), or a
    // fraction of the book
    const sec = c.chapter !== undefined ? chaptersOf(reader.book)[c.chapter - 1] : c.section! - 1;
    if (sec in reader.strip.secStart) void reader.travelTo(reader.strip.secStart[sec], false);
    // (`at` as the page hears it is the last column's in view: it is that again)
    else if (c.at !== undefined)
      void reader.travelTo(Math.round(c.at * (reader.strip.N - 1)) - (reader.M.N - 1), false);
  }

  function onKey(e: KeyboardEvent) {
    if (readerKey(e, keyed)) e.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} onkeyup={e => reader.input.keyUp(e)} onblur={() => reader.input.blur()} />

<Shell>
  {#if error}<p class="failed embed-wait" role="status">{error}</p>{/if}
  <ReaderView {reader} {contents} hidden={!ui.open} bind:chip bind:findBar />
</Shell>
