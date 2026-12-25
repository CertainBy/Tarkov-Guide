import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export const DEFAULT_ICON_CDN_BASE = 'https://assets.tarkov.dev'
export const DEFAULT_ICON_CONCURRENCY = 4
export const DEFAULT_NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_ICON_MAX_BYTES = 2 * 1024 * 1024
export const ITEM_ID_PATTERN = /^[a-z0-9]{24}$/

export function isValidItemId(id) {
  return typeof id === 'string' && ITEM_ID_PATTERN.test(id)
}

export function isValidWebp(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 20) return false
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return false
  if (buf.readUInt32LE(4) !== buf.length - 8) return false
  // Reject truncated containers, including a header with no image payload.
  let hasImage = false
  for (let offset = 12; offset + 8 <= buf.length;) {
    const type = buf.toString('latin1', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const start = offset + 8
    if (start + size > buf.length) return false
    if (type === 'VP8L') hasImage = size >= 5 && buf[start] === 0x2f
    if (type === 'VP8 ') hasImage = size >= 10 && buf.readUIntBE(start + 3, 3) === 0x9d012a
    if (type === 'ANMF') hasImage = size > 16
    offset = start + size + (size & 1)
  }
  return hasImage
}

async function readBoundedBytes(response, maxBytes) {
  const contentLength = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = Buffer.from(value)
        total += chunk.length
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return null
        }
        chunks.push(chunk)
      }
      return Buffer.concat(chunks, total)
    } catch {
      await reader.cancel().catch(() => {})
      throw new Error('读取图标数据失败')
    }
  }

  const ab = await response.arrayBuffer()
  if (ab.byteLength > maxBytes) return null
  return Buffer.from(ab)
}

export function createItemIconCache({
  iconsDir,
  isAllowedId,
  request = fetch,
  cdnBase = DEFAULT_ICON_CDN_BASE,
  maxConcurrency = DEFAULT_ICON_CONCURRENCY,
  negativeTtlMs = DEFAULT_NEGATIVE_TTL_MS,
  timeoutMs = 12000,
  maxBytes = DEFAULT_ICON_MAX_BYTES,
  now = Date.now,
} = {}) {
  if (!iconsDir) throw new Error('iconsDir is required')
  const rootDir = resolve(iconsDir)
  const limit = Math.max(1, Math.min(4, Number.isInteger(maxConcurrency) ? maxConcurrency : DEFAULT_ICON_CONCURRENCY))
  const inFlight = new Map()
  const negativeCache = new Map()
  const waiters = []
  let active = 0
  let tempSeq = 0

  function allowed(id) {
    if (!isValidItemId(id)) return false
    if (typeof isAllowedId === 'function') return Boolean(isAllowedId(id))
    if (isAllowedId instanceof Set) return isAllowedId.has(id)
    return false
  }

  function isNegativeCached(id) {
    const expiresAt = negativeCache.get(id)
    if (expiresAt === undefined) return false
    if (now() >= expiresAt) {
      negativeCache.delete(id)
      return false
    }
    return true
  }

  function recordNegative(id) {
    if (negativeTtlMs > 0) {
      negativeCache.set(id, now() + negativeTtlMs)
    }
  }

  async function acquireSlot() {
    if (active < limit) {
      active++
      return
    }
    await new Promise((resolveSlot) => waiters.push(resolveSlot))
  }

  function releaseSlot() {
    // Transfer the occupied slot directly to the oldest waiter.
    const next = waiters.shift()
    if (next) next()
    else active--
  }

  async function writeAtomic(filePath, bytes) {
    await mkdir(rootDir, { recursive: true })
    const tmp = `${filePath}.part.${process.pid}.${++tempSeq}`
    try {
      await writeFile(tmp, bytes)
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await rename(tmp, filePath)
          return true
        } catch (err) {
          if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(err?.code) || attempt === 3) {
            throw err
          }
          await new Promise((r) => setTimeout(r, 10 * 2 ** attempt))
        }
      }
      return true
    } catch {
      await unlink(tmp).catch(() => {})
      return false
    }
  }

  async function fetchSingle(url) {
    const response = await request(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return response.status === 404 ? { kind: 'not-found' } : { kind: 'http-error', status: response.status }
    }
    const bytes = await readBoundedBytes(response, maxBytes)
    if (!bytes || !isValidWebp(bytes)) return { kind: 'invalid-webp' }
    return { kind: 'ok', bytes }
  }

  async function loadIcon(id) {
    const filePath = join(rootDir, id + '.webp')
    try {
      const info = await lstat(filePath)
      if (info.isFile() && info.size <= maxBytes) {
        const bytes = await readFile(filePath)
        if (bytes.length <= maxBytes && isValidWebp(bytes)) return { ok: true, bytes, source: 'disk' }
      }
      await unlink(filePath).catch(() => {})
    } catch {
      // Missing or unreadable local file. Try the CDN.
    }
    if (isNegativeCached(id)) return { ok: false, reason: 'not-found', cached: true }
    await acquireSlot()
    try {
      const primary = await fetchSingle(`${cdnBase}/${id}-icon.webp`)
      if (primary.kind === 'ok') {
        await writeAtomic(filePath, primary.bytes)
        return { ok: true, bytes: primary.bytes, source: 'cdn' }
      }
      if (primary.kind === 'not-found') {
        const fallback = await fetchSingle(`${cdnBase}/${id}-grid-image.webp`)
        if (fallback.kind === 'ok') {
          await writeAtomic(filePath, fallback.bytes)
          return { ok: true, bytes: fallback.bytes, source: 'cdn' }
        }
        if (fallback.kind === 'not-found') {
          recordNegative(id)
          return { ok: false, reason: 'not-found', cached: false }
        }
        return { ok: false, reason: fallback.kind }
      }
      return { ok: false, reason: primary.kind }
    } catch {
      return { ok: false, reason: 'fetch-error' }
    } finally {
      releaseSlot()
    }
  }

  async function resolveIcon(id) {
    if (!allowed(id)) {
      return { ok: false, reason: 'not-allowed' }
    }
    let task = inFlight.get(id)
    if (!task) {
      task = loadIcon(id).finally(() => {
        if (inFlight.get(id) === task) inFlight.delete(id)
      })
      inFlight.set(id, task)
    }
    return task
  }

  return {
    resolve: resolveIcon,
    isNegativeCached,
    clearNegativeCache() {
      negativeCache.clear()
    },
    stats() {
      return {
        active,
        queued: waiters.length,
        inFlight: inFlight.size,
        negativeCount: negativeCache.size,
      }
    },
  }
}
