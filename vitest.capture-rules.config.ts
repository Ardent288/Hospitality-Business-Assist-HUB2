import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['emulator-tests/capture-*.test.ts'],
    testTimeout: 15000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
