import fs from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { month, session, keyOf } from './monitor-paths.mjs'

function isDirectory(path) {
  try {
    return fs.statSync(path).isDirectory()
  } catch {
    return false
  }
}

function watchPlan(shots, logs) {
  // Several missing targets can share a parent, which may itself be a configured root.
  const plan = new Map()
  function add(path, rule) {
    const key = keyOf(path)
    if (!plan.has(key)) plan.set(key, { path, rules: [] })
    plan.get(key).rules.push(rule)
  }

  function include(folder, kind, pattern) {
    let path = resolve(folder)
    let missing
    while (!isDirectory(path)) {
      const parent = dirname(path)
      if (parent === path) return
      missing = basename(path)
      path = parent
    }
    if (missing) {
      add(path, { kind, missing })
      return
    }
    add(path, { kind, pattern })
    let children
    try {
      children = fs.readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
        .map((entry) => entry.name)
    } catch {
      return
    }
    // EFT session names begin with log_ followed by the sortable start timestamp.
    if (kind === 'logs') children = children.sort().slice(-2)
    for (const name of children) add(join(path, name), { kind })
  }

  for (const dir of shots) include(dir, 'shots', month)
  if (logs) include(logs, 'logs', session)
  return plan
}

export function watchHub({ logs, logDirectories, directories, onChange, shotMs = 100, logMs = 250, watch = fs.watch }) {
  const active = new Map()
  const timers = new Map()
  const batches = new Map()
  let closed = false

  function debounce(kind, path) {
    if (!path) batches.set(kind, null)
    else {
      if (!batches.has(kind)) batches.set(kind, new Set())
      batches.get(kind)?.add(path)
    }
    clearTimeout(timers.get(kind))
    timers.set(kind, setTimeout(() => {
      timers.delete(kind)
      const paths = batches.get(kind)
      batches.delete(kind)
      if (!closed) onChange(kind, paths ? [...paths] : null)
    }, kind === 'shots' ? shotMs : logMs))
  }

  function changed(entry, filename) {
    const name = filename?.toString() || ''
    let kind
    let rescan = false
    for (const rule of entry.rules) {
      if (rule.missing) {
        if (name && keyOf(name) !== keyOf(rule.missing)) continue
        if (!isDirectory(join(entry.path, rule.missing))) continue
        rescan = true
      } else if (rule.pattern && (!name || rule.pattern.test(name))) {
        rescan = true
      }
      if (kind !== 'shots') kind = rule.kind
    }
    if (rescan) reconcile()
    if (kind) {
      const file = !rescan && name && !/[\\/]/.test(name) && name !== '.' && name !== '..'
      debounce(kind, file ? join(entry.path, name) : null)
    }
  }

  function drop(key, entry) {
    if (active.get(key) !== entry) return
    active.delete(key)
    try {
      entry.watcher?.close()
    } catch {}
  }

  function reconcile() {
    if (closed) return
    const shots = directories?.watchPaths ? directories.watchPaths() : directories?.current()?.shots || []
    const activeLogs = typeof logDirectories?.watchPath === 'function' ? logDirectories.watchPath() : logs
    const plan = watchPlan(shots, activeLogs)
    for (const [key, entry] of active) {
      if (!plan.has(key)) drop(key, entry)
    }
    for (const [key, entry] of plan) {
      const previous = active.get(key)
      if (previous) {
        previous.rules = entry.rules
        continue
      }
      try {
        entry.watcher = watch(entry.path, (_event, filename) => {
          if (!closed && active.get(key) === entry) changed(entry, filename)
        })
        active.set(key, entry)
        entry.watcher.on('error', () => drop(key, entry))
      } catch {
        // Access may change between scanning and opening a directory. Retry next time.
        drop(key, entry)
      }
    }
  }

  function close() {
    closed = true
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    batches.clear()
    for (const [key, entry] of active) drop(key, entry)
  }

  function activePaths() {
    return [...active.values()].map((entry) => entry.path).sort()
  }

  return { reconcile, close, activePaths }
}
