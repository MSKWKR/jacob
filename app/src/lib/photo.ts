import { ApiError, postBinary } from './api'
import { getValidIdToken } from './firebaseAuth'
import { locale } from './locale'
import { getSettings } from './settings'
import { isRecord } from './validate'

const MAX_SIDE = 512
const QUALITY = 0.75
// Slightly longer than the server's own photo timeout so its "unavailable" answer arrives.
const TIMEOUT_MS = 20_000

export type PhotoState =
  | { status: 'looking' | 'unsure' | 'offline' | 'unavailable' | 'broken' }
  | { status: 'named'; name: string }

/**
 * Scales a photo to fit within 512 px on its longest side as a JPEG.
 * Re-encoding on a canvas also strips EXIF metadata (location, camera, timestamp).
 * Neither the original nor the resized JPEG is persisted.
 */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) throw new Error('Empty image')
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const targetWidth = Math.max(1, Math.round(width * scale))
    const targetHeight = Math.max(1, Math.round(height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(image, 0, 0, targetWidth, targetHeight)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Encoding failed'))),
        'image/jpeg',
        QUALITY,
      ),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Sends a temporary resized JPEG to identify the main item. Neither side saves the photo. */
export async function identifyPhoto(jpeg: Blob, signal?: AbortSignal): Promise<PhotoState> {
  const settings = await getSettings()
  if (!settings.ledger || !settings.emailVerified || (!settings.token && !settings.refreshToken)) {
    return { status: 'unavailable' }
  }
  const path = `/api/v1/photo-identify?locale=${encodeURIComponent(locale)}`
  try {
    const token = settings.refreshToken ? await getValidIdToken() : settings.token
    let answer: unknown
    try {
      answer = await postBinary(
        { token, ledger: settings.ledger },
        path,
        jpeg,
        'image/jpeg',
        TIMEOUT_MS,
        signal,
      )
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'unauthorized' && settings.refreshToken) {
        const refreshed = await getValidIdToken(true)
        answer = await postBinary(
          { token: refreshed, ledger: settings.ledger },
          path,
          jpeg,
          'image/jpeg',
          TIMEOUT_MS,
          signal,
        )
      } else {
        throw error
      }
    }
    if (isRecord(answer)) {
      const name = typeof answer.name === 'string' ? answer.name.trim() : ''
      if (answer.status === 'named' && name) return { status: 'named', name }
      if (answer.status === 'unsure') return { status: 'unsure' }
    }
    return { status: 'unavailable' }
  } catch (error) {
    if (signal?.aborted) return { status: 'unavailable' }
    const offline = error instanceof ApiError && error.kind === 'unreachable'
    return { status: offline ? 'offline' : 'unavailable' }
  }
}
