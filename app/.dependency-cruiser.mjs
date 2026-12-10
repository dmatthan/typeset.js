// The app's layers, as dependency-cruiser holds them, and its module graph. `npm run layers`
// checks them (scripts/lint.sh; scripts/layers.mjs gives each breach its line); `npm run
// graph` writes the graph, module by module and layer by layer, as Mermaid (app/graph/).
//
//   - `volumen/` is the app (the library, sharing, drafts, backup): only the app's page
//     (`main.ts`) and the app's own modules import it. Everything else is the reader the
//     package ships (`embed.ts`), and it runs without the app.
//   - `core/` is the platform and imports nothing above it: not `reader/`, `ui/` or the
//     shared state. The same holds in the app (`volumen/core/`, `volumen/reader/`,
//     `volumen/ui/`, `volumen/state.svelte.ts`).
//   - `reader/` does not import the interface (`ui/`).
//   - The shared state (`state.svelte.ts`, and the app's, `volumen/state.svelte.ts`)
//     imports types only.
//
// A type alone may cross: an `import type`, an `export type … from` or a type's
// `import('…')`, which are erased and cost nothing at run time. (`import { type X }` is not
// erased under verbatimModuleSyntax: it stays as `import {} from`, which loads the module;
// ESLint's no-import-type-side-effects has it written `import type`.)
const TYPES = ['type-only', 'type-import'];

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'reader-not-app',
      comment: 'volumen/ is the app: only main.ts and the app itself import it, never the reader',
      severity: 'error',
      from: { pathNot: '^src/(volumen/|main\\.ts$)' },
      to: { path: '^src/volumen/', dependencyTypesNot: TYPES },
    },
    {
      name: 'core-is-the-platform',
      comment: 'core/ is the platform: nothing above it',
      severity: 'error',
      from: { path: '^src/(volumen/)?core/' },
      to: { path: '^src/(volumen/)?((reader|ui)/|state\\.svelte)', dependencyTypesNot: TYPES },
    },
    {
      name: 'reader-not-ui',
      comment: 'the reader does not know the interface',
      severity: 'error',
      from: { path: '^src/(volumen/)?reader/' },
      to: { path: '^src/(volumen/)?ui/', dependencyTypesNot: TYPES },
    },
    {
      name: 'state-imports-types',
      comment: 'the shared state imports types only',
      severity: 'error',
      from: { path: '^src/(volumen/)?state\\.svelte\\.ts$' },
      to: { path: '^src/', dependencyTypesNot: TYPES },
    },
  ],
  options: {
    // the app's own modules (the layers are theirs; a package belongs to none), the
    // engine's generated bindings one box
    includeOnly: '^src/',
    collapse: '^src/core/pkg/',
    // tells an `import type` from one that runs
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
