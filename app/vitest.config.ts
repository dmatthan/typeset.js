/** The unit tests of the modules that need no page (app/unit), in Node. */
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({ plugins: [svelte()], test: { include: ['unit/**/*.test.ts'] } });
