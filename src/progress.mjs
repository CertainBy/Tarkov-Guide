import { canonicalTaskId, mapKeys as logMaps, statusOf } from '../web/core.js'

const localMaps = new Set(Object.values(logMaps))

function plainObject(value) {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const VALID_STATUSES = new Set(['idle', 'active', 'done', 'failed'])
const validId = (id) => typeof id === 'string' && /^(?:manual-)?[a-f0-9-]+$/.test(canonicalTaskId(id))
const VALID_STAMP = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d:\d\d(?:\.\d+)?Z?)?$/

export function sanitizeState(state) {
  if (!plainObject(state)) return state
  const clean = structuredClone(state)
  delete clean.hideout
  delete clean.learned
  if (plainObject(clean.manual)) {
    for (const entry of Object.values(clean.manual)) {
      if (plainObject(entry)) delete entry.held
    }
  }
  return clean
}

export function hasLegacyFields(state) {
  if (Object.hasOwn(state, 'hideout') || Object.hasOwn(state, 'learned')) return true
  if (!plainObject(state.manual)) return false
  return Object.values(state.manual).some((entry) => plainObject(entry) && Object.hasOwn(entry, 'held'))
}

export function formatBackupPayload(state) {
  return { format: 1, state: sanitizeState(state) }
}

// Local archives can predate individual fields. Validate supplied values without
// adding defaults to the stored snapshot. Version 1 backups require the full shape.
export function readProgress(input, { maps = localMaps, partial = true } = {}) {
  if (!plainObject(input)) throw Error('进度无效')
  const state = partial ? { custom: [], pins: [], manual: {}, log: {}, layers: {}, ...input } : input
  if (
    !Array.isArray(state.custom) ||
    !Array.isArray(state.pins) ||
    !plainObject(state.log) ||
    !plainObject(state.manual) ||
    !plainObject(state.layers)
  )
    throw Error()
  if (state.since !== undefined && (typeof state.since !== 'string' || !VALID_STAMP.test(state.since)))
    throw Error()
  if (state.map !== undefined && (typeof state.map !== 'string' || !maps.has(state.map))) throw Error()
  if (state.follow !== undefined && typeof state.follow !== 'boolean') throw Error()
  for (const pin of state.pins) {
    if (!validId(pin)) throw Error()
  }
  for (const enabled of Object.values(state.layers)) {
    if (typeof enabled !== 'boolean') throw Error()
  }
  for (const task of state.custom) {
    if (
      !plainObject(task) ||
      typeof task.id !== 'string' ||
      !/^manual-[a-f0-9-]+$/.test(task.id) ||
      task.custom !== true ||
      typeof task.name !== 'string' ||
      (task.trader !== undefined && typeof task.trader !== 'string') ||
      (task.en !== undefined && typeof task.en !== 'string') ||
      (task.level !== undefined && (!Number.isSafeInteger(task.level) || task.level < 0)) ||
      (task.needs !== undefined &&
        (!Array.isArray(task.needs) || !task.needs.every(validId))) ||
      !Array.isArray(task.goals) ||
      task.goals.some(
        (g) =>
          !plainObject(g) ||
          typeof g.id !== 'string' ||
          typeof g.name !== 'string' ||
          g.n !== 1 ||
          !Array.isArray(g.points) ||
          g.points.length,
      ) ||
      !Array.isArray(task.maps) ||
      task.maps.some((key) => typeof key !== 'string' || !maps.has(key))
    )
      throw Error()
  }
  for (const [id, entry] of Object.entries(state.log)) {
    if (
      !validId(id) ||
      !plainObject(entry) ||
      !VALID_STATUSES.has(entry.status) ||
      (entry.stamp !== undefined && (typeof entry.stamp !== 'string' || !VALID_STAMP.test(entry.stamp))) ||
      !VALID_STATUSES.has(statusOf(state, id))
    )
      throw Error()
  }
  for (const [id, entry] of Object.entries(state.manual)) {
    if (
      !validId(id) ||
      !plainObject(entry) ||
      (entry.status !== undefined && !VALID_STATUSES.has(entry.status)) ||
      (entry.at !== undefined && (typeof entry.at !== 'string' || !VALID_STAMP.test(entry.at))) ||
      (entry.note !== undefined && typeof entry.note !== 'string') ||
      // Keep choice IDs from newer catalogs readable even if this build lacks the label.
      (entry.choice !== undefined && (typeof entry.choice !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.choice))) ||
      !VALID_STATUSES.has(statusOf(state, id))
    )
      throw Error()
    if (entry.ticks !== undefined) {
      if (!plainObject(entry.ticks)) throw Error()
      for (const count of Object.values(entry.ticks)) {
        if (!Number.isSafeInteger(count) || count < 0) throw Error()
      }
    }
  }
  const clean = sanitizeState(input)
  for (const entries of [clean.manual, clean.log]) {
    for (const rawId of Object.keys(entries ?? {})) {
      const id = canonicalTaskId(rawId)
      if (rawId === id) continue
      // Older monitors could save the same template twice under different
      // casing. Logs have a chronological winner. Manual notes may not.
      const incoming = entries[rawId]
      const current = entries[id]
      if (current && entries === clean.manual) throw Error('任务编号重复')
      if (!current || (incoming.stamp ?? '') > (current.stamp ?? '')) entries[id] = incoming
      delete entries[rawId]
    }
  }
  if (clean.pins) clean.pins = [...new Set(clean.pins.map(canonicalTaskId))]
  for (const task of clean.custom ?? []) {
    if (task.needs) task.needs = task.needs.map(canonicalTaskId)
  }
  if (plainObject(clean.locate)) {
    clean.locate = Object.fromEntries(
      ['heading', 'trail', 'autoFloor']
        .filter((key) => typeof clean.locate[key] === 'boolean')
        .map((key) => [key, clean.locate[key]]),
    )
  } else delete clean.locate
  return clean
}

export function validateBackupPayload(data, { mapKeys } = {}) {
  try {
    if (data?.format !== 1) throw Error()
    const maps = mapKeys instanceof Set ? mapKeys : new Set(Array.isArray(mapKeys) ? mapKeys : Object.keys(mapKeys ?? {}))
    return readProgress(data.state, { maps, partial: false })
  } catch {
    throw Error('备份无效')
  }
}
