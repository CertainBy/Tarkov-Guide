import { existsSync, readFileSync, renameSync } from 'node:fs'
import fs from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { localStamp } from '../web/core.js'
import { commitAtomicSync, writeAtomicSync } from './data-dir.mjs'
import { hasLegacyFields, readProgress } from './progress.mjs'

export { formatBackupPayload, sanitizeState, validateBackupPayload } from './progress.mjs'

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
      latest = readProgress(parsed)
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
    latest = readProgress(nextState)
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
    const candidate = readProgress(nextState)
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
