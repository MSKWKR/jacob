import { test as base } from '@playwright/test'
import { ApiServer } from './server'

export const test = base.extend<{ server: ApiServer }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  server: async ({}, provide) => {
    const server = await ApiServer.create()
    try {
      await server.start()
      await provide(server)
    } finally {
      await server.destroy()
    }
  },
  // The server also serves the app, as it does at home.
  baseURL: async ({ server }, provide) => {
    await provide(server.url)
  },
})

export { expect } from '@playwright/test'
