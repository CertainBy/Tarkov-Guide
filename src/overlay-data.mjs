import { TRAIL_LIMIT, validShot } from '../web/raid.js'
import { mapKey } from '../web/core.js'
import { recentShots } from './raid-shots.mjs'

const numbers = (value, length) =>
  Array.isArray(value) && value.length === length && value.every(Number.isFinite)
const catalogId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)

export function overlayPrefs(prefs, hotkeys) {
  return {
    overlayOpacity: prefs.overlayOpacity,
    overlayClickThrough: prefs.overlayClickThrough,
    overlayFollowRaid: prefs.overlayFollowRaid,
    overlayHotkey: hotkeys.overlay?.registered ? hotkeys.overlay.hotkey : '',
    overlayLockHotkey: hotkeys.overlayLock?.registered ? hotkeys.overlayLock.hotkey : '',
  }
}

function overlayShot(shot) {
  if (!validShot(shot)) return null
  const { x, y, z, time, q } = shot
  return { x, y, z, time, ...(numbers(q, 4) && { q: [...q] }) }
}

export function overlayStatus({ seq, data }) {
  const raid = data.raid
  const shots = Array.isArray(data.shots) ? data.shots.filter(validShot) : []
  const map = typeof raid?.key === 'string' ? mapKey(raid.key) : undefined
  const track = shots.length > TRAIL_LIMIT
    ? recentShots(shots.sort((a, b) => a.time - b.time), map)
    : { shot: data.shot, shots }
  return {
    seq,
    data: {
      mode: data.mode === 'pve' ? 'pve' : 'other',
      raid: typeof raid?.key === 'string' && typeof raid.stamp === 'string'
        ? { key: raid.key, stamp: raid.stamp } : null,
      shot: overlayShot(track.shot),
      shots: track.shots.map(overlayShot),
    },
  }
}

export function sanitizeOverlayContext(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  let source
  try {
    const encoded = JSON.stringify(snapshot)
    if (encoded.length > 250000) return null
    source = JSON.parse(encoded)
  } catch { return null }
  const clean = {}
  if (typeof source.map === 'string' && /^[a-z0-9-]{1,60}$/.test(source.map)) clean.map = source.map
  if (Number.isInteger(source.floor) && source.floor >= 0 && source.floor < 20) clean.floor = source.floor
  if (source.side === 'pmc' || source.side === 'scav') clean.side = source.side
  if (Number.isInteger(source.focusExit) && source.focusExit >= -1 && source.focusExit < 1000) clean.focusExit = source.focusExit
  if (numbers(source.focusAt, 2)) clean.focusAt = source.focusAt
  if (Number.isFinite(source.focusZoom)) clean.focusZoom = source.focusZoom
  const pos = source.position
  if (pos?.automatic === true) {
    // Only the status stream carries automatic locations, never a stale main-window copy.
    clean.position = { automatic: true }
    delete clean.focusAt
  } else if (numbers(pos?.at, 2)) {
    clean.position = { at: pos.at, automatic: false }
    for (const key of ['name', 'desc', 'xyz']) {
      if (typeof pos[key] === 'string') clean.position[key] = pos[key]
    }
    if (Number.isFinite(pos.heading?.bearing) && Number.isFinite(pos.heading.screenDeg)) {
      clean.position.heading = { bearing: pos.heading.bearing, screenDeg: pos.heading.screenDeg }
    }
  } else clean.position = null
  if (!clean.position?.automatic && Array.isArray(source.trail)) {
    clean.trail = source.trail.filter((p) => numbers(p?.at, 2) && Number.isFinite(p.time))
      .slice(-TRAIL_LIMIT).map(({ at, time }) => ({ at, time }))
  }
  // Guide matching needs only catalog IDs and the 3D point, never URLs or player notes.
  if (Array.isArray(source.quests)) {
    clean.quests = source.quests.filter((p) => numbers(p?.at, 2) &&
      typeof p.map === 'string' && /^[a-z0-9-]{1,60}$/.test(p.map))
      .map(({ map, at, title, info, taskId, goalId, alt }) => ({
        map, at,
        ...(catalogId(taskId) && catalogId(goalId) && {
          taskId, goalId, ...(Number.isFinite(alt) && { alt }),
        }),
        ...(typeof title === 'string' && { title: title.slice(0, 128) }),
        ...(typeof info === 'string' && { info: info.slice(0, 512) }),
      }))
  }
  for (const key of ['layers', 'locate']) {
    if (!source[key] || typeof source[key] !== 'object' || Array.isArray(source[key])) continue
    const allowed = key === 'layers' ? ['labels', 'exits', 'danger', 'tasks', 'switches'] : ['heading', 'trail', 'autoFloor']
    clean[key] = Object.fromEntries(allowed.filter((name) => typeof source[key][name] === 'boolean').map((name) => [name, source[key][name]]))
  }
  return clean
}
