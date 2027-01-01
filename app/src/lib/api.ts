import { UserError } from './userError'
import { t } from './locale'

export type ApiErrorKind =
  | 'unauthorized'
  | 'unverified_email'
  | 'busy'
  | 'wrong_ledger'
  | 'forbidden_origin'
  | 'unreachable'
  | 'server'

export type ApiErrorSource = 'server' | 'firebase'

/** Messages never include the token or the underlying fetch error, which can quote headers. */
export class ApiError extends UserError {
  readonly kind: ApiErrorKind
  readonly source: ApiErrorSource

  constructor(kind: ApiErrorKind, message: string, source: ApiErrorSource = 'server') {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.source = source
  }
}

export async function getJson(path: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  if (import.meta.env.MODE === 'demo') {
    const { demoResponse } = await import('./demo')
    return demoResponse(path, null)
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(path, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    })
    if (response.status === 403) {
      throw new ApiError('forbidden_origin', t('The server refused this address.', '伺服器拒絕了這個網址。'))
    }
    if (!response.ok) {
      throw new ApiError('server', t(`The server answered ${response.status}.`, `伺服器回傳錯誤 ${response.status}。`))
    }
    const text = await response.text()
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new ApiError('server', t('The server sent an unreadable answer.', '無法讀取伺服器的回應。'))
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('unreachable', t('The server could not be reached.', '無法連上伺服器。'))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function postAuthorized(
  server: { token: string; ledger?: string | null },
  path: string,
  contentType: string,
  body: BodyInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  // Anything else cannot be sent in a header, and cannot be a valid token.
  if (!/^[\x21-\x7e]+$/.test(server.token)) {
    throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = new Headers({
      Authorization: `Bearer ${server.token}`,
      'Content-Type': contentType,
    })
    if (server.ledger) headers.set('X-Jacob-Ledger', server.ledger)
    const response = await fetch(path, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    })
    if (response.status === 401) {
      throw new ApiError('unauthorized', t('Session expired. Please sign in again.', '登入狀態已過期，請重新登入。'))
    }
    if (response.status === 403) {
      const error = await response.json().catch(() => null)
      if (error?.detail === 'Email not verified') {
        throw new ApiError('unverified_email', t('Please verify your email address first.', '請先完成電子郵件驗證。'))
      }
      if (error?.detail === 'Ledger mismatch') {
        throw new ApiError('wrong_ledger', t('This account belongs to another ledger.', '此帳號屬於其他帳本。'))
      }
      throw new ApiError('forbidden_origin', t('The server refused this address.', '伺服器拒絕了這個網址。'))
    }
    if (response.status === 429) {
      throw new ApiError('busy', t('Sync is busy. Please try again shortly.', '同步忙碌中，請稍後再試。'))
    }
    if (response.status === 507) {
      throw new ApiError('server', t('Ledger storage has reached its limit.', '帳本儲存空間已達上限。'))
    }
    if (response.status === 422) {
      const error = await response.json().catch(() => null)
      if (error?.detail === 'Expense dates or timestamps are too far in the future') {
        throw new ApiError('server', t('An expense date or timestamp is too far in the future. Check your device clock and expense dates.', '有一筆支出的日期或時間過於超前。請檢查裝置時間和支出日期。'))
      }
    }
    if (!response.ok) {
      throw new ApiError('server', t(`The server answered ${response.status}.`, `伺服器回傳錯誤 ${response.status}。`))
    }
    const text = await response.text()
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new ApiError('server', t('The server sent an unreadable answer.', '無法讀取伺服器的回應。'))
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('unreachable', t('The server could not be reached.', '無法連上伺服器。'))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function postJson(
  server: { token: string; ledger?: string | null },
  path: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  if (import.meta.env.MODE === 'demo') {
    const { demoResponse } = await import('./demo')
    return demoResponse(path, body)
  }
  return postAuthorized(server, path, 'application/json', JSON.stringify(body), timeoutMs, signal)
}

export async function postBinary(
  server: { token: string; ledger?: string | null },
  path: string,
  body: Blob,
  contentType: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  if (import.meta.env.MODE === 'demo') {
    const { demoResponse } = await import('./demo')
    return demoResponse(path, null)
  }
  return postAuthorized(server, path, contentType, body, timeoutMs, signal)
}
