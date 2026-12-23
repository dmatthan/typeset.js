/** What the reader asks of the browser around it: a link opened, the screen filled, a file saved. */

/** Saves a file by following a link to it. */
function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export const shell = {
  /** An address a book may link out to: the web's or mail's (as the importer keeps); null
   *  for any other. */
  outward(url: string): URL | null {
    try {
      const u = new URL(url);
      return ['https:', 'http:', 'mailto:'].includes(u.protocol) ? u : null;
    } catch {
      return null;
    }
  },
  /** Opens an address a book links to in a new tab; false for one it may not (`outward`). */
  openLink(url: string): boolean {
    const u = shell.outward(url);
    if (!u) return false;
    window.open(u.href, '_blank', 'noopener,noreferrer');
    return true;
  },
  async toggleFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    else await document.documentElement.requestFullscreen?.().catch(() => {});
  },
  /** Offers text as a file to save. */
  saveText(name: string, text: string, ext: 'md' | 'json' | 'vnotes' = 'md') {
    download(new Blob([text], { type: ext === 'md' ? 'text/markdown' : 'application/json' }), name);
  },
  /** Offers bytes as a file to save (a sealed book). */
  saveBytes(name: string, bytes: Uint8Array) {
    download(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), name);
  },
};
