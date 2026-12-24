export type ApiErrorKind = 'unauthorized' | 'forbidden_origin' | 'unreachable' | 'server'

/** Messages never include the token or the underlying fetch error, which can quote headers. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind

  constructor(kind: ApiErrorKind, message: string) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
  }
}

export async function postJson(
  server: { serverUrl: string; token: string },
  path: string,
  body: unknown,
  timeoutMs: number,
): Promise<unknown> {
  // Anything else cannot be sent in a header, and cannot be the server's token.
  if (!/^[\x21-\x7e]+$/.test(server.token)) {
    throw new ApiError('unauthorized', 'The token contains characters that are not allowed.')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${server.serverUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${server.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (response.status === 401)
      throw new ApiError('unauthorized', 'The server rejected the token.')
    if (response.status === 403) {
      throw new ApiError('forbidden_origin', 'The server does not allow this app address.')
    }
    if (!response.ok) throw new ApiError('server', `The server answered ${response.status}.`)
    const text = await response.text()
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new ApiError('server', 'The server sent an unreadable answer.')
    }
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('unreachable', 'The server could not be reached.')
  } finally {
    clearTimeout(timer)
  }
}
