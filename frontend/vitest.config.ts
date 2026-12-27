import { defineConfig } from 'vitest/config';

// Unit tests for src/lib. They run in Node; nothing needs a browser.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
