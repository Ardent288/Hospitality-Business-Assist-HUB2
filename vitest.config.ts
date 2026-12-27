import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@hba/integration-contract': path.resolve(
        __dirname,
        'packages/hba-integration-contract/src/index.ts'
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
