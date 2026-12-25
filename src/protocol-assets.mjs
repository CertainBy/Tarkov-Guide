import { extname, isAbsolute, relative, resolve, sep } from 'node:path'

export const CSP_HEADER =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"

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

export function resolveAssetPath(urlString, webRoot) {
  const url = guideUrl(urlString)
  if (!url) return null
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!/^\/(?:maps\/)?[\w-]+\.(?:js|html|json|css|svg|webp|txt)$/.test(path)) return null
  const filePath = resolve(webRoot, path.slice(1))
  const rel = relative(webRoot, filePath)
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return null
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

export function isAllowedExternalUrl(urlString) {
  if (typeof urlString !== 'string' || !/^https:\/\/[^/?#\\\s]+/i.test(urlString)) return false
  if (/[\0-\x1f\\]/.test(urlString) || !URL.canParse(urlString)) return false
  const url = new URL(urlString)
  return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
}

export function isTrustedRendererUrl(urlString) {
  return !!guideUrl(urlString)
}
