import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Keep CPU-bound property tests inside their 30 s budgets.
    fileParallelism: false,
  },
});
