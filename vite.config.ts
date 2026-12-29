import { defineConfig } from 'vite'
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'

export default defineConfig({
  base: './',
  build: { target: 'chrome130', chunkSizeWarningLimit: 1200 },
  plugins: [
    {
      name: 'local-pdf-resources',
      writeBundle() {
        for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
          const src = 'node_modules/pdfjs-dist/' + dir
          mkdirSync('dist/pdf-assets/' + dir, { recursive: true })
          for (const file of readdirSync(src))
            copyFileSync(src + '/' + file, 'dist/pdf-assets/' + dir + '/' + file)
        }
      },
    },
  ],
})
