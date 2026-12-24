import { test as base } from '@playwright/test'
import { APP_ORIGIN } from './env'
import { ApiServer } from './server'

export const test = base.extend<{ allowedOrigin: string; server: ApiServer }>({
  allowedOrigin: [APP_ORIGIN, { option: true }],
  server: async ({ allowedOrigin }, provide) => {
    const server = await ApiServer.create(allowedOrigin)
    try {
      await server.start()
      await provide(server)
    } finally {
      await server.destroy()
    }
  },
})

export { expect } from '@playwright/test'
