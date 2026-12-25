export const DEFAULT_ANCHOR_RADIUS = 15
export const DEFAULT_HEIGHT_TOLERANCE = 5

export function isValidGuideImageSrc(src) {
  return typeof src === 'string' && /^(?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9_-]*\.webp$/.test(src)
}

export function guideImageUrl(src) {
  return isValidGuideImageSrc(src) ? 'task-guides/' + src : ''
}

export function isAllowedRemoteGuideUrl(urlString) {
  if (typeof urlString !== 'string' || /[\u0000-\u001f\u007f-\u009f\\]/.test(urlString)) return false
  try {
    const url = new URL(urlString)
    const authority = urlString.match(/^https:\/\/([^/?#]*)/i)?.[1] || ''
    return url.protocol === 'https:' && url.hostname === 'static.wikia.nocookie.net' &&
      !url.port && !url.username && !url.password && !authority.includes('@') && !authority.includes(':') && url.pathname.length > 1
  } catch {
    return false
  }
}

export function deriveGuideImageUrl(image, { variant = 'thumb', onlineEnabled = true } = {}) {
  if (isValidGuideImageSrc(image?.src)) return 'task-guides/' + image.src
  if (!onlineEnabled || !isAllowedRemoteGuideUrl(image?.url)) return ''
  const width = variant === 'full' ? 1280 : 480
  const url = new URL(image.url)
  if (url.pathname.includes('/revision/latest')) {
    if (/\/scale-to-width-down\/\d+/.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/scale-to-width-down\/\d+/, '/scale-to-width-down/' + width)
    } else {
      url.pathname = url.pathname.replace('/revision/latest', '/revision/latest/scale-to-width-down/' + width)
    }
  }
  return url.toString()
}

export function guideImageFallbackUrl(image, { onlineEnabled = true } = {}) {
  if (isValidGuideImageSrc(image?.src) || !onlineEnabled || !isAllowedRemoteGuideUrl(image?.url)) return ''
  const url = new URL(image.url)
  url.pathname = url.pathname.replace(/\/scale-to-width-down\/\d+/, '')
  const original = url.toString()
  const primary = deriveGuideImageUrl(image, { onlineEnabled })
  return original === primary ? '' : original
}

const text = (value) => (typeof value === 'string' ? value.trim() : '')
const validAnchor = (a) =>
  Array.isArray(a) && (a.length === 2 || a.length === 3) &&
  Number.isFinite(a[0]) && Number.isFinite(a[1]) && (a.length === 2 || Number.isFinite(a[2]))
const validLimit = (n) => n == null || (Number.isFinite(n) && n >= 0)

function normalizeEntry(entry) {
  if (!text(entry?.id) || !text(entry.taskId) || !Array.isArray(entry.images)) return null
  // Never turn a malformed location restriction into a generic guide.
  if (entry.map != null && typeof entry.map !== 'string') return null
  if (entry.goalId != null && typeof entry.goalId !== 'string') return null
  if (entry.anchor != null && (!text(entry.map) || !validAnchor(entry.anchor))) return null
  if (!validLimit(entry.radius) || !validLimit(entry.heightTolerance)) return null
  const images = entry.images
    .filter((image) => isValidGuideImageSrc(image?.src) || isAllowedRemoteGuideUrl(image?.url))
    .map((image) => ({
      ...(isValidGuideImageSrc(image?.src) ? { src: image.src } : {}),
      ...(isAllowedRemoteGuideUrl(image?.url) ? { url: image.url } : {}),
      caption: text(image?.caption),
      ...(Number.isSafeInteger(image?.width) && image.width > 0 ? { width: image.width } : {}),
      ...(Number.isSafeInteger(image?.height) && image.height > 0 ? { height: image.height } : {}),
    }))
  if (!images.length) return null
  return {
    id: text(entry.id),
    taskId: text(entry.taskId),
    goalId: text(entry.goalId),
    map: text(entry.map),
    anchor: entry.anchor?.slice() ?? null,
    radius: entry.radius ?? DEFAULT_ANCHOR_RADIUS,
    heightTolerance: entry.heightTolerance ?? DEFAULT_HEIGHT_TOLERANCE,
    title: text(entry.title),
    summary: text(entry.summary),
    floorHint: text(entry.floorHint),
    tips: text(entry.tips),
    images,
  }
}

export function normalizeTaskGuidesIndex(raw) {
  const empty = { format: 1, updatedAt: '', entries: [] }
  if (raw?.format !== 1 || !Array.isArray(raw.entries)) return empty
  const seen = new Set()
  const entries = []
  for (const candidate of raw.entries) {
    const entry = normalizeEntry(candidate)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    entries.push(entry)
  }
  return { format: 1, updatedAt: text(raw.updatedAt), entries }
}

const matchTypes = ['goal-anchor', 'goal', 'task-anchor', 'task']

const usableEntry = (entry, onlineEnabled) => ({ ...entry, images: entry.images.filter((image) =>
  isValidGuideImageSrc(image?.src) || (onlineEnabled && isAllowedRemoteGuideUrl(image?.url))) })

export function matchTaskGuide(index, { taskId, goalId, map, point, onlineEnabled = true } = {}) {
  let best = null
  let bestDy = Infinity
  for (const rawEntry of index?.entries ?? []) {
    const entry = usableEntry(rawEntry, onlineEnabled)
    if (!entry.images.length) continue
    const goal = goalId && entry.goalId === goalId
    if (!goal && !(taskId && entry.taskId === taskId)) continue
    if (entry.map && entry.map !== map) continue
    let tier, distance = null, dy = 0
    if (entry.anchor != null) {
      if (!map || entry.map !== map || !validAnchor(entry.anchor)) continue
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue
      const [x, z, y] = entry.anchor
      distance = Math.hypot(point[0] - x, point[1] - z)
      if (distance > (entry.radius ?? DEFAULT_ANCHOR_RADIUS)) continue
      if (Number.isFinite(y) && Number.isFinite(point[2])) {
        dy = Math.abs(point[2] - y)
        if (dy > (entry.heightTolerance ?? DEFAULT_HEIGHT_TOLERANCE)) continue
      }
      tier = goal ? 1 : 3
    } else {
      if (!goal && entry.goalId) continue
      tier = goal ? 2 : 4
    }
    if (best && tier > best.tier) continue
    if (tier === best?.tier) {
      if (distance === null) {
        if (best.entry.map || !entry.map) continue
      } else if (distance > best.distance || (distance === best.distance && dy >= bestDy)) continue
    }
    best = { entry, tier, matchType: matchTypes[tier - 1], distance }
    bestDy = dy
  }
  return best
}

export function matchGoalGuides(index, { taskId, goalId, map, points, onlineEnabled = true } = {}) {
  const guides = new Map()
  const locations = Array.isArray(points) && points.length ? points : [[map]]
  for (const location of locations) {
    if (!Array.isArray(location) || (map && location[0] !== map)) continue
    const match = matchTaskGuide(index, { taskId, goalId, map: location[0], point: location.slice(1, 4), onlineEnabled })
    if (match) guides.set(match.entry.id, match.entry)
  }
  return [...guides.values()]
}

export function collectTaskDetailGuides(index, task, { onlineEnabled = true } = {}) {
  const available = (index?.entries ?? []).map((entry) => usableEntry(entry, onlineEnabled)).filter((entry) => entry.images.length)
  const byGoalId = new Map()
  const included = new Set()
  for (const goal of task?.goals ?? []) {
    const found = new Map()
    for (const entry of available) {
      if (entry.taskId === task.id && entry.goalId === goal.id) found.set(entry.id, entry)
    }
    if (Array.isArray(goal.points) && goal.points.length) {
      for (const match of goal.points.map((p) => matchTaskGuide({ entries: available }, {
        taskId: task.id, goalId: goal.id, map: p?.[0], point: p?.slice?.(1, 4), onlineEnabled,
      })).filter((m) => m && m.tier <= 3)) found.set(match.entry.id, match.entry)
    }
    if (found.size) {
      byGoalId.set(goal.id, [...found.values()])
      for (const entry of found.values()) included.add(entry.id)
    }
  }
  const taskLevel = available.filter((entry) => entry.taskId === task?.id && !included.has(entry.id))
  return { byGoalId, taskLevel, hasAny: taskLevel.length > 0 || [...byGoalId.values()].some((entries) => entries.length > 0) }
}
