import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Bundle the local packages from source so Web can clean and rebuild its
 * package outputs without changing the executable Worker imports.
 */
export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: {
      '@qiln/core/server': resolve(import.meta.dirname, '../packages/core/src/server.ts'),
      '@qiln/worker/server': resolve(import.meta.dirname, '../packages/worker/src/server.ts'),
    },
  },
  ssr: {
    noExternal: ['@qiln/core', '@qiln/worker'],
  },
  build: {
    ssr: resolve(import.meta.dirname, 'index.ts'),
    target: 'node22',
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    rolldownOptions: {
      checks: {
        pluginTimings: false,
      },
      external: [/^node:/, /^drizzle-orm(?:\/|$)/, '@nats-io/transport-node', 'postgres', 'undici', 'ws', 'yaml', 'zod'],
      output: {
        entryFileNames: 'index.js',
        exports: 'named',
      },
    },
  },
})
