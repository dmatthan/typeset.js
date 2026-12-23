/** Who this reader is, as what they export says (notesfile.ts): an id of their own, the same
 *  in every file, so that two of theirs can be told from two readers'. Kept apart from
 *  settings, which reset. */
import { kv } from './kv';

/** A random id; `crypto.randomUUID` exists only on secure pages (https, localhost), not on
 *  a phone trying a page over the local network. */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}

export interface Me {
  id: string;
  name: string;
}
export function me(): Me {
  let m = kv.get<Me | null>('me', null);
  if (!m) {
    m = { id: newId(), name: '' };
    kv.set('me', m);
  }
  return m;
}
