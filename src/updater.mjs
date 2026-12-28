import { isAllowedExternalUrl } from './protocol-assets.mjs'

const semver = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-z0-9-]+(?:\.[a-z0-9-]+)*))?(?:\+[a-z0-9-]+(?:\.[a-z0-9-]+)*)?$/i

export function parseSemver(version) {
  if (typeof version !== 'string') return null
  const match = semver.exec(version.trim())
  if (!match) return null
  const [major, minor, patch] = match.slice(1, 4).map(Number)
  const prerelease = match[4]?.split('.') ?? []
  if (![major, minor, patch].every(Number.isSafeInteger) || prerelease.some((p) => /^0\d+$/.test(p))) return null
  return { major, minor, patch, prerelease }
}

export function compareSemver(a, b) {
  const left = typeof a === 'string' ? parseSemver(a) : a
  const right = typeof b === 'string' ? parseSemver(b) : b
  if (!left || !right) throw Error('版本号无效')
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  const x = left.prerelease
  const y = right.prerelease
  if (!x.length || !y.length) return Math.sign(y.length - x.length)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue
    const nx = /^\d+$/.test(x[i])
    const ny = /^\d+$/.test(y[i])
    if (nx !== ny) return nx ? -1 : 1
    // Numeric identifiers have no leading zeroes and can exceed Number.MAX_SAFE_INTEGER.
    if (nx && x[i].length !== y[i].length) return x[i].length < y[i].length ? -1 : 1
    return x[i] < y[i] ? -1 : 1
  }
  return Math.sign(x.length - y.length)
}

function validReleaseUrl(value, repo) {
  if (!isAllowedExternalUrl(value)) return false
  const url = new URL(value)
  const prefix = '/' + repo + '/releases/'
  return url.host === 'github.com' && url.pathname.startsWith(prefix) && url.pathname.length > prefix.length
}

export async function checkForUpdate({ currentVersion, repo = 'CertainBy/Tarkov-Guide', request = fetch } = {}) {
  const failure = (error) => ({ status: 'error', version: '', url: '', error })
  const current = parseSemver(currentVersion)
  if (!current || !/^[a-z0-9_-]+\/[a-z0-9_-][a-z0-9_.-]*$/i.test(repo)) return failure('版本或仓库信息无效。')
  try {
    const response = await request('https://api.github.com/repos/' + repo + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tarkov-Guide' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 404) return { status: 'no-release', version: '', url: '', error: '' }
    if (!response.ok) return failure('暂时无法获取版本信息，请稍后重试。')
    const release = await response.json()
    const latest = parseSemver(release?.tag_name)
    if (!latest || !validReleaseUrl(release.html_url, repo)) return failure('发布版本或下载链接无效。')
    return {
      status: compareSemver(latest, current) > 0 ? 'update-available' : 'up-to-date',
      version: release.tag_name.trim().replace(/^v/i, ''),
      url: release.html_url,
      error: '',
    }
  } catch {
    return failure('检查更新失败，请检查网络连接后重试。')
  }
}
