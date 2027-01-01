import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { BrowserContext } from '@playwright/test'

interface FakeUser {
  uid: string
  email: string
  password: string
  emailVerified: boolean
  refreshToken: string
  lagVerifiedTokenCount: number
}

interface QueuedFault {
  match: string
  status: number
  message: string
}

interface QueuedHold {
  match: string
  onArrive: () => void
  gate: Promise<void>
  release: () => void
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

export function ledgerIdForUid(uid: string): string {
  const digest = createHash('sha256').update(uid, 'utf8').digest('hex').slice(0, 32)
  return `u-${digest}`
}

/** Local RS256 Firebase Auth emulator for E2E tests (zero external network calls). */
export class FakeFirebase {
  readonly projectId = 'jacob-e2e-project'
  readonly apiKey = 'fake-e2e-api-key'
  readonly kid = 'e2e-kid-1'
  readonly sentEmails: { type: string; email: string }[] = []

  private readonly privateKey
  private readonly publicJwk: Record<string, unknown>
  private readonly usersByEmail = new Map<string, FakeUser>()
  private readonly usersByUid = new Map<string, FakeUser>()
  private readonly usersByRefresh = new Map<string, FakeUser>()
  private readonly faults: QueuedFault[] = []
  private readonly holds: QueuedHold[] = []
  private readonly activeHoldReleases = new Set<() => void>()
  private readonly server: http.Server
  private port = 0

  private constructor() {
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
    this.privateKey = pair.privateKey
    this.publicJwk = {
      ...(pair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: this.kid,
      use: 'sig',
      alg: 'RS256',
    }
    this.server = http.createServer((req, res) => void this.handle(req, res))
  }

  static async start(): Promise<FakeFirebase> {
    const instance = new FakeFirebase()
    await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', resolve))
    instance.port = (instance.server.address() as { port: number }).port
    return instance
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get jwksUrl(): string {
    return `${this.url}/jwks.json`
  }

  createUser(email: string, password: string, { emailVerified = true } = {}): FakeUser {
    const normalized = email.trim().toLowerCase()
    const uid = `uid-${randomUUID()}`
    const refreshToken = `refresh-${randomUUID()}`
    const user: FakeUser = {
      uid,
      email: normalized,
      password,
      emailVerified,
      refreshToken,
      lagVerifiedTokenCount: 0,
    }
    this.usersByEmail.set(normalized, user)
    this.usersByUid.set(uid, user)
    this.usersByRefresh.set(refreshToken, user)
    return user
  }

  verifyEmail(email: string): void {
    const user = this.usersByEmail.get(email.trim().toLowerCase())
    if (!user) throw new Error(`Unknown fake user: ${email}`)
    user.emailVerified = true
  }

  /** Invalidates the user's current refresh token so /v1/token rejects it with INVALID_REFRESH_TOKEN. */
  revokeRefreshToken(email: string): void {
    const user = this.usersByEmail.get(email.trim().toLowerCase())
    if (!user) throw new Error(`Unknown fake user: ${email}`)
    this.usersByRefresh.delete(user.refreshToken)
    user.refreshToken = `refresh-${randomUUID()}`
    this.usersByRefresh.set(user.refreshToken, user)
  }

  /** Keeps email_verified=false in the next `count` minted JWTs even after verifyEmail() is called. */
  lagNextVerifiedToken(email: string, count = 1): void {
    const user = this.usersByEmail.get(email.trim().toLowerCase())
    if (!user) throw new Error(`Unknown fake user: ${email}`)
    user.lagVerifiedTokenCount = count
  }

  /** Fails the next request whose pathname ends with `pathSuffix`. */
  failNext(pathSuffix: string, status: number, errorMessage: string): void {
    this.faults.push({ match: pathSuffix, status, message: errorMessage })
  }

  /** Pauses the next request whose pathname ends with `pathSuffix` until `release()` is called. */
  holdNext(pathSuffix: string): { arrived: Promise<void>; release: () => void } {
    let onArrive!: () => void
    let release!: () => void
    const arrived = new Promise<void>((resolve) => {
      onArrive = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = () => {
        this.activeHoldReleases.delete(release)
        resolve()
      }
    })
    this.activeHoldReleases.add(release)
    this.holds.push({ match: pathSuffix, onArrive, gate, release })
    return { arrived, release }
  }

  mintIdToken(user: FakeUser): string {
    const now = Math.floor(Date.now() / 1000)
    let emailVerified = user.emailVerified
    if (emailVerified && user.lagVerifiedTokenCount > 0) {
      user.lagVerifiedTokenCount--
      emailVerified = false
    }
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: this.kid }))
    const payload = b64url(
      JSON.stringify({
        iss: `https://securetoken.google.com/${this.projectId}`,
        aud: this.projectId,
        sub: user.uid,
        user_id: user.uid,
        email: user.email,
        email_verified: emailVerified,
        auth_time: now - 10,
        iat: now - 10,
        exp: now + 3600,
      }),
    )
    const signer = createSign('RSA-SHA256')
    signer.update(`${header}.${payload}`)
    const signature = signer.sign(this.privateKey).toString('base64url')
    return `${header}.${payload}.${signature}`
  }

  private userFromIdToken(token: string): FakeUser | null {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        sub?: string
      }
      return typeof payload.sub === 'string' ? (this.usersByUid.get(payload.sub) ?? null) : null
    } catch {
      return null
    }
  }

  async attach(context: BrowserContext): Promise<void> {
    const forward = async (route: Parameters<Parameters<BrowserContext['route']>[1]>[0]) => {
      const request = route.request()
      const parsed = new URL(request.url())
      const target = `${this.url}${parsed.pathname}${parsed.search}`
      let response: Response
      try {
        response = await fetch(target, {
          method: request.method(),
          headers: { 'Content-Type': 'application/json' },
          body: request.postData() ?? undefined,
        })
      } catch {
        await route.abort('internetdisconnected').catch(() => {})
        return
      }
      const body = await response.text()
      await route
        .fulfill({
          status: response.status,
          contentType: 'application/json',
          body,
        })
        .catch(() => {})
    }
    await context.route('https://identitytoolkit.googleapis.com/**', forward)
    await context.route('https://securetoken.googleapis.com/**', forward)
  }

  async stop(): Promise<void> {
    for (const release of [...this.activeHoldReleases]) release()
    this.holds.length = 0
    this.faults.length = 0
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  private async readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const text = Buffer.concat(chunks).toString('utf8')
    return text ? (JSON.parse(text) as Record<string, unknown>) : {}
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'max-age=3600',
    })
    res.end(JSON.stringify(body))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.url)
    if (req.method === 'GET' && url.pathname === '/jwks.json') {
      this.send(res, 200, { keys: [this.publicJwk] })
      return
    }
    if (url.searchParams.get('key') !== this.apiKey) {
      this.send(res, 400, { error: { message: 'API_KEY_INVALID' } })
      return
    }
    const body = await this.readJson(req)

    const holdIndex = this.holds.findIndex((h) => url.pathname.endsWith(h.match))
    if (holdIndex >= 0) {
      const [hold] = this.holds.splice(holdIndex, 1)
      hold.onArrive()
      await hold.gate
      if (res.destroyed || res.writableEnded) return
    }

    const faultIndex = this.faults.findIndex((f) => url.pathname.endsWith(f.match))
    if (faultIndex >= 0) {
      const [fault] = this.faults.splice(faultIndex, 1)
      this.send(res, fault.status, { error: { message: fault.message } })
      return
    }

    if (url.pathname === '/v1/accounts:signUp') {
      const email = String(body.email ?? '').trim().toLowerCase()
      const password = String(body.password ?? '')
      if (!email.includes('@')) {
        this.send(res, 400, { error: { message: 'INVALID_EMAIL' } })
        return
      }
      if (password.length < 6) {
        this.send(res, 400, { error: { message: 'WEAK_PASSWORD' } })
        return
      }
      if (this.usersByEmail.has(email)) {
        this.send(res, 400, { error: { message: 'EMAIL_EXISTS' } })
        return
      }
      const user = this.createUser(email, password, { emailVerified: false })
      this.send(res, 200, {
        idToken: this.mintIdToken(user),
        refreshToken: user.refreshToken,
        expiresIn: '3600',
        localId: user.uid,
        email: user.email,
      })
      return
    }

    if (url.pathname === '/v1/accounts:signInWithPassword') {
      const email = String(body.email ?? '').trim().toLowerCase()
      const password = String(body.password ?? '')
      const user = this.usersByEmail.get(email)
      if (!user || user.password !== password) {
        this.send(res, 400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } })
        return
      }
      this.send(res, 200, {
        idToken: this.mintIdToken(user),
        refreshToken: user.refreshToken,
        expiresIn: '3600',
        localId: user.uid,
        email: user.email,
      })
      return
    }

    if (url.pathname === '/v1/accounts:lookup') {
      const user = this.userFromIdToken(String(body.idToken ?? ''))
      if (!user) {
        this.send(res, 400, { error: { message: 'INVALID_ID_TOKEN' } })
        return
      }
      this.send(res, 200, {
        users: [{ localId: user.uid, email: user.email, emailVerified: user.emailVerified }],
      })
      return
    }

    if (url.pathname === '/v1/accounts:sendOobCode') {
      const requestType = String(body.requestType ?? '')
      if (requestType === 'VERIFY_EMAIL') {
        const user = this.userFromIdToken(String(body.idToken ?? ''))
        if (!user) {
          this.send(res, 400, { error: { message: 'INVALID_ID_TOKEN' } })
          return
        }
        this.sentEmails.push({ type: requestType, email: user.email })
        this.send(res, 200, { email: user.email })
        return
      }
      if (requestType === 'PASSWORD_RESET') {
        const email = String(body.email ?? '').trim().toLowerCase()
        this.sentEmails.push({ type: requestType, email })
        this.send(res, 200, { email })
        return
      }
      this.send(res, 400, { error: { message: 'INVALID_REQ_TYPE' } })
      return
    }

    if (url.pathname === '/v1/token') {
      const user = this.usersByRefresh.get(String(body.refresh_token ?? ''))
      if (!user) {
        this.send(res, 400, { error: { message: 'INVALID_REFRESH_TOKEN' } })
        return
      }
      this.send(res, 200, {
        id_token: this.mintIdToken(user),
        refresh_token: user.refreshToken,
        expires_in: '3600',
        user_id: user.uid,
      })
      return
    }

    this.send(res, 404, { error: { message: 'NOT_FOUND' } })
  }
}
