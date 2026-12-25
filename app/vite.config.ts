import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

const base = (process.env.BASE_PATH || '/').replace(/\/?$/, '/')

/** Build only: the dev server needs inline scripts and a websocket that this policy would block. */
function csp(): Plugin {
  const local = process.env.E2E === '1' ? ' http://127.0.0.1:*' : ''
  const policy = [
    "default-src 'self'",
    `connect-src 'self' https:${local}`,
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

export default defineConfig({
  base,
  plugins: [
    react(),
    csp(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'JACOB',
        short_name: 'JACOB',
        description: 'Personal bookkeeping',
        display: 'standalone',
        orientation: 'portrait',
        id: base,
        start_url: base,
        scope: base,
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
      workbox: { globPatterns: ['**/*.{js,css,html,png,woff2,webmanifest}'] },
    }),
  ],
  server: {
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
})
