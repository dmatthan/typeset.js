/** The service's unit tests (service/unit), in Node, on a database made by its migrations. */
import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['unit/**/*.test.ts'] } });
