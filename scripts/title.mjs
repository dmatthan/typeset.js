// Checks a pull request title against the convention in CONTRIBUTING.md, `type(scope): summary`.
// Prints the problem and exits 1 if it does not follow it.
//
//   node scripts/title.mjs "fix(press): break web addresses after slashes"

const TYPES = ['feat', 'fix', 'perf', 'refactor', 'test', 'docs', 'build', 'ci', 'chore'];
const SCOPES = ['model', 'ingest', 'press', 'engine', 'wasm', 'reader', 'ui', 'package', 'site', 'deps', 'repo'];
const MAX = 72;

/** What is wrong with `title`, or null. */
export function titleProblem(title) {
  const m = /^(\w+)\(([\w-]+)\)!?: (.+)$/.exec(title);
  if (!m) return `not in the form type(scope): summary (types: ${TYPES.join(', ')}; scopes: ${SCOPES.join(', ')})`;
  const [, type, scope, summary] = m;
  if (!TYPES.includes(type)) return `type "${type}" is not one of ${TYPES.join(', ')}`;
  if (!SCOPES.includes(scope)) return `scope "${scope}" is not one of ${SCOPES.join(', ')}`;
  if (!/^[a-z0-9`]/.test(summary)) return 'the summary must begin in lower case';
  if (/\.$/.test(summary)) return 'the summary must not end with a full stop';
  // Dependabot writes the titles in `deps`, and those of grouped updates are longer.
  if (title.length > MAX && scope !== 'deps') return `${title.length} characters; at most ${MAX}`;
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problem = titleProblem(process.argv[2] ?? '');
  if (problem) {
    console.error(`Title: ${problem}.\nSee CONTRIBUTING.md, "Commits and titles".`);
    process.exit(1);
  }
}
