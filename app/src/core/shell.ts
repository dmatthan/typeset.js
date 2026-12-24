/** Browser functions that the reader uses: checking a URL, full screen, and saving a file. */

/** Saves a file by clicking a link to it. */
function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export const shell = {
  /** The URL that a book's link leads to, if it is http, https or mailto. Null for any other. The
   *  importer drops the others too (`outward` in crates/model/src/lib.rs). */
  outward(url: string): URL | null {
    try {
      const u = new URL(url);
      return ['https:', 'http:', 'mailto:'].includes(u.protocol) ? u : null;
    } catch {
      return null;
    }
  },
  async toggleFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    else await document.documentElement.requestFullscreen?.().catch(() => {});
  },
  /** Saves text as a file. */
  saveText(name: string, text: string, ext: 'md' | 'json' = 'md') {
    download(new Blob([text], { type: ext === 'md' ? 'text/markdown' : 'application/json' }), name);
  },
};
