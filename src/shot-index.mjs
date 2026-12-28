import { parseShotFile } from '../web/shot-coordinates.js'
import { recentShots } from './raid-shots.mjs'
import { month, keyOf } from './monitor-paths.mjs'
import { lstatSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export function screenshot(name) {
  return parseShotFile(name)?.coords ?? null
}

const image = /\.(png|jpe?g|webp)$/i
const byTime = (a, b) => a.time - b.time || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)

function* shotsThrough(ordered, maxTime) {
  for (const { coords, time, from } of ordered) {
    if (time > maxTime) break
    if (from <= maxTime) yield { ...coords, time }
  }
}

// Retain only filenames for historical images. The ordered list holds possible
// points from this raid so that deleting a point can reveal its predecessor.
export function createShotIndex() {
  const folders = new Map()
  const candidates = new Map()
  let roots, start, locations, ordered

  function remove(file) {
    const old = candidates.get(file)
    if (!old) return
    candidates.delete(file)
    ordered.splice(ordered.indexOf(old), 1)
  }

  function add(path, parsed, stat) {
    const time = stat.mtimeMs
    if (time <= start) return
    const file = keyOf(path)
    const item = {
      file, path, time, from: parsed.from, coords: parsed.coords,
      ino: stat.ino, birth: stat.birthtimeMs, change: stat.ctimeMs, size: stat.size,
    }
    candidates.set(file, item)
    if (!ordered) return
    let i = ordered.length
    while (i && byTime(item, ordered[i - 1]) < 0) i--
    ordered.splice(i, 0, item)
  }

  function visit(folder, root) {
    let entries
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch (err) {
      if (folder === root.dir) root.error = err.code === 'ENOENT' ? 'missing' : 'unreadable'
      return
    }
    const key = keyOf(folder)
    if (!folders.has(key)) folders.set(key, [])
    folders.get(key).push(root)
    for (const entry of entries) {
      if (folder === root.dir && entry.isDirectory() && month.test(entry.name)) {
        visit(join(folder, entry.name), root)
        continue
      }
      if (!entry.isFile() || !image.test(entry.name)) continue
      const path = join(folder, entry.name)
      const file = keyOf(path)
      root.images.add(file)
      const parsed = parseShotFile(entry.name)
      if (!parsed) continue
      root.coordinates.add(file)
      if (parsed.until <= start || candidates.has(file)) continue
      try {
        const stat = lstatSync(path)
        if (stat.isFile()) add(path, parsed, stat)
      } catch {}
    }
  }

  function update(path) {
    const parents = folders.get(keyOf(dirname(path)))
    if (!parents || month.test(basename(path))) return false
    if (!image.test(path)) return true
    let stat
    try {
      if (parents.some((root) => keyOf(root.dir) !== keyOf(dirname(path))) &&
          !lstatSync(dirname(path)).isDirectory()) return false
      stat = lstatSync(path, { throwIfNoEntry: false })
    } catch {
      return false
    }
    const file = keyOf(path)
    remove(file)
    const parsed = stat?.isFile() && parseShotFile(basename(path))
    for (const root of parents) {
      if (stat?.isFile()) root.images.add(file)
      else root.images.delete(file)
      if (parsed) root.coordinates.add(file)
      else root.coordinates.delete(file)
    }
    if (parsed && parsed.until > start) add(path, parsed, stat)
    return true
  }

  return (paths, minTime, maxTime, changed = null, map, cleanupSince) => {
    const nextRoots = paths.join('\0')
    if (roots !== nextRoots || minTime !== start || !changed || !changed.every(update)) {
      folders.clear()
      candidates.clear()
      ordered = null
      start = minTime
      roots = nextRoots
      locations = paths.map((path) => {
        const root = { path, dir: resolve(path), images: new Set(), coordinates: new Set() }
        visit(root.dir, root)
        return root
      })
      ordered = [...candidates.values()].sort(byTime)
    }
    const shotFolders = locations.map(({ path, images, coordinates, error }) => ({
      path, state: error || (coordinates.size ? 'coordinates' : images.size ? 'plain' : 'empty'),
    }))
    const result = { ...recentShots(shotsThrough(ordered, maxTime), map), shotFolders }
    // The visible trail drops duplicates and older points. Reuse the full index
    // for the private, main-process-only list after a confirmed raid end.
    if (cleanupSince) result.cleanupFiles = ordered.filter((item) => item.birth > cleanupSince).map(item => ({ ...item }))
    return result
  }
}

export function scanScreenshots(paths, minTime = -Infinity, maxTime = Infinity) {
  return createShotIndex()(paths, minTime, maxTime)
}
