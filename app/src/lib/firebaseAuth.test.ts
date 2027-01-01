import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from './db'
import {
  checkEmailVerified,
  clearCachedAuthConfig,
  consumeVerificationEmailNotice,
  getValidIdToken,
  hasVerificationEmailNotice,
  sendPasswordReset,
  signIn,
  signOut,
  signUp,
} from './firebaseAuth'
import { getSettings } from './settings'
import { syncNow } from './sync'
import { resetDb } from './testing'

beforeEach(async () => {
  await resetDb()
  clearCachedAuthConfig()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function mockFetch(handlers: Record<string, (body: unknown) => Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const key = Object.keys(handlers).find((prefix) => url.includes(prefix))
      if (!key) throw new Error(`Unexpected fetch: ${url}`)
      const body = init?.body ? JSON.parse(String(init.body)) : null
      return handlers[key](body)
    }),
  )
}

describe('firebaseAuth', () => {
  it.each([new Error('private-key'), new DOMException('private-key', 'SecurityError')])(
    'redacts unexpected Firebase transport errors',
    async (failure) => {
      mockFetch({
        '/api/v1/auth-config': () =>
          Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
        'accounts:signInWithPassword': () => { throw failure },
      })
      await expect(signIn('alice@example.com', 'secret')).rejects.toMatchObject({
        kind: 'unreachable',
        source: 'firebase',
        message: 'Could not reach Firebase Authentication. Check your internet connection and try again.',
      })
    },
  )

  it('signs up, sends verification email, and unlocks ledger after verification', async () => {
    let verified = false
    let verificationEmails = 0
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signUp': () =>
        Response.json({
          idToken: 'id-unverified',
          refreshToken: 'ref-1',
          expiresIn: '3600',
          email: 'alice@example.com',
        }),
      'accounts:sendOobCode': (body) => {
        if ((body as { requestType: string }).requestType === 'VERIFY_EMAIL') verificationEmails++
        return Response.json({ email: 'alice@example.com' })
      },
      'securetoken.googleapis.com/v1/token': () =>
        Response.json({
          id_token: verified ? 'id-verified' : 'id-unverified',
          refresh_token: 'ref-2',
          expires_in: '3600',
        }),
      'accounts:lookup': () =>
        Response.json({
          users: [{ email: 'alice@example.com', emailVerified: verified }],
        }),
      '/api/v1/session': () =>
        Response.json({ ledger: 'u-0123456789abcdef0123456789abcdef', email: 'alice@example.com' }),
    })

    await signUp('alice@example.com', 'secret123')
    expect(verificationEmails).toBe(1)
    let settings = await getSettings()
    expect(settings.email).toBe('alice@example.com')
    expect(settings.emailVerified).toBe(false)
    expect(settings.ledger).toBeNull()

    expect(await checkEmailVerified()).toBe(false)

    verified = true
    expect(await checkEmailVerified()).toBe(true)
    settings = await getSettings()
    expect(settings.emailVerified).toBe(true)
    expect(settings.ledger).toBe('u-0123456789abcdef0123456789abcdef')
    expect(await getValidIdToken()).toBe('id-verified')
  })

  it('signs in verified user, sends password reset, and clears local data on sign out', async () => {
    let resetEmails = 0
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signInWithPassword': () =>
        Response.json({
          idToken: 'id-ok',
          refreshToken: 'ref-ok',
          expiresIn: '3600',
          email: 'bob@example.com',
        }),
      'accounts:lookup': () =>
        Response.json({ users: [{ email: 'bob@example.com', emailVerified: true }] }),
      '/api/v1/session': () =>
        Response.json({ ledger: 'u-fedcba9876543210fedcba9876543210', email: 'bob@example.com' }),
      'accounts:sendOobCode': () => {
        resetEmails++
        return Response.json({ email: 'bob@example.com' })
      },
    })

    const result = await signIn('bob@example.com', 'password123')
    expect(result.emailVerified).toBe(true)
    await db.entries.put({
      id: '00000000-0000-4000-8000-000000000001',
      item: 'coffee',
      amount: 80,
      category: 'Food',
      confidence: null,
      status: 'ok',
      source: 'user',
      payment_method: 'cash',
      occurred_on: '2026-03-01',
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-03-01T00:00:00.000Z',
      deleted: 0,
      dedupe_key: null,
      dirty: 0,
    })

    await sendPasswordReset('bob@example.com')
    expect(resetEmails).toBe(1)

    await signOut()
    expect(await db.entries.count()).toBe(0)
    const after = await getSettings()
    expect(after.ledger).toBeNull()
    expect(after.email).toBeNull()
    expect(after.emailVerified).toBe(false)
  })

  it('prevents an in-flight sync from re-persisting rows after signOut', async () => {
    let releaseSync!: () => void
    const syncReached = new Promise<void>((resolve) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request) => {
          const url = String(input)
          if (url.includes('/api/v1/auth-config')) {
            return Response.json({
              apiKey: 'test-key',
              authDomain: 'test.firebaseapp.com',
              projectId: 'test',
            })
          }
          if (url.includes('accounts:signInWithPassword')) {
            return Response.json({
              idToken: 'id-user-a',
              refreshToken: 'ref-user-a',
              expiresIn: '3600',
              email: 'alice@example.com',
            })
          }
          if (url.includes('accounts:lookup')) {
            return Response.json({ users: [{ email: 'alice@example.com', emailVerified: true }] })
          }
          if (url.includes('/api/v1/session')) {
            return Response.json({
              ledger: 'u-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              email: 'alice@example.com',
            })
          }
          if (url.includes('/api/v1/sync')) {
            resolve()
            await new Promise<void>((done) => {
              releaseSync = done
            })
            return Response.json({
              cursor: 5,
              server_id: 'server-user-a',
              full_resync: false,
              has_more: false,
              changes: {
                entries: [
                  {
                    id: '00000000-0000-4000-8000-000000000009',
                    item: 'alice secret',
                    amount: 100,
                    category: 'Food',
                    confidence: null,
                    status: 'ok',
                    source: 'user',
                    payment_method: 'cash',
                    occurred_on: '2026-03-01',
                    created_at: '2026-03-01T00:00:00.000Z',
                    updated_at: '2026-03-01T00:00:00.000Z',
                    deleted: 0,
                    dedupe_key: null,
                  },
                ],
                item_mappings: [],
              },
              categories: ['Food'],
            })
          }
          throw new Error(`Unexpected fetch: ${url}`)
        }),
      )
    })

    await signIn('alice@example.com', 'password123')
    const inflight = syncNow()
    await syncReached
    await signOut()
    releaseSync()
    await inflight

    expect(await db.entries.count()).toBe(0)
    expect(await db.meta.get('server_id')).toBeUndefined()
    expect(await db.meta.get('cursor')).toBeUndefined()
    expect((await getSettings()).ledger).toBeNull()
  })

  async function stallFirstRefresh() {
    await db.meta.bulkPut([
      { key: 'token', value: 'id-expired' },
      { key: 'refresh_token', value: 'ref-old' },
      { key: 'token_expires_at', value: 0 },
    ])
    let started!: (signal: AbortSignal) => void
    const refreshStarted = new Promise<AbortSignal>((resolve) => { started = resolve })
    let release!: () => void
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes('/api/v1/auth-config')) {
          return Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' })
        }
        if (!String(input).includes('securetoken.googleapis.com/v1/token')) {
          throw new Error('Unexpected request')
        }
        if (++calls === 1) {
          await new Promise<void>((resolve, reject) => {
            release = resolve
            const signal = init!.signal!
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
            started(signal)
          })
        }
        return Response.json({ id_token: 'id-fresh', refresh_token: 'ref-rotated', expires_in: '3600' })
      }),
    )
    return { refreshStarted, release: () => release(), calls: () => calls }
  }

  it('shares one token refresh across concurrent callers even when refresh_token rotates', async () => {
    const refresh = await stallFirstRefresh()
    const first = getValidIdToken()
    const second = getValidIdToken()
    await refresh.refreshStarted
    refresh.release()

    expect(await Promise.all([first, second])).toEqual(['id-fresh', 'id-fresh'])
    expect(refresh.calls()).toBe(1)
    expect((await getSettings()).refreshToken).toBe('ref-rotated')
  })

  it('aborts the stalled refresh when its last caller leaves and reconnects immediately', async () => {
    const refresh = await stallFirstRefresh()
    const controller = new AbortController()
    const pending = getValidIdToken(false, controller.signal)
    const signal = await refresh.refreshStarted
    controller.abort()
    await expect(pending).rejects.toMatchObject({ kind: 'unreachable' })
    expect(signal.aborted).toBe(true)
    expect(await getValidIdToken()).toBe('id-fresh')
    expect(refresh.calls()).toBe(2)
  })

  it('keeps the refresh alive for another caller when one cancels', async () => {
    const refresh = await stallFirstRefresh()
    const remaining = getValidIdToken()
    const signal = await refresh.refreshStarted
    const controller = new AbortController()
    const listening = vi.spyOn(controller.signal, 'addEventListener')
    const leaving = getValidIdToken(false, controller.signal)
    await vi.waitFor(() => expect(listening).toHaveBeenCalled(), { interval: 0 })
    controller.abort()
    await expect(leaving).rejects.toMatchObject({ kind: 'unreachable', source: 'firebase' })
    expect(signal.aborted).toBe(false)
    refresh.release()
    expect(await remaining).toBe('id-fresh')
    expect(refresh.calls()).toBe(1)
  })

  it('distinguishes server unreachable from Firebase unreachable via ApiError.source', async () => {
    mockFetch({
      '/api/v1/auth-config': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(signIn('alice@example.com', 'secret')).rejects.toMatchObject({
      kind: 'unreachable',
      source: 'server',
    })

    clearCachedAuthConfig()
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signInWithPassword': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(signIn('alice@example.com', 'secret')).rejects.toMatchObject({
      kind: 'unreachable',
      source: 'firebase',
    })

    mockFetch({
      'accounts:signInWithPassword': () =>
        Response.json({
          idToken: 'id-ok',
          refreshToken: 'ref-ok',
          expiresIn: '3600',
          email: 'alice@example.com',
        }),
      'accounts:lookup': () =>
        Response.json({ users: [{ email: 'alice@example.com', emailVerified: true }] }),
      '/api/v1/session': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(signIn('alice@example.com', 'secret')).rejects.toMatchObject({
      kind: 'unreachable',
      source: 'server',
    })
  })

  it('stores unverified session and exposes a notice when signUp fails to send verification email', async () => {
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signUp': () =>
        Response.json({
          idToken: 'id-unverified',
          refreshToken: 'ref-1',
          expiresIn: '3600',
          email: 'carol@example.com',
        }),
      'accounts:sendOobCode': () => {
        throw new TypeError('Network error')
      },
    })

    await signUp('carol@example.com', 'secret123')
    const settings = await getSettings()
    expect(settings.email).toBe('carol@example.com')
    expect(settings.emailVerified).toBe(false)
    expect(settings.ledger).toBeNull()
    expect(settings.token).toBe('id-unverified')
    expect(settings.refreshToken).toBe('ref-1')
    expect(hasVerificationEmailNotice()).toBe(true)
    expect(consumeVerificationEmailNotice()).toBe(true)
    expect(consumeVerificationEmailNotice()).toBe(false)

    // Session reset clears an unconsumed notice.
    await signUp('carol@example.com', 'secret123')
    expect(hasVerificationEmailNotice()).toBe(true)
    await signOut()
    expect(hasVerificationEmailNotice()).toBe(false)
    expect(consumeVerificationEmailNotice()).toBe(false)
  })

  it('retries checkEmailVerified once when /api/v1/session returns 403 Email not verified', async () => {
    await db.meta.bulkPut([
      { key: 'token', value: 'id-old' },
      { key: 'refresh_token', value: 'ref-1' },
      { key: 'token_expires_at', value: Date.now() + 3_600_000 },
      { key: 'email', value: 'alice@example.com' },
      { key: 'email_verified', value: false },
    ])

    let refreshCalls = 0
    let sessionCalls = 0
    const seenAuthHeaders: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/v1/auth-config')) {
          return Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' })
        }
        if (url.includes('securetoken.googleapis.com/v1/token')) {
          refreshCalls++
          return Response.json({
            id_token: refreshCalls === 1 ? 'id-stale-claim' : 'id-verified-claim',
            refresh_token: `ref-${refreshCalls + 1}`,
            expires_in: '3600',
          })
        }
        if (url.includes('accounts:lookup')) {
          return Response.json({ users: [{ email: 'alice@example.com', emailVerified: true }] })
        }
        if (url.includes('/api/v1/session')) {
          sessionCalls++
          const auth = new Headers(init?.headers).get('Authorization') ?? ''
          seenAuthHeaders.push(auth)
          if (sessionCalls === 1) {
            return Response.json({ detail: 'Email not verified' }, { status: 403 })
          }
          return Response.json({
            ledger: 'u-0123456789abcdef0123456789abcdef',
            email: 'alice@example.com',
          })
        }
        throw new Error(`Unexpected fetch: ${url}`)
      }),
    )

    expect(await checkEmailVerified()).toBe(true)
    expect(refreshCalls).toBe(2)
    expect(sessionCalls).toBe(2)
    expect(seenAuthHeaders).toEqual(['Bearer id-stale-claim', 'Bearer id-verified-claim'])
    const settings = await getSettings()
    expect(settings.emailVerified).toBe(true)
    expect(settings.ledger).toBe('u-0123456789abcdef0123456789abcdef')
    expect(settings.token).toBe('id-verified-claim')
  })

  it('propagates unverified_email if the single retry of /api/v1/session still returns 403', async () => {
    await db.meta.bulkPut([
      { key: 'token', value: 'id-old' },
      { key: 'refresh_token', value: 'ref-1' },
      { key: 'token_expires_at', value: Date.now() + 3_600_000 },
      { key: 'email', value: 'alice@example.com' },
      { key: 'email_verified', value: false },
    ])

    let sessionCalls = 0
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'securetoken.googleapis.com/v1/token': () =>
        Response.json({ id_token: 'id-still-stale', refresh_token: 'ref-2', expires_in: '3600' }),
      'accounts:lookup': () =>
        Response.json({ users: [{ email: 'alice@example.com', emailVerified: true }] }),
      '/api/v1/session': () => {
        sessionCalls++
        return Response.json({ detail: 'Email not verified' }, { status: 403 })
      },
    })

    await expect(checkEmailVerified()).rejects.toMatchObject({ kind: 'unverified_email', source: 'server' })
    expect(sessionCalls).toBe(2)
    expect((await getSettings()).emailVerified).toBe(false)
  })

  it('aborts checkEmailVerified when its AbortSignal fires', async () => {
    await db.meta.bulkPut([
      { key: 'token', value: 'id-old' },
      { key: 'refresh_token', value: 'ref-1' },
      { key: 'token_expires_at', value: Date.now() + 3_600_000 },
      { key: 'email', value: 'alice@example.com' },
      { key: 'email_verified', value: false },
    ])

    let lookupStarted!: (signal: AbortSignal) => void
    const reachedLookup = new Promise<AbortSignal>((resolve) => {
      lookupStarted = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/v1/auth-config')) {
          return Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' })
        }
        if (url.includes('securetoken.googleapis.com/v1/token')) {
          return Response.json({ id_token: 'id-fresh', refresh_token: 'ref-2', expires_in: '3600' })
        }
        if (url.includes('accounts:lookup')) {
          await new Promise<void>((_, reject) => {
            const signal = init!.signal!
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
            lookupStarted(signal)
          })
        }
        throw new Error(`Unexpected fetch: ${url}`)
      }),
    )

    const controller = new AbortController()
    const pending = checkEmailVerified(controller.signal)
    const fetchSignal = await reachedLookup
    controller.abort()

    await expect(pending).rejects.toMatchObject({ kind: 'unreachable', source: 'firebase' })
    expect(fetchSignal.aborted).toBe(true)
    const settings = await getSettings()
    expect(settings.emailVerified).toBe(false)
    expect(settings.ledger).toBeNull()
  })

  it('prevents an in-flight signUp from persisting tokens or notice after signOut', async () => {
    let releaseSend!: () => void
    const reachedSend = new Promise<void>((resolve) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request) => {
          const url = String(input)
          if (url.includes('/api/v1/auth-config')) {
            return Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' })
          }
          if (url.includes('accounts:signUp')) {
            return Response.json({
              idToken: 'id-raced',
              refreshToken: 'ref-raced',
              expiresIn: '3600',
              email: 'race@example.com',
            })
          }
          if (url.includes('accounts:sendOobCode')) {
            resolve()
            await new Promise<void>((done) => {
              releaseSend = done
            })
            return Response.json({ error: { message: 'INTERNAL_ERROR' } }, { status: 500 })
          }
          throw new Error(`Unexpected fetch: ${url}`)
        }),
      )
    })

    const pending = signUp('race@example.com', 'secret123')
    await reachedSend
    await signOut()
    releaseSend()

    await expect(pending).rejects.toMatchObject({ kind: 'unauthorized' })
    const settings = await getSettings()
    expect(settings.token).toBe('')
    expect(settings.email).toBeNull()
    expect(hasVerificationEmailNotice()).toBe(false)
  })

  it('rejects storing an unverified session over an existing local ledger', async () => {
    await db.meta.put({ key: 'ledger', value: 'u-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signInWithPassword': () =>
        Response.json({
          idToken: 'id-other',
          refreshToken: 'ref-other',
          expiresIn: '3600',
          email: 'other@example.com',
        }),
      'accounts:lookup': () =>
        Response.json({ users: [{ email: 'other@example.com', emailVerified: false }] }),
    })

    await expect(signIn('other@example.com', 'secret123')).rejects.toMatchObject({ kind: 'wrong_ledger' })
    expect((await getSettings()).ledger).toBe('u-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
  })

  it('preserves a concurrently rotated refresh token during checkEmailVerified', async () => {
    await db.meta.bulkPut([
      { key: 'token', value: 'id-old' },
      { key: 'refresh_token', value: 'ref-1' },
      { key: 'token_expires_at', value: Date.now() + 3_600_000 },
      { key: 'email', value: 'alice@example.com' },
      { key: 'email_verified', value: false },
    ])

    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'securetoken.googleapis.com/v1/token': () =>
        Response.json({ id_token: 'id-verified', refresh_token: 'ref-2', expires_in: '3600' }),
      'accounts:lookup': () =>
        Response.json({ users: [{ email: 'alice@example.com', emailVerified: true }] }),
      '/api/v1/session': () => {
        // Simulate a concurrent rotation completing before storeSession writes.
        void db.meta.put({ key: 'refresh_token', value: 'ref-3' })
        return Response.json({
          ledger: 'u-0123456789abcdef0123456789abcdef',
          email: 'alice@example.com',
        })
      },
    })

    expect(await checkEmailVerified()).toBe(true)
    expect((await getSettings()).refreshToken).toBe('ref-3')
  })

  it('maps Firebase TOO_MANY_ATTEMPTS_TRY_LATER to kind busy', async () => {
    mockFetch({
      '/api/v1/auth-config': () =>
        Response.json({ apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test' }),
      'accounts:signInWithPassword': () =>
        Response.json({ error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER : slow down' } }, { status: 400 }),
    })

    await expect(signIn('alice@example.com', 'secret123')).rejects.toMatchObject({
      kind: 'busy',
      source: 'firebase',
    })
  })
})
