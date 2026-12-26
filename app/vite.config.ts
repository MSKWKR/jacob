import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

/** Build only: the dev server needs inline scripts and a websocket that this policy would block. */
function csp(demo: boolean): Plugin {
  const policy = [
    "default-src 'self'",
    demo
      ? "connect-src 'none'"
      : "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'jacob-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  }
}

export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  plugins: [
    react(),
    csp(mode === 'demo'),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: mode === 'demo' ? 'JACOB 測試版' : 'JACOB',
        short_name: mode === 'demo' ? 'JACOB 測試版' : 'JACOB',
        description: 'Personal bookkeeping',
        display: 'standalone',
        orientation: 'portrait',
        id: './',
        start_url: './',
        scope: './',
        theme_color: '#FFC42E',
        background_color: '#FFFFFF',
        icons: [
          { src: 'icon-180.png', sizes: '180x180', type: 'image/png' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,webp,woff2,webmanifest}'],
        navigateFallbackDenylist: [/^\/(api\/|health$)/],
      },
    }),
  ],
  server: {
    // Only the regular development build forwards requests to the API server.
    proxy: mode === 'demo' ? undefined : { '/api': 'http://127.0.0.1:8000' },
    // Default categories live in ../config. Keep this list narrow: the repo root holds .env.
    fs: {
      allow: ['.', '../config'].map((dir) => fileURLToPath(new URL(dir, import.meta.url))),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto'],
    env: { TZ: 'Asia/Taipei' },
  },
}))
