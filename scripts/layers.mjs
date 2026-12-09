// The layers' breaches, each at its file and line: reads what dependency-cruiser found
// (its JSON, on stdin: `npm --prefix app run layers`, which scripts/lint.sh runs; the rules
// are in app/.dependency-cruiser.mjs) and prints every import that crosses a layer where it
// is written. dependency-cruiser names the two modules only; the line is found here, as
// the place the specifier is quoted in a statement that is not `import type`/`export type`.
//
// Exits 1 if there is any breach, or if nothing was read (a rule over no files holds
// nothing).
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The lines (from 1) where `spec` is imported or re-exported for more than its types. */
export function lines(text, spec) {
  const found = [];
  for (const m of text.matchAll(new RegExp(`(['"\`])${escape(spec)}\\1`, 'g'))) {
    // the statement it is in: from the nearest `import` or `export` before it
    const before = text.slice(0, m.index);
    const start = [...before.matchAll(/\b(?:import|export)\b/g)].at(-1)?.index ?? 0;
    if (/^(import|export)\s+type\b/.test(before.slice(start))) continue;
    found.push(before.split('\n').length);
  }
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = new URL('..', import.meta.url).pathname;
  // (stdin read as a stream: Node 26.13 reading a pipe whole at once can corrupt its heap)
  let json = '';
  for await (const chunk of process.stdin) json += chunk;
  const { modules, summary } = JSON.parse(json);
  if (!summary.totalCruised) {
    console.error('dependency-cruiser read no modules: is the path right?');
    process.exit(1);
  }
  const comments = new Map(summary.ruleSetUsed.forbidden.map(r => [r.name, r.comment]));
  let breaches = 0;
  for (const { source, dependencies } of modules) {
    for (const { module, resolved, rules = [] } of dependencies) {
      for (const { name, severity } of rules) {
        if (severity !== 'error') continue;
        breaches++;
        const at = relative(root, resolve(source));
        const where = lines(readFileSync(source, 'utf8'), module);
        const why = `${name}: imports ${resolved} (${comments.get(name)})`;
        for (const line of where.length ? where : ['?']) console.error(`${at}:${line}: ${why}`);
      }
    }
  }
  process.exit(breaches ? 1 : 0);
}
