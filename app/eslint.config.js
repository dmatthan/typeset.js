// ESLint, for the defects the type checker lets through (scripts/lint.sh, by way of
// `npm run lint`): a promise left unhandled, a promise where a plain value is wanted, an
// import of types that loads its module, a function too tangled to follow. Only those:
// Prettier owns the formatting, and the rules of taste are left out.
//
// It reads the app's TypeScript and its components' scripts, and the JavaScript that
// ships as written (scripts/shipped.mjs: the package's elements, the service worker, the
// site's script), each with the types of its own tsconfig. Its paths are the repository's,
// as the shipped files are outside app/: it is run from the root with `--config` (as `npm
// run lint` does), which makes the root its base.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import { SHIPPED } from '../scripts/shipped.mjs';

const root = new URL('..', import.meta.url).pathname;

const rules = {
  // a promise nobody awaits loses its error, and its order with what follows: one that is
  // meant to run on its own says so (`void`)
  '@typescript-eslint/no-floating-promises': 'error',
  // a promise where a condition or a void callback is wanted is always "true", or unawaited
  '@typescript-eslint/no-misused-promises': 'error',
  // `import { type X }` stays as `import {} from` under verbatimModuleSyntax and loads its
  // module at run time: `import type` is erased, as the layers (.dependency-cruiser.mjs) count it
  '@typescript-eslint/no-import-type-side-effects': 'error',
  // a function past 30 branches is doing more than one job: a table, or a function per kind
  complexity: ['error', 30],
};

export default defineConfig([
  // the engine's generated bindings, and declarations (no code to run)
  { ignores: ['app/src/core/pkg/**', '**/*.d.ts'] },
  { files: ['app/src/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  // components, and the modules with runes (*.svelte.ts): Svelte's parser, TypeScript's for
  // their scripts
  svelte.configs.base,
  {
    files: ['app/src/**/*.ts', 'app/src/**/*.svelte'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        project: 'app/tsconfig.json',
        tsconfigRootDir: root,
        extraFileExtensions: ['.svelte'],
      },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules,
  },
  {
    files: SHIPPED,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { project: 'app/tsconfig.published.json', tsconfigRootDir: root },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules,
  },
]);
