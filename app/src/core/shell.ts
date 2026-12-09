/** Window-level actions that differ between the desktop app and a browser tab. */

/** In the desktop app; never in the package's reader, whose build then leaves the desktop's
 *  code out. (The build's flag as a condition, not `!PACKAGE &&`: the bundler folds this
 *  form to `false` and drops the imports behind it; the other it keeps.) */
export const isTauri = import.meta.env.TYPESET_PACKAGE
  ? false
  : typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** A browser tab saves a file by following a link to it. */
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
  /** Opens an address a book links to, outside the reader: a new tab, or the system's
   *  browser; false for one it may not (`outward`). */
  async openLink(url: string): Promise<boolean> {
    const u = shell.outward(url);
    if (!u) return false;
    if (isTauri) {
      const { invoke } = await import('@tauri-apps/api/core');
      // (the system may have nothing to open it with: that link cannot be opened)
      return invoke('open_url', { url: u.href }).then(
        () => true,
        () => false,
      );
    }
    window.open(u.href, '_blank', 'noopener,noreferrer');
    return true;
  },
  async toggleFullscreen() {
    if (isTauri) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const w = getCurrentWindow();
      await w.setFullscreen(!(await w.isFullscreen()));
      return;
    }
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    else await document.documentElement.requestFullscreen?.().catch(() => {});
  },
  /** Offers text as a file to save. Returns false if the reader cancelled. */
  async saveText(name: string, text: string, ext: 'md' | 'json' | 'vnotes' = 'md'): Promise<boolean> {
    if (isTauri) {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<boolean>('save_text', { name, text, ext });
    }
    download(new Blob([text], { type: ext === 'md' ? 'text/markdown' : 'application/json' }), name);
    return true;
  },
  /** Offers bytes as a file to save (a sealed book). Returns false if cancelled. */
  async saveBytes(name: string, bytes: Uint8Array): Promise<boolean> {
    if (isTauri) {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<boolean>('save_bytes', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
    }
    download(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), name);
    return true;
  },
  /** Saves and releases resources before the app exits (set by the app). */
  beforeQuit: async () => {},
  async quit() {
    if (!isTauri) return;
    // (what could not be saved is said, and the window closes all the same: it must)
    await shell.beforeQuit().catch(err => console.error('Not saved before quitting:', err));
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('quit_now');
  },
  /** Routes the window's close button through `quit`. */
  async watchClose() {
    if (!isTauri) return;
    const { listen } = await import('@tauri-apps/api/event');
    await listen('typeset://closing', () => void shell.quit());
  },
};
