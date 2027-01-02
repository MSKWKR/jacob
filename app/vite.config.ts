import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

function appName(demo: boolean) {
  return demo ? 'JACOB 測試版' : 'JACOB'
}

/** Build only: the dev server needs inline scripts and a websocket that this policy would block. */
function buildMetadata(demo: boolean): Plugin {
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
    name: 'jacob-build-metadata',
    apply: 'build',
    transformIndexHtml(html) {
      const charset = '<meta charset="UTF-8" />'
      if (!html.includes(charset)) throw new Error('Missing CSP insertion point')
      const csp = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`
      const name = appName(demo)
      return html
        .replace(charset, `${charset}\n    ${csp}`)
        .replace('name="apple-mobile-web-app-title" content="JACOB"', `name="apple-mobile-web-app-title" content="${name}"`)
        .replace('<title>JACOB</title>', `<title>${name}</title>`)
    },
    generateBundle() {
      if (demo) this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' })
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  plugins: [
    react(),
    buildMetadata(mode === 'demo'),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: appName(mode === 'demo'),
        short_name: appName(mode === 'demo'),
        description: mode === 'demo' ? '個人記帳測試版' : 'Personal bookkeeping',
        lang: mode === 'demo' ? 'zh-TW' : 'en',
        display: 'standalone',
        orientation: 'portrait',
        id: './',
        start_url: './',
        scope: './',
        // Omit static theme_color so installed Android PWAs follow system dark/light mode for
        // the bottom navigation bar instead of locking it to white; <meta name="theme-color">
        // styles the status bar dynamically. Explicit undefined overrides vite-plugin-pwa's default.
        theme_color: undefined,
        background_color: '#F8F8F4',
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
        // The plugin already adds the manifest and its icons.
        globPatterns: ['**/*.{js,css,html,woff2,webp}'],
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
