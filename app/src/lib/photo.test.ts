import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { identifyPhoto } from './photo'
import { resetDb, setTestDevice } from './testing'

beforeEach(async () => {
  await resetDb()
  await setTestDevice()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('identifyPhoto', () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })

  it('returns unavailable when signed out without calling fetch', async () => {
    await setTestDevice('')
    const mockFetch = vi.fn()
    vi.stubGlobal('fetch', mockFetch)
    expect(await identifyPhoto(jpeg)).toEqual({ status: 'unavailable' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('sends JPEG bytes with auth headers and returns the identified name', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/^\/api\/v1\/photo-identify\?locale=(zh-TW|en)$/)
      expect(init?.method).toBe('POST')
      const headers = new Headers(init?.headers)
      expect(headers.get('Content-Type')).toBe('image/jpeg')
      expect(headers.get('Authorization')).toMatch(/^Bearer /)
      expect(headers.get('X-Jacob-Ledger')).toBeTruthy()
      expect(init?.body).toBe(jpeg)
      return new Response(JSON.stringify({ status: 'named', name: '林鳳營鮮奶' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', mockFetch)

    expect(await identifyPhoto(jpeg)).toEqual({ status: 'named', name: '林鳳營鮮奶' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('maps unsure, server failure, and network offline states', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'unsure', name: '' }), { status: 200 })),
    )
    expect(await identifyPhoto(jpeg)).toEqual({ status: 'unsure' })

    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    expect(await identifyPhoto(jpeg)).toEqual({ status: 'unavailable' })

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    expect(await identifyPhoto(jpeg)).toEqual({ status: 'offline' })
  })
})
