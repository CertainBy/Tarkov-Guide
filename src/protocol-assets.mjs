import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'

export const CSP_HEADER =
  "default-src 'self'; img-src 'self' blob: data: https://static.wikia.nocookie.net; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"

export function isAllowedRemoteGuideUrl(urlString) {
  if (typeof urlString !== 'string' || /[\0-\x1f\x7f-\x9f\\]/.test(urlString) || !URL.canParse(urlString)) return false
  const url = new URL(urlString)
  return url.protocol === 'https:' && url.hostname === 'static.wikia.nocookie.net' &&
    !url.port && !url.username && !url.password && url.pathname.length > 1
}

export const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
})

function guideUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('app://guide/') || !URL.canParse(value)) return null
  const url = new URL(value)
  if (url.protocol !== 'app:' || url.hostname !== 'guide' || url.port || url.username || url.password) return null
  // WHATWG URL parsing removes dot segments, including percent-encoded ones.
  const rawPath = value.slice('app://guide'.length).split(/[?#]/, 1)[0]
  if (rawPath !== url.pathname || /[\\%]/.test(rawPath)) return null
  return url
}

function childPath(root, path) {
  const filePath = resolve(root, path)
  const rel = relative(root, filePath)
  return !rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) ? null : filePath
}

export function resolveAssetPath(urlString, webRoot) {
  const url = guideUrl(urlString)
  if (!url) return null
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!/^\/(?:maps\/)?[\w-]+\.(?:js|html|json|css|svg|webp|txt)$/.test(path)) return null
  const filePath = childPath(webRoot, path.slice(1))
  if (!filePath) return null
  return { filePath, mimeType: MIME_TYPES[extname(filePath)] }
}

const ITEM_ICON_PATH = /^\/icons\/([a-z0-9]{24})\.webp$/

export function resolveIconRequest(urlString) {
  const url = guideUrl(urlString)
  if (!url) return null
  const match = ITEM_ICON_PATH.exec(url.pathname)
  if (!match) return null
  return { id: match[1], mimeType: MIME_TYPES['.webp'] }
}

export function resolveTaskGuideRequest(urlString) {
  if (typeof urlString !== 'string' || /[%\\]/.test(urlString)) return null
  const url = guideUrl(urlString)
  if (!url) return null
  if (url.pathname === '/task-guides/index.json') {
    return { relativePath: 'index.json', kind: 'index', mimeType: MIME_TYPES['.json'] }
  }
  const match = /^\/task-guides\/((?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9_-]*\.webp)$/.exec(url.pathname)
  return match ? { relativePath: match[1], kind: 'image', mimeType: MIME_TYPES['.webp'] } : null
}

export function resolveTaskGuidePaths(urlString, { dataTaskGuidesDir, webTaskGuidesDir }) {
  const request = resolveTaskGuideRequest(urlString)
  if (!request) return null
  const overridePath = dataTaskGuidesDir ? childPath(dataTaskGuidesDir, request.relativePath) : null
  const bundlePath = webTaskGuidesDir ? childPath(webTaskGuidesDir, request.relativePath) : null
  if ((dataTaskGuidesDir && !overridePath) || (webTaskGuidesDir && !bundlePath)) return null
  return { ...request, overridePath, bundlePath }
}

export async function taskGuideResponse({ overridePath, bundlePath, mimeType }) {
  const headers = {
    'Content-Type': mimeType,
    'Content-Security-Policy': CSP_HEADER,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  }
  for (const path of [overridePath, bundlePath]) {
    if (!path) continue
    try {
      return new Response(await readFile(path), { headers })
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') break
    }
  }
  return new Response(null, { status: 404, headers })
}

export function isAllowedExternalUrl(urlString) {
  if (typeof urlString !== 'string' || !/^https:\/\/[^/?#\\\s]+/i.test(urlString)) return false
  if (/[\0-\x1f\x7f-\x9f\\]/.test(urlString) || !URL.canParse(urlString)) return false
  const url = new URL(urlString)
  return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
}

export function isTrustedRendererUrl(urlString) {
  return !!guideUrl(urlString)
}

export function resolveRendererRole(urlString) {
  const url = guideUrl(urlString)
  if (!url) return null
  if (url.pathname === '/overlay.html') return 'overlay'
  if (url.pathname === '/' || url.pathname === '/index.html') return 'main'
  return null
}

export function isTrustedWindowUrl(urlString, role) {
  return resolveRendererRole(urlString) === role
}

export function isTrustedIpcSender({ senderFrame, expectedFrame, role } = {}) {
  return Boolean(senderFrame && expectedFrame && senderFrame === expectedFrame && isTrustedWindowUrl(senderFrame.url, role))
}
