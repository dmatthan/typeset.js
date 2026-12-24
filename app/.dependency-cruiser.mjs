// The rules for imports between the reader's layers, and the options for its module graph.
// `npm run layers` checks the rules; `npm run graph` writes the graph to app/graph/ as Mermaid.
//
//   - `core/` (the platform) does not import `reader/`, `ui/` or the shared state.
//   - `reader/` does not import `ui/`.
//   - The shared state (`state.svelte.ts`) imports types only.
//
// Imports of types are exempt, since they are erased. `import { type X }` is not erased under
// verbatimModuleSyntax and still loads the module; ESLint's no-import-type-side-effects reports it.
const TYPES = ['type-only', 'type-import'];

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'core-is-the-platform',
      comment: 'core/ does not import reader/, ui/ or the shared state',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/((reader|ui)/|state\\.svelte)', dependencyTypesNot: TYPES },
    },
    {
      name: 'reader-not-ui',
      comment: 'reader/ does not import ui/',
      severity: 'error',
      from: { path: '^src/reader/' },
      to: { path: '^src/ui/', dependencyTypesNot: TYPES },
    },
    {
      name: 'state-imports-types',
      comment: 'the shared state imports types only',
      severity: 'error',
      from: { path: '^src/state\\.svelte\\.ts$' },
      to: { path: '^src/', dependencyTypesNot: TYPES },
    },
  ],
  options: {
    // the reader's own modules, with the engine's generated bindings as one
    includeOnly: '^src/',
    collapse: '^src/core/pkg/',
    // needed to tell type imports from the others
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
