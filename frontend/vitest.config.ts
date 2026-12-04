import { defineConfig } from 'vitest/config';

// Unit tests for the Hisab maths (src/lib/hisab). They run in Node; nothing needs a browser.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
