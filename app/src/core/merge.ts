/** Two tabs' changes to one stored value, put together: the value as it was (`base`), as this tab
 *  has it (`mine`) and as the other left it (`theirs`).
 *
 *  Objects are merged by field, and lists by their items' `id` (or by the items themselves, in a
 *  list of words); anything else is one value. What only one tab changed is as that tab left it;
 *  what both changed, as `mine`. An entry one tab removed is gone, unless the other changed it. */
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
