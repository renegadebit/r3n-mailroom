import { fileURLToPath } from 'node:url'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const fromRoot = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const shared = fromRoot('./src/shared')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: {
        input: {
          index: fromRoot('./src/main/index.ts'),
          // Runs in its own utility process
          mailEngine: fromRoot('./src/main/engine/host.ts')
        },
        // better-sqlite3 is a native module and must stay external
        external: ['better-sqlite3']
      }
    }
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: {
        // Sandboxed preload scripts must be CommonJS
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': shared,
        '@renderer': fromRoot('./src/renderer/src')
      }
    },
    plugins: [vue(), tailwindcss()]
  }
})
