import { existsSync, readFileSync, renameSync } from 'node:fs'
import fs from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { localStamp, statusOf } from '../web/core.js'
import { commitAtomicSync, writeAtomicSync } from './data-dir.mjs'

function plainObject(value) {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const VALID_STATUSES = new Set(['idle', 'active', 'done', 'failed'])
const VALID_ID = /^(?:manual-)?[a-f0-9-]+$/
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

function hasLegacyFields(state) {
  if (Object.hasOwn(state, 'hideout') || Object.hasOwn(state, 'learned')) return true
  if (!plainObject(state.manual)) return false
  return Object.values(state.manual).some((entry) => plainObject(entry) && Object.hasOwn(entry, 'held'))
}

export function formatBackupPayload(state) {
  return { format: 1, state: sanitizeState(state) }
}

export function validateBackupPayload(data, { mapKeys } = {}) {
  try {
    const state = data?.state
    if (
      data?.format !== 1 ||
      !plainObject(state) ||
      !Array.isArray(state.custom) ||
      !Array.isArray(state.pins) ||
      !plainObject(state.log) ||
      !plainObject(state.manual) ||
      !plainObject(state.layers)
    )
      throw Error()
    const maps =
      mapKeys instanceof Set ? mapKeys : new Set(Array.isArray(mapKeys) ? mapKeys : Object.keys(mapKeys ?? {}))
    if (state.since !== undefined && (typeof state.since !== 'string' || !VALID_STAMP.test(state.since)))
      throw Error()
    if (state.map !== undefined && (typeof state.map !== 'string' || !maps.has(state.map))) throw Error()
    if (state.follow !== undefined && typeof state.follow !== 'boolean') throw Error()
    for (const pin of state.pins) {
      if (typeof pin !== 'string' || !VALID_ID.test(pin)) throw Error()
    }
    for (const enabled of Object.values(state.layers)) {
      if (typeof enabled !== 'boolean') throw Error()
    }
    for (const task of state.custom) {
      if (
        !plainObject(task) ||
        typeof task.id !== 'string' ||
        !/^manual-[a-f0-9-]+$/.test(task.id) ||
        !task.custom ||
        typeof task.name !== 'string' ||
        (task.trader !== undefined && typeof task.trader !== 'string') ||
        (task.en !== undefined && typeof task.en !== 'string') ||
        (task.level !== undefined && (!Number.isSafeInteger(task.level) || task.level < 0)) ||
        (task.needs !== undefined &&
          (!Array.isArray(task.needs) || task.needs.some((k) => typeof k !== 'string' || !VALID_ID.test(k)))) ||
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
        !VALID_ID.test(id) ||
        !plainObject(entry) ||
        !VALID_STATUSES.has(entry.status) ||
        (entry.stamp !== undefined && (typeof entry.stamp !== 'string' || !VALID_STAMP.test(entry.stamp))) ||
        !VALID_STATUSES.has(statusOf(state, id))
      )
        throw Error()
    }
    for (const [id, entry] of Object.entries(state.manual)) {
      if (
        !VALID_ID.test(id) ||
        !plainObject(entry) ||
        (entry.status !== undefined && !VALID_STATUSES.has(entry.status)) ||
        (entry.at !== undefined && (typeof entry.at !== 'string' || !VALID_STAMP.test(entry.at))) ||
        (entry.note !== undefined && typeof entry.note !== 'string') ||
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
    const clean = sanitizeState(state)
    if (plainObject(clean.locate)) {
      clean.locate = Object.fromEntries(
        ['heading', 'trail', 'autoFloor']
          .filter((key) => typeof clean.locate[key] === 'boolean')
          .map((key) => [key, clean.locate[key]]),
      )
    } else delete clean.locate
    return clean
  } catch {
    throw Error('备份无效')
  }
}

function quarantine(file) {
  const stamp = localStamp().slice(0, 19).replace(/[-:]/g, '').replace(' ', '-')
  const prefix = file + '.corrupt-' + stamp
  let target = prefix
  for (let i = 1; existsSync(target); i++) target = prefix + '-' + i
  renameSync(file, target)
  return basename(target)
}

export function createStateStore(filePath, { debounceMs = 250 } = {}) {
  let latest = null
  let readError = null
  let generation = 0
  let lastWrittenGeneration = 0
  let dirty = false
  let timer, scheduled
  let queue = Promise.resolve()

  function getLatest() {
    return latest ? structuredClone(latest) : null
  }

  function load() {
    if (dirty) return { state: getLatest(), corruptBackup: null, readError: null }
    latest = null
    readError = null
    let text
    try {
      text = readFileSync(filePath, 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') readError = error.message
      return { state: null, corruptBackup: null, readError }
    }
    let corruptBackup = null
    try {
      const parsed = JSON.parse(text)
      if (!plainObject(parsed)) throw Error()
      latest = sanitizeState(parsed)
      if (hasLegacyFields(parsed)) {
        try {
          writeAtomicSync(filePath, JSON.stringify(latest))
        } catch {
          // A read-only archive is still usable in memory.
        }
      }
    } catch {
      try {
        corruptBackup = quarantine(filePath)
      } catch (error) {
        readError = error.message
      }
    }
    return { state: getLatest(), corruptBackup, readError }
  }

  async function write(gen, snapshot) {
    if (gen < generation || gen <= lastWrittenGeneration) return
    const temp = filePath + '.part.' + gen
    try {
      await fs.mkdir(dirname(filePath), { recursive: true })
      await fs.writeFile(temp, JSON.stringify(snapshot))
      // No await between this check and rename: flushSync() must always win at shutdown.
      if (gen < generation || gen <= lastWrittenGeneration) {
        await fs.unlink(temp)
        return
      }
      commitAtomicSync(temp, filePath)
      lastWrittenGeneration = gen
      dirty = false
    } catch (error) {
      await fs.unlink(temp).catch(() => {})
      if (gen === generation) throw error
    }
  }

  function enqueue() {
    clearTimeout(timer)
    const gen = generation
    const snapshot = latest
    const result = queue.then(() => write(gen, snapshot))
    // A failed commit rejects its caller but does not poison the next attempt.
    queue = result.catch(() => {})
    if (scheduled) {
      result.then(scheduled.resolve, scheduled.reject)
      scheduled = null
    }
    return result
  }

  function record(nextState) {
    if (!plainObject(nextState)) throw Error('进度无效')
    latest = sanitizeState(nextState)
    generation++
    dirty = true
    clearTimeout(timer)
    scheduled?.resolve()
    scheduled = null
  }

  async function save(nextState) {
    if (readError) throw Error(readError)
    record(nextState)
    scheduled = Promise.withResolvers()
    timer = setTimeout(enqueue, debounceMs)
    return scheduled.promise
  }

  // Transactional replace for confirmed import/reset: never mutates latest, dirty, or readError
  // unless the atomic disk commit actually succeeds. Captures request order at call time and
  // rejects explicitly if superseded by any newer save() or flushSync().
  async function saveImmediate(nextState) {
    if (!plainObject(nextState)) throw Error('进度无效')
    const candidate = sanitizeState(nextState)
    const requestGen = generation
    clearTimeout(timer)
    const run = queue.then(async () => {
      if (generation !== requestGen || lastWrittenGeneration > requestGen) {
        throw Error('存档已被更新的操作抢先提交，请重试。')
      }
      const targetGen = requestGen + 1
      const temp = filePath + '.part.tx.' + targetGen
      try {
        await fs.mkdir(dirname(filePath), { recursive: true })
        await fs.writeFile(temp, JSON.stringify(candidate))
        // No await between this check and rename: any newer save/flushSync must always win.
        if (generation !== requestGen || lastWrittenGeneration > requestGen) {
          await fs.unlink(temp)
          throw Error('存档已被更新的操作抢先提交，请重试。')
        }
        commitAtomicSync(temp, filePath)
        latest = candidate
        generation = targetGen
        lastWrittenGeneration = targetGen
        dirty = false
        readError = null
        scheduled?.resolve()
        scheduled = null
      } catch (error) {
        await fs.unlink(temp).catch(() => {})
        if (dirty && scheduled && generation === requestGen) {
          timer = setTimeout(enqueue, debounceMs)
        }
        throw error
      }
    })
    queue = run.catch(() => {})
    await run
  }

  async function flush() {
    while (dirty) await enqueue()
    await queue
  }

  function flushSync() {
    clearTimeout(timer)
    if (!dirty || latest === null) return
    generation++
    try {
      latest = sanitizeState(latest)
      writeAtomicSync(filePath, JSON.stringify(latest), filePath + '.part.' + generation)
      lastWrittenGeneration = generation
      dirty = false
      scheduled?.resolve()
    } catch (error) {
      scheduled?.reject(error)
      throw error
    } finally {
      scheduled = null
    }
  }

  return { load, getLatest, save, saveImmediate, flush, flushSync }
}
