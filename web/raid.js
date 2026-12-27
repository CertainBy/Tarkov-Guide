import { headingFromQuaternion, mapKey, matchFloor } from './core.js'

export const TRAIL_LIMIT = 10

function raidTime(raid) {
  return typeof raid?.stamp === 'string' ? Date.parse(raid.stamp.replace(' ', 'T')) : NaN
}

export function recentRaid(raid, now = Date.now()) {
  const age = now - raidTime(raid)
  return age >= -60000 && age < 3600000
}

export function activeRaid({ mode, raid }, now = Date.now()) {
  if (mode !== 'pve' || !recentRaid(raid, now) || typeof raid.key !== 'string') return null
  const map = mapKey(raid.key)
  if (typeof map !== 'string') return null
  return { map, id: map + '/' + raid.stamp, start: raidTime(raid), end: now + 60000 }
}

// mtime alone is not unique when a screenshot is replaced or copied.
export function sameShot(a, b) {
  if (!a || !b) return a === b
  return a.time === b.time && a.x === b.x && a.y === b.y && a.z === b.z &&
    [0, 1, 2, 3].every((i) => a.q?.[i] === b.q?.[i])
}

const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5

export function appendTrail(trail, at, time) {
  const prev = trail.at(-1)
  if (prev && samePoint(prev.at, at)) return
  trail.push({ at, time })
  if (trail.length > TRAIL_LIMIT) trail.shift()
}

export const validShot = (s) => !!s && [s.x, s.y, s.z, s.time].every(Number.isFinite)

// Keep the first position as the distance reference, and the latest sample
// for its floor, bearing and any manual clear inside a stationary sequence.
export function trailGroups(ordered, inMap) {
  let last
  const groups = []
  for (const shot of ordered) {
    last = shot
    const at = [shot.x, shot.z]
    if (!inMap(at)) continue
    const previous = groups.at(-1)
    if (previous && samePoint(previous.at, at)) {
      previous.latest = shot
      continue
    }
    groups.push({ at, first: shot, latest: shot })
    if (groups.length > TRAIL_LIMIT) groups.shift()
  }
  return { groups, last }
}

export function raidTrack(data, raid, inMap, cutoff = 0) {
  const shots = (data.shots ?? []).map((s) => s?.time <= cutoff && s.latest?.time > cutoff ? s.latest : s)
  const batch = data.shot && !sameShot(data.shot, shots.at(-1)) ? [...shots, data.shot] : shots
  const valid = batch.filter((s) => validShot(s) &&
    s.time > cutoff && s.time > raid.start && s.time <= raid.end).sort((a, b) => a.time - b.time)
  const { groups } = trailGroups(valid, inMap)
  const endpoint = groups.at(-1)?.latest
  const trail = groups.map(({ at, first }) => ({ at, time: first.time }))
  return { endpoint, trail, outside: !endpoint && valid.length > 0 }
}

export function shotPlacement({ x, y, z, q }, { map, floors, region, autoFloor }) {
  return {
    at: [x, z],
    xyz: 'X ' + x + '   Y ' + y + '   Z ' + z,
    floor: autoFloor && floors.length > 1 ? matchFloor(map, floors, x, y, z) : -1,
    heading: headingFromQuaternion(region, q),
  }
}
