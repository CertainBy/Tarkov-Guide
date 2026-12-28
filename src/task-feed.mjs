import { createHash } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { writeAtomicSync } from './data-dir.mjs'
import { canonicalTaskId } from '../web/core.js'
import { buildTaskCatalog, catalogSources, serializeCatalog, validateCatalog } from './task-catalog.mjs'
import { catalogPreview } from './task-preview.mjs'

export { buildTaskCatalog, taskGuideFieldErrors } from './task-catalog.mjs'

// Tarkov.dev does not publish a season version in these tables. Identify the
// actual content so identical offline and online snapshots share a version.
function versionOf({ tasks, items }) {
  return 'PvE ' + createHash('sha256').update(serializeCatalog({ tasks, items })).digest('hex').slice(0, 10)
}

export function taskFeed({ bundleTasks, bundleItems, cache, appVersion = '', mapKeys, request = fetch, now = Date.now }) {
  let bundled, bundleHash, saved, pending
  let generation = 0
  let lastFetch = 0

  function load() {
    if (saved) return
    const rawTasks = readFileSync(bundleTasks)
    const rawItems = readFileSync(bundleItems)
    bundleHash = createHash('sha256').update(rawTasks).update('\0').update(rawItems).digest('hex')
    bundled = { tasks: JSON.parse(rawTasks), items: JSON.parse(rawItems) }
    bundled.version = versionOf(bundled)
    saved = { ...bundled, source: 'bundle', updatedAt: null, revision: 1 }
    try {
      const cached = JSON.parse(readFileSync(cache, 'utf8'))
      if (cached?.format !== 1 || !Number.isFinite(cached.asOf) || cached.bundleHash !== bundleHash) return
      for (const task of cached.tasks) {
        task.id = canonicalTaskId(task.id)
        task.needs = task.needs.map(canonicalTaskId)
      }
      validateCatalog(cached, { mapKeys, bundled })
      saved = { tasks: cached.tasks, items: cached.items, version: versionOf(cached),
        source: 'cache', updatedAt: cached.asOf, revision: 1 }
    } catch {
      // An absent, unreadable or invalid cache never prevents offline startup.
    }
  }

  function current() {
    load()
    return structuredClone(saved)
  }

  function checkGeneration(startGen) {
    if (generation !== startGen) {
      throw Object.assign(Error('已恢复内置任务目录'), { code: 'RESET_SUPERSEDED' })
    }
  }

  async function download(job) {
    load()
    const sources = await Promise.all(catalogSources.map(async (key) => {
      const response = await request('https://json.tarkov.dev/pve/' + key, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) throw Error(`无法下载任务数据 · ${key}`)
      const json = await response.json()
      if (!json?.data) throw Error(`任务数据无效 · ${key}`)
      return [key, json]
    }))
    const rawMap = Object.fromEntries(sources)
    const next = buildTaskCatalog(rawMap, { mapKeys, requireTitles: true })
    validateCatalog(next, { mapKeys, bundled, previous: saved })
    checkGeneration(job.generation)
    const version = versionOf(next)
    if (job.confirm) {
      const accepted = await job.confirm(catalogPreview(saved, { ...next, version }))
      checkGeneration(job.generation)
      if (accepted !== true) throw Object.assign(Error('已取消任务资料更新'), { code: 'UPDATE_CANCELLED' })
    }
    const asOf = now()
    const payload = { format: 1, asOf, appVersion, bundleHash, ...next }
    writeAtomicSync(cache, serializeCatalog(payload))
    saved = { ...next, version, source: 'cache', updatedAt: asOf, revision: saved.revision + 1 }
    lastFetch = now()
    return current()
  }

  function update({ force = false, confirm } = {}) {
    if (pending) {
      // A manual refresh joining the startup download still needs a decision.
      pending.confirm ??= confirm
      return pending.promise
    }
    if (!force && !confirm && lastFetch > 0 && now() - lastFetch < 60000) return Promise.resolve(current())
    lastFetch = 0
    const job = { generation, confirm }
    pending = job
    job.promise = download(job).finally(() => {
      // A reset may already have started another download.
      if (pending === job) pending = null
    })
    return job.promise
  }

  function reset() {
    load()
    try {
      unlinkSync(cache)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    generation++
    pending = null
    lastFetch = 0
    saved = { ...bundled, source: 'bundle', updatedAt: null, revision: saved.revision + 1 }
    return current()
  }

  function shouldAutoUpdate(maxAgeMs = 86400000) {
    const { updatedAt } = current()
    return updatedAt === null || now() - updatedAt >= maxAgeMs
  }

  return { current, update, reset, shouldAutoUpdate }
}
