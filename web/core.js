import { parseShotDetail } from './shot-coordinates.js'
import { chapterTemplates, storyGoalEvidence, taskLog } from './story-log.js'

export { parseShotDetail }
export const mapKeys = {
  factory4_day: 'factory',
  factory4_night: 'factory',
  bigmap: 'customs',
  sandbox: 'ground-zero',
  sandbox_high: 'ground-zero',
  sandbox_start: 'ground-zero',
  woods: 'woods',
  rezervbase: 'reserve',
  interchange: 'interchange',
  tarkovstreets: 'streets-of-tarkov',
  lighthouse: 'lighthouse',
  shoreline: 'shoreline',
  laboratory: 'the-lab',
  laboratory_dark: 'the-lab',
  labyrinth: 'the-labyrinth',
  terminal: 'terminal',
  icebreaker: 'icebreaker',
}
export const mapKey = (s) => mapKeys[s?.toLowerCase()]
export function geometry(k, m) {
  // Local SVG bounds are given in game metres. Turn long city maps to fit the second screen.
  const [[a, b], [c, d]] = m.bounds
  const rotate = ['ground-zero', 'lighthouse', 'streets-of-tarkov', 'terminal'].includes(k)
  if (k === 'the-lab' || k === 'the-labyrinth') {
    const lab = k === 'the-lab',
      t = lab ? 0.575 : 2.115,
      w = (lab ? 175 : 256) / t
    return {
      w,
      h: w,
      north: m.north - m.rotation,
      point: ([x, z]) => [(lab ? 281.2 : 85.5) / t + z, (lab ? 193.7 : 128) / t + x],
    }
  }
  if (k === 'icebreaker') return { w: 182, h: 182, point: ([x, z]) => [91 - x, 92 + z], north: m.north - m.rotation }
  if (m.rotation === 90) return { w: d - b, h: a - c, point: ([x, z]) => [d - z, a - x], north: m.north - m.rotation }
  const baseNorth = m.north - m.rotation
  return rotate
    ? { w: d - b, h: a - c, turn: true, point: ([x, z]) => [z - b, x - c], north: baseNorth - 90 }
    : { w: a - c, h: d - b, point: ([x, z]) => [a - x, z - b], north: baseNorth }
}
export function withinMap(region, at) {
  const [x, y] = region.point(at)
  return x >= 0 && y >= 0 && x <= region.w && y <= region.h
}
export function parseShot(s) {
  const d = parseShotDetail(s)
  return d ? [d.x, d.y, d.z] : null
}
export function headingFromQuaternion(geo, q) {
  if (!geo || !Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return null
  const norm = Math.hypot(q[0], q[1], q[2], q[3])
  if (norm < 1e-6) return null
  const x = q[0] / norm,
    y = q[1] / norm,
    z = q[2] / norm,
    w = q[3] / norm
  // Unity left-handed forward = q * (0, 0, 1). Horizontal (fx, fz) stays yaw-accurate at any pitch.
  let fx = 2 * (x * z + w * y)
  let fz = 1 - 2 * (x * x + y * y)
  if (Math.hypot(fx, fz) < 1e-3) {
    // Looking straight up/down: derive horizontal forward from camera right vector q * (1, 0, 0).
    const rx = 1 - 2 * (y * y + z * z)
    const rz = 2 * (x * z - w * y)
    fx = -rz
    fz = rx
    if (Math.hypot(fx, fz) < 1e-4) return null
  }
  const [x0, y0] = geo.point([0, 0])
  const [x1, y1] = geo.point([fx, fz])
  const dx = x1 - x0,
    dy = y1 - y0
  if (Math.hypot(dx, dy) < 1e-6) return null
  const screenDeg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
  const bearing = (((screenDeg - (geo.north || 0)) % 360) + 360) % 360
  return { screenDeg, bearing }
}
const compassDirs = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
export function bearingLabel(bearing) {
  if (!Number.isFinite(bearing)) return null
  const deg = Math.round(((bearing % 360) + 360) % 360) % 360
  const dir = compassDirs[Math.floor(((deg + 22.5) % 360) / 45)]
  return { dir, deg, text: dir + ' ' + deg + '°' }
}
function inBounds(box, x, z) {
  const [[x1, z1], [x2, z2]] = box
  return x >= Math.min(x1, x2) && x <= Math.max(x1, x2) && z >= Math.min(z1, z2) && z <= Math.max(z1, z2)
}
function inHeight(range, y) {
  if (!Array.isArray(range) || range.length !== 2) return false
  const [lo, hi] = range
  return lo === hi ? y === lo : y >= lo && y < hi
}
export function matchFloor(map, floorIds, x, y, z) {
  if (!Array.isArray(map?.floorExtents) || !Array.isArray(floorIds) || floorIds.length <= 1) return -1
  if (![x, y, z].every(Number.isFinite)) return -1
  const valid = map.floorExtents.filter((e) => floorIds.includes(e.layer) && inHeight(e.height, y))
  const pickTightest = (list) =>
    list.sort((a, b) => a.height[1] - a.height[0] - (b.height[1] - b.height[0]))[0]
  const bounded = pickTightest(valid.filter((e) => e.bounds?.length && e.bounds.some((b) => inBounds(b, x, z))))
  if (bounded) return floorIds.indexOf(bounded.layer)
  const nonGround = pickTightest(valid.filter((e) => !e.bounds?.length && e.layer !== map.ground))
  if (nonGround) return floorIds.indexOf(nonGround.layer)
  const groundHit = pickTightest(valid.filter((e) => !e.bounds?.length && e.layer === map.ground))
  if (groundHit) return floorIds.indexOf(groundHit.layer)
  if (map.ground && floorIds.includes(map.ground)) return floorIds.indexOf(map.ground)
  // For multi-deck maps without a ground fallback (e.g. Icebreaker), snap tiny threshold gaps (<= 0.25 m).
  let nearest = null,
    bestDist = 0.25
  for (const e of map.floorExtents) {
    if (e.bounds?.length || !floorIds.includes(e.layer) || !Array.isArray(e.height) || e.height.length !== 2)
      continue
    const dist = y < e.height[0] ? e.height[0] - y : y >= e.height[1] ? y - e.height[1] : 0
    if (dist <= bestDist) {
      bestDist = dist
      nearest = e
    }
  }
  return nearest ? floorIds.indexOf(nearest.layer) : -1
}
const gameTaskId = /^[0-9a-f]{24}$/i
export const canonicalTaskId = (id) => typeof id === 'string' && gameTaskId.test(id) ? id.toLowerCase() : id

function pendingLogEntries(state, events) {
  const pending = new Map()
  if (!events || typeof events !== 'object') return pending
  for (const [rawId, event] of Object.entries(events)) {
    if (!gameTaskId.test(rawId) || typeof event?.stamp !== 'string' || event.stamp <= (state.since || ''))
      continue
    const id = canonicalTaskId(rawId)
    if (!['active', 'done', 'failed'].includes(event.status) || state.log[id]?.stamp >= event.stamp) continue
    if (!pending.has(id) || pending.get(id).stamp < event.stamp) pending.set(id, event)
  }
  return pending
}
export function countPendingLogChanges(state, events) {
  return pendingLogEntries(state, events).size
}
export function mergeLog(state, events) {
  let changed = false
  for (const [id, event] of pendingLogEntries(state, events)) {
    state.log[id] = event
    changed = true
  }
  return changed
}
function quantity(value, limit) {
  return Number.isSafeInteger(value) ? Math.min(limit, Math.max(0, value)) : 0
}
export function setProgress(entry, goal, amount) {
  entry.ticks ??= {}
  entry.ticks[goal.id] = quantity(amount, goal.n)
}
export function statusOf(state, id) {
  const entry = state.manual[id]
  const status = entry?.status || taskLog(state.log, id)?.status
  if (status) return status
  // A check is local progress, not a permanent override of future events.
  if (chapterTemplates.has(id) && Object.values(entry?.ticks || {}).some(n => n > 0)) return 'active'
  return 'idle'
}
export function goalEvidence(state, id, goal) {
  const marked = state.manual[id]?.status
  if (marked && marked !== 'active') return
  return storyGoalEvidence(state.log, id, goal.id)
}
export function goalProgress(state, id, goal) {
  const ticks = state.manual[id]?.ticks
  if (ticks && Object.hasOwn(ticks, goal.id)) return quantity(ticks[goal.id], goal.n)
  // Chapter checklists include optional steps and mutually exclusive choices.
  if (chapterTemplates.has(id)) {
    if (state.manual[id]?.status === 'done') return goal.n
    return goalEvidence(state, id, goal) ? goal.n : 0
  }
  return statusOf(state, id) === 'done' ? goal.n : 0
}
export function resumeLog(state, id) {
  const entry = state.manual[id]
  if (!entry) return
  delete entry.status
  delete entry.at
}
export function localStamp(t = new Date()) {
  return new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, -1).replace('T', ' ')
}
