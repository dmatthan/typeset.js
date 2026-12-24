// ESLint, for defects that the type checker does not report. It covers the reader, its tests, and
// the JavaScript outside app/ (scripts/shipped.mjs), each with its own tsconfig. Paths are relative
// to the repository's root, where `npm run lint` starts it.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import { SHIPPED } from '../scripts/shipped.mjs';

const root = new URL('..', import.meta.url).pathname;

const rules = {
  // The errors of a promise that is not awaited are lost, and in a test so is a failed `expect`.
  // `void` marks one that is meant to run on its own.
  '@typescript-eslint/no-floating-promises': 'error',
  // A promise used as a condition is always true.
  '@typescript-eslint/no-misused-promises': 'error',
  // Under verbatimModuleSyntax `import { type X }` still loads its module; `import type` does not.
  '@typescript-eslint/no-import-type-side-effects': 'error',
  complexity: ['error', 30],
};

export default defineConfig([
  // the engine's generated bindings, and declarations
  { ignores: ['app/src/core/pkg/**', '**/*.d.ts'] },
  { files: ['app/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  // components and *.svelte.ts modules: Svelte's parser, with TypeScript's for the scripts
  svelte.configs.base,
  {
    files: ['app/{src,tests,unit}/**/*.ts', 'app/src/**/*.svelte'],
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
