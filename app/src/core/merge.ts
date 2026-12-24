/** Merges the changes that two tabs made to one stored value. `base` is the value before the
 *  changes, `mine` this tab's value, and `theirs` the other tab's.
 *
 *  Objects are merged by field, and lists by the `id` of their items, or by the items themselves in
 *  a list of strings. Anything else is one value. If only one tab changed a value, that change is
 *  kept; if both did, `mine` is. An entry that one tab removed is removed, unless the other tab
 *  changed it. */
export function merge(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  const m = entries(mine),
    t = entries(theirs);
  if (!m || !t || Array.isArray(mine) !== Array.isArray(theirs)) return mine ?? theirs;
  const b = entries(base);
  const out: [string, unknown][] = [];
  for (const k of new Set([...t.keys(), ...m.keys()])) {
    const v = merge(b?.get(k), m.get(k), t.get(k));
    if (v !== undefined) out.push([k, v]);
  }
  return Array.isArray(mine) ? out.map(([, v]) => v) : Object.fromEntries(out);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function entries(v: unknown): Map<string, unknown> | null {
  if (!v || typeof v !== 'object') return null;
  if (!Array.isArray(v)) return new Map(Object.entries(v));
  const ids = v.map(x => (typeof x === 'string' ? x : x?.id));
  return ids.every(id => typeof id === 'string') ? new Map(v.map((x, i) => [ids[i], x])) : null;
}
