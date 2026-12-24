/** Copies text to the clipboard, and returns whether that succeeded. The asynchronous clipboard API
 *  needs a secure page (https), and in an iframe also the permission of the host page. Where it is
 *  not available, the text is selected in a hidden field and copied with `execCommand`, which works
 *  only while a click or key press is being handled. */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* copied below */
    }
  }
  return copySelected(text);
}

function copySelected(text: string): boolean {
  const prev = document.activeElement as HTMLElement | null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.readOnly = true;
  // iOS zooms in when it focuses a field whose font is smaller than 16 px.
  ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;';
  document.body.append(ta);
  ta.focus({ preventScroll: true });
  // iOS selects the text of a field only through a range.
  const range = document.createRange();
  range.selectNodeContents(ta);
  const sel = getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    /* not allowed */
  }
  sel?.removeAllRanges();
  ta.remove();
  prev?.focus?.({ preventScroll: true });
  return ok;
}
