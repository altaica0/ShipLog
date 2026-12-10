import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    // Keep the pixel font as a file: the page's content security policy doesn't allow inlined fonts.
    build: { assetsInlineLimit: 0 },
  },
})
