import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    proxy: {
      '/api': { target: process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/clash': { target: process.env.HONK_DEV_CLASH || process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/ipnet-api': { target: 'https://ipnet.coffee', changeOrigin: true, rewrite: (p) => p.replace(/^\/ipnet-api/, '/api') },
    },
  },
  preview: {
    proxy: {
      '/api': { target: process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/clash': { target: process.env.HONK_DEV_CLASH || process.env.HONK_DEV_API || 'http://127.0.0.1:19099', changeOrigin: false },
      '/ipnet-api': { target: 'https://ipnet.coffee', changeOrigin: true, rewrite: (p) => p.replace(/^\/ipnet-api/, '/api') },
    },
  },
  build: { target: 'es2020', outDir: 'dist', emptyOutDir: true },
})
