import { ApiError, getJson, postJson } from './api'
import { db, getMeta, setMeta } from './db'
import { t } from './locale'
import { bumpSessionEpoch, getSessionEpoch, onSessionReset } from './sessionEpoch'
import type { Settings } from './settings'
import { UserError } from './userError'
import { isRecord } from './validate'

const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1'
const SECURETOKEN_BASE = 'https://securetoken.googleapis.com/v1'
const AUTH_TIMEOUT = 15_000
const REFRESH_MARGIN_MS = 60_000
const LEDGER_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/

export interface FirebaseWebConfig {
  apiKey: string
  authDomain: string
  projectId: string
}

interface TokenRefresh {
  epoch: number
  promise: Promise<string>
  controller: AbortController
  waiters: number
}

let cachedConfig: FirebaseWebConfig | null = null
let inflightRefresh: TokenRefresh | null = null
let pendingVerificationEmailNotice = false

function firebaseUnreachableError(): ApiError {
  return new ApiError(
    'unreachable',
    t(
      'Could not reach Firebase Authentication. Check your internet connection and try again.',
      '無法連上 Firebase 驗證服務。請檢查網路連線後再試一次。',
    ),
    'firebase',
  )
}

export function clearCachedAuthConfig(): void {
  cachedConfig = null
}

export function hasVerificationEmailNotice(): boolean {
  return pendingVerificationEmailNotice
}

export function consumeVerificationEmailNotice(): boolean {
  const hasNotice = pendingVerificationEmailNotice
  pendingVerificationEmailNotice = false
  return hasNotice
}

onSessionReset(() => {
  inflightRefresh?.controller.abort()
  inflightRefresh = null
  pendingVerificationEmailNotice = false
})

function joinRefresh(refresh: TokenRefresh, signal?: AbortSignal): Promise<string> {
  refresh.waiters++
  if (!signal) return refresh.promise
  return new Promise<string>((resolve, reject) => {
    const onAbort = () => {
      // Evict before aborting so an immediate reconnect never joins a dead request.
      refresh.waiters--
      if (refresh.waiters === 0 && inflightRefresh === refresh) {
        inflightRefresh = null
        refresh.controller.abort()
      }
      reject(firebaseUnreachableError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    refresh.promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export async function fetchAuthConfig(signal?: AbortSignal): Promise<FirebaseWebConfig> {
  if (cachedConfig) return cachedConfig
  const body = await getJson('/api/v1/auth-config', 10_000, signal)
  if (
    isRecord(body) &&
    typeof body.apiKey === 'string' &&
    body.apiKey &&
    typeof body.authDomain === 'string' &&
    body.authDomain &&
    typeof body.projectId === 'string' &&
    body.projectId
  ) {
    cachedConfig = {
      apiKey: body.apiKey,
      authDomain: body.authDomain,
      projectId: body.projectId,
    }
    return cachedConfig
  }
  throw new ApiError('server', t('The server sent an unexpected auth configuration.', '伺服器回傳的驗證設定有誤。'))
}

function mapFirebaseError(code: string): string {
  const base = code.split(':')[0].trim()
  switch (base) {
    case 'EMAIL_EXISTS':
      return t('An account with this email already exists.', '此電子郵件已註冊過帳號。')
    case 'INVALID_EMAIL':
      return t('Enter a valid email address.', '請輸入有效的電子郵件地址。')
    case 'WEAK_PASSWORD':
      return t('Password must be at least 6 characters.', '密碼至少需要 6 個字元。')
    case 'INVALID_LOGIN_CREDENTIALS':
    case 'EMAIL_NOT_FOUND':
    case 'INVALID_PASSWORD':
      return t('Incorrect email or password.', '電子郵件或密碼錯誤。')
    case 'USER_DISABLED':
      return t('This account has been disabled.', '此帳號已被停用。')
    case 'TOO_MANY_ATTEMPTS_TRY_LATER':
      return t('Too many attempts. Please wait and try again.', '嘗試次數過多，請稍後再試。')
    case 'OPERATION_NOT_ALLOWED':
      return t('Email/password sign-in is not enabled in Firebase.', 'Firebase 尚未啟用電子郵件／密碼登入。')
    default:
      return t('Authentication failed. Please try again.', '驗證失敗，請再試一次。')
  }
}

async function callFirebaseJson(
  url: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: 'no-store',
    })
    const data = (await response.json().catch(() => null)) as unknown
    if (!response.ok) {
      const code =
        isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string'
          ? data.error.message
          : ''
      if (
        code === 'TOKEN_EXPIRED' ||
        code === 'INVALID_REFRESH_TOKEN' ||
        code === 'USER_NOT_FOUND' ||
        code === 'USER_DISABLED'
      ) {
        throw new ApiError(
          'unauthorized',
          t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'),
          'firebase',
        )
      }
      if (code.split(':')[0].trim() === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
        throw new ApiError('busy', mapFirebaseError(code), 'firebase')
      }
      throw new ApiError('server', mapFirebaseError(code), 'firebase')
    }
    if (!isRecord(data)) {
      throw new ApiError('server', t('Firebase sent an unreadable answer.', '無法讀取 Firebase 回應。'), 'firebase')
    }
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw firebaseUnreachableError()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function lookupAccount(
  apiKey: string,
  idToken: string,
  signal?: AbortSignal,
): Promise<{ email: string; emailVerified: boolean }> {
  const data = await callFirebaseJson(
    `${IDENTITY_BASE}/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    { idToken },
    signal,
  )
  const users = Array.isArray(data.users) ? data.users : []
  const first = users[0]
  if (!isRecord(first) || typeof first.email !== 'string') {
    throw new ApiError('server', t('Could not load account status.', '無法取得帳號狀態。'), 'firebase')
  }
  return { email: first.email, emailVerified: first.emailVerified === true }
}

async function sendVerificationCode(apiKey: string, idToken: string, signal?: AbortSignal): Promise<void> {
  await callFirebaseJson(
    `${IDENTITY_BASE}/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`,
    { requestType: 'VERIFY_EMAIL', idToken },
    signal,
  )
}

async function storeSession(
  session: {
    idToken: string
    refreshToken?: string
    tokenExpiresAt?: number
    email: string
    emailVerified: boolean
    ledger: string | null
    verificationEmailFailed?: boolean
  },
  expectedEpoch?: number,
): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    if (expectedEpoch !== undefined && expectedEpoch !== getSessionEpoch()) {
      throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
    }
    const current = await getMeta<string>('ledger')
    if (current && (!session.ledger || current !== session.ledger)) {
      throw new ApiError('wrong_ledger', t('This account belongs to another ledger.', '此帳號屬於其他帳本。'))
    }
    const refreshToken = session.refreshToken ?? (await getMeta<string>('refresh_token')) ?? ''
    const tokenExpiresAt =
      session.tokenExpiresAt ?? (await getMeta<number>('token_expires_at')) ?? Date.now() + 3_600_000
    if (session.verificationEmailFailed !== undefined) {
      pendingVerificationEmailNotice = session.verificationEmailFailed
    }
    await setMeta('token', session.idToken)
    await setMeta('refresh_token', refreshToken)
    await setMeta('token_expires_at', tokenExpiresAt)
    await setMeta('email', session.email)
    await setMeta('email_verified', session.emailVerified)
    if (session.ledger) {
      await setMeta('ledger', session.ledger)
    } else {
      await db.meta.delete('ledger')
    }
  })
}

async function verifyServerSession(
  idToken: string,
  signal?: AbortSignal,
): Promise<{ ledger: string; email: string }> {
  const session = await postJson({ token: idToken }, '/api/v1/session', {}, 10_000, signal)
  const ledger = isRecord(session) ? session.ledger : null
  const email = isRecord(session) ? session.email : null
  if (typeof ledger !== 'string' || !LEDGER_ID.test(ledger)) {
    throw new ApiError('server', t('The server sent an unexpected answer.', '伺服器回應格式有誤。'))
  }
  return { ledger, email: typeof email === 'string' ? email : '' }
}

function expiresAtFromSeconds(expiresIn: unknown): number {
  const seconds = typeof expiresIn === 'string' ? Number(expiresIn) : typeof expiresIn === 'number' ? expiresIn : 3600
  return Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000
}

export async function signUp(email: string, password: string): Promise<void> {
  const cleanEmail = email.trim()
  if (!cleanEmail) throw new UserError(t('Enter your email address.', '請輸入電子郵件地址。'))
  if (password.length < 6) throw new UserError(t('Password must be at least 6 characters.', '密碼至少需要 6 個字元。'))

  const epoch = getSessionEpoch()
  const config = await fetchAuthConfig()
  const data = await callFirebaseJson(
    `${IDENTITY_BASE}/accounts:signUp?key=${encodeURIComponent(config.apiKey)}`,
    { email: cleanEmail, password, returnSecureToken: true },
  )
  const idToken = String(data.idToken ?? '')
  const refreshToken = String(data.refreshToken ?? '')
  if (!idToken || !refreshToken) {
    throw new ApiError('server', t('Firebase did not return a session.', 'Firebase 未回傳登入憑證。'), 'firebase')
  }
  let verificationEmailFailed = false
  try {
    await sendVerificationCode(config.apiKey, idToken)
  } catch {
    verificationEmailFailed = true
  }
  await storeSession(
    {
      idToken,
      refreshToken,
      tokenExpiresAt: expiresAtFromSeconds(data.expiresIn),
      email: typeof data.email === 'string' ? data.email : cleanEmail,
      emailVerified: false,
      ledger: null,
      verificationEmailFailed,
    },
    epoch,
  )
}

export async function signIn(email: string, password: string): Promise<{ emailVerified: boolean }> {
  const cleanEmail = email.trim()
  if (!cleanEmail) throw new UserError(t('Enter your email address.', '請輸入電子郵件地址。'))
  if (!password) throw new UserError(t('Enter your password.', '請輸入密碼。'))

  const epoch = getSessionEpoch()
  const config = await fetchAuthConfig()
  const data = await callFirebaseJson(
    `${IDENTITY_BASE}/accounts:signInWithPassword?key=${encodeURIComponent(config.apiKey)}`,
    { email: cleanEmail, password, returnSecureToken: true },
  )
  const idToken = String(data.idToken ?? '')
  const refreshToken = String(data.refreshToken ?? '')
  const tokenExpiresAt = expiresAtFromSeconds(data.expiresIn)
  if (!idToken || !refreshToken) {
    throw new ApiError('server', t('Firebase did not return a session.', 'Firebase 未回傳登入憑證。'), 'firebase')
  }

  const account = await lookupAccount(config.apiKey, idToken)
  if (!account.emailVerified) {
    await storeSession(
      {
        idToken,
        refreshToken,
        tokenExpiresAt,
        email: account.email,
        emailVerified: false,
        ledger: null,
        verificationEmailFailed: false,
      },
      epoch,
    )
    return { emailVerified: false }
  }

  const verified = await verifyServerSession(idToken)
  await storeSession(
    {
      idToken,
      refreshToken,
      tokenExpiresAt,
      email: verified.email || account.email,
      emailVerified: true,
      ledger: verified.ledger,
      verificationEmailFailed: false,
    },
    epoch,
  )
  return { emailVerified: true }
}

export async function getValidIdToken(forceRefresh = false, signal?: AbortSignal): Promise<string> {
  if (import.meta.env.MODE === 'demo') return 'demo'
  const epoch = getSessionEpoch()
  const [token, refreshToken, tokenExpiresAt] = await db.transaction('r', db.meta, async () => [
    (await getMeta<string>('token')) ?? '',
    (await getMeta<string>('refresh_token')) ?? '',
    (await getMeta<number>('token_expires_at')) ?? 0,
  ])
  if (!forceRefresh && token && (!refreshToken || tokenExpiresAt > Date.now() + REFRESH_MARGIN_MS)) {
    return token
  }
  if (!refreshToken) {
    throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
  }
  if (signal?.aborted) {
    throw firebaseUnreachableError()
  }

  // Share one in-flight refresh across concurrent callers so rotated refresh tokens never race.
  if (inflightRefresh && inflightRefresh.epoch === epoch) {
    return joinRefresh(inflightRefresh, signal)
  }

  const controller = new AbortController()
  const current = {
    epoch,
    controller,
    waiters: 0,
    promise: (async () => {
      const config = await fetchAuthConfig(controller.signal)
      const data = await callFirebaseJson(
        `${SECURETOKEN_BASE}/token?key=${encodeURIComponent(config.apiKey)}`,
        { grant_type: 'refresh_token', refresh_token: refreshToken },
        controller.signal,
      )
      const nextIdToken = String(data.id_token ?? '')
      const nextRefreshToken = String(data.refresh_token ?? refreshToken)
      const nextExpiresAt = expiresAtFromSeconds(data.expires_in)
      if (!nextIdToken) {
        throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
      }
      await db.transaction('rw', db.meta, async () => {
        const storedToken = await getMeta<string>('refresh_token')
        if (controller.signal.aborted || epoch !== getSessionEpoch() || storedToken !== refreshToken) {
          throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
        }
        await setMeta('token', nextIdToken)
        await setMeta('refresh_token', nextRefreshToken)
        await setMeta('token_expires_at', nextExpiresAt)
      })
      return nextIdToken
    })(),
  }
  inflightRefresh = current
  const clear = () => {
    if (inflightRefresh === current) inflightRefresh = null
  }
  current.promise.then(clear, clear)
  return joinRefresh(current, signal)
}

/** Retry an authenticated ledger request once if the server rejects a stale token. */
export async function withIdToken(
  settings: Settings,
  signal: AbortSignal | undefined,
  request: (token: string) => Promise<unknown>,
): Promise<unknown> {
  const token = settings.refreshToken ? await getValidIdToken(false, signal) : settings.token
  try {
    return await request(token)
  } catch (error) {
    if (signal?.aborted || !settings.refreshToken || !(error instanceof ApiError) || error.kind !== 'unauthorized') {
      throw error
    }
    return request(await getValidIdToken(true, signal))
  }
}

export async function resendVerificationEmail(signal?: AbortSignal): Promise<void> {
  const config = await fetchAuthConfig(signal)
  const idToken = await getValidIdToken(false, signal)
  await sendVerificationCode(config.apiKey, idToken, signal)
}

export async function checkEmailVerified(signal?: AbortSignal): Promise<boolean> {
  const epoch = getSessionEpoch()
  const config = await fetchAuthConfig(signal)
  // Force a fresh ID token so Firebase embeds email_verified: true after the user clicks the link.
  let idToken = await getValidIdToken(true, signal)
  const account = await lookupAccount(config.apiKey, idToken, signal)
  if (!account.emailVerified) return false
  let verified: { ledger: string; email: string }
  try {
    verified = await verifyServerSession(idToken, signal)
  } catch (error) {
    if (signal?.aborted || !(error instanceof ApiError) || error.kind !== 'unverified_email') {
      throw error
    }
    // Firebase securetoken can mint a token before email_verified finishes propagating; refresh once.
    idToken = await getValidIdToken(true, signal)
    verified = await verifyServerSession(idToken, signal)
  }
  if (signal?.aborted) {
    throw firebaseUnreachableError()
  }
  await storeSession(
    {
      idToken,
      email: verified.email || account.email,
      emailVerified: true,
      ledger: verified.ledger,
    },
    epoch,
  )
  return true
}

export async function sendPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim()
  if (!cleanEmail) throw new UserError(t('Enter your email address.', '請輸入電子郵件地址。'))
  const config = await fetchAuthConfig()
  await callFirebaseJson(
    `${IDENTITY_BASE}/accounts:sendOobCode?key=${encodeURIComponent(config.apiKey)}`,
    { requestType: 'PASSWORD_RESET', email: cleanEmail },
  )
}

export async function openDemoSession(): Promise<void> {
  const verified = await verifyServerSession('demo')
  await storeSession({
    idToken: 'demo',
    refreshToken: 'demo',
    tokenExpiresAt: Number.MAX_SAFE_INTEGER,
    email: verified.email || 'demo@jacob.local',
    emailVerified: true,
    ledger: verified.ledger,
  })
}

/** Signs out and wipes local ledger data so switching accounts never mixes ledgers. */
export async function signOut(): Promise<void> {
  bumpSessionEpoch()
  await db.transaction('rw', db.entries, db.item_mappings, db.meta, async () => {
    await db.entries.clear()
    await db.item_mappings.clear()
    await db.meta.bulkDelete([
      'token',
      'refresh_token',
      'token_expires_at',
      'ledger',
      'email',
      'email_verified',
      'cursor',
      'server_id',
      'last_backup_at',
      'last_payment_method',
      'categories',
    ])
  })
}
