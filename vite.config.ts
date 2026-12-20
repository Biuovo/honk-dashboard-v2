import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    proxy: {
      '/api': { target: process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/clash': { target: process.env.HONK_DEV_CLASH || process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
    },
  },
  preview: {
    proxy: {
      '/api': { target: process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/clash': { target: process.env.HONK_DEV_CLASH || process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
    },
  },
  build: { target: 'es2020', outDir: 'dist', emptyOutDir: true },
})
