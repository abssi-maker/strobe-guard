import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'index',
    },
    rollupOptions: {
      // Bundle dependencies, including the gifuct-js fallback decoder, into
      // the single library module. The published package has no runtime
      // dependencies, so an externalised import would break offline use.
      external: [],
    },
    commonjsOptions: {
      // gifuct-js ships as CommonJS; convert it (and its parser) so the
      // browser ES module is fully self-contained.
      include: [/node_modules/],
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The property suites are CPU-bound and each has a 30 s budget. Running
    // files in parallel on a shared machine starves them into false timeouts.
    fileParallelism: false,
  },
});
