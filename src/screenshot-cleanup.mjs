import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { geometry, withinMap } from '../web/core.js'
import { activeRaid } from '../web/raid.js'
import maps from '../web/maps.json' with { type: 'json' }
import { nativeShotFile } from '../web/shot-coordinates.js'
import { keyOf, month } from './monitor-paths.mjs'

function eligible({ path, time, birth }, roots, start, end, region) {
  if (process.platform === 'win32' && !/^[a-z]:\\/i.test(path)) return false
  if (!(birth > start && time > start && birth <= end && time <= end)) return false
  const parent = dirname(path)
  if (!roots.has(keyOf(parent)) &&
      !(month.test(basename(parent)) && roots.has(keyOf(dirname(parent))))) return false
  const shot = nativeShotFile(basename(path))
  return shot && shot.from <= time && time < shot.until &&
    withinMap(region, [shot.coords.x, shot.coords.z])
}

// The renderer has no file deletion IPC. Only a current scanner result may
// supply candidates, and nothing is queued to disk or retried after restart.
export function createScreenshotCleanup({ trashItem, enabled = false, now = Date.now }) {
  let since = enabled ? now() : 0
  let generation = 0, handled, report

  function reset() {
    generation++
    since = enabled ? now() : 0
    handled = report = undefined
  }

  async function recycle(files, end, token) {
    let moved = 0, failed = 0
    for (const { path, birth, time, ino, change, size } of files) {
      if (generation !== token) return
      try {
        // Reject redirected directories, links and replacements, including
        // files edited between the scan and this individual trash operation.
        if (keyOf(await realpath(path)) !== keyOf(path)) continue
        const stat = await lstat(path)
        if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.ino !== ino ||
            stat.birthtimeMs !== birth || stat.mtimeMs !== time || stat.size !== size ||
            stat.ctimeMs !== change || change > end) continue
        if (generation !== token) return
        await trashItem(path)
        moved++
      } catch (err) {
        if (err.code !== 'ENOENT') failed++
      }
    }
    if (generation === token) {
      report = { moved, failed }
      since = Math.max(since, end)
    }
  }

  function observe(data, files) {
    if (!since) return
    if (report) data.cleanupStatus = report
    if (!files?.length) return
    const raid = activeRaid(data, now())
    if (!raid || !Object.hasOwn(maps, raid.map) || raid.id === handled) return
    const start = Date.parse(data.raid.startedAt?.replace(' ', 'T'))
    const end = Date.parse(data.raid.endedAt?.replace(' ', 'T'))
    if (!(start >= raid.start && end > Math.max(since, start) && end <= now())) return
    const roots = new Set(data.shotFolders.map(({ path }) => keyOf(resolve(path))))
    const region = geometry(raid.map, maps[raid.map])
    const selected = files.filter((item) => eligible(item, roots, Math.max(since, start), end, region))
    if (!selected.length) return
    handled = raid.id
    return recycle(selected, end, generation)
  }

  return {
    observe, reset, since: () => since,
    setEnabled(value) {
      if (enabled === value) return
      enabled = value
      reset()
    },
  }
}
