import { Worker } from 'node:worker_threads'
import { monitor } from './guide-monitor.mjs'
import { selectedScreenshots } from './screenshot-folders.mjs'
import { watchHub } from './watch-hub.mjs'

// Both the worker and the fallback own their watchers and index. A single
// configuration snapshot identifies all paths for the duration of one scan.
export function createScanRuntime(onChange) {
  let sources, hub
  const logDirectories = {
    current: () => sources.logs,
    watchPath: () => sources.logs.logs,
  }
  const directories = {
    current: () => selectedScreenshots(sources.shots),
    watchPaths: () => [...sources.shots.required, ...sources.shots.optional],
  }
  const scan = monitor({ logDirectories, directories })
  return {
    run({ options, reconcileOnly, changes }) {
      sources = options
      if (sources.watch && !hub) hub = watchHub({ logDirectories, directories, onChange })
      if (!changes || reconcileOnly) hub?.reconcile()
      const data = reconcileOnly ? null : scan(changes, sources.cleanupSince)
      return { data, paths: hub?.activePaths() ?? [] }
    },
    close: () => hub?.close(),
  }
}

export function createDesktopMonitor({ logDirectories, directories, onChange, watch = true, cleanup }) {
  const requests = new Map()
  let worker, fallback, nextId = 0, closed = false, paths = []

  function finish(id, result) {
    const request = requests.get(id)
    if (!request) return
    requests.delete(id)
    if (result.error) request.reject(Error(result.error))
    else {
      paths = result.paths
      request.resolve(result.data)
    }
  }

  function runLocal(id, message) {
    try {
      finish(id, fallback.run(message))
    } catch (error) {
      finish(id, { error: error.message })
    }
  }

  function recover() {
    if (closed || fallback) return
    console.warn('后台扫描线程不可用，改为本机完整扫描。')
    fallback = createScanRuntime(onChange)
    worker = null
    for (const [id, request] of requests) runLocal(id, { ...request.message, changes: null })
  }

  try {
    worker = new Worker(new URL('./monitor-worker.mjs', import.meta.url))
    worker.on('message', (message) => {
      if (closed || !worker) return
      if (message.kind) onChange(message.kind, message.paths)
      else finish(message.id, message)
    })
    worker.on('error', recover)
    worker.on('exit', recover)
  } catch {
    recover()
  }

  function request(changes, reconcileOnly = false) {
    if (closed) return Promise.resolve(null)
    const id = ++nextId
    const options = { logs: logDirectories.current(), shots: directories.selection(), watch, cleanupSince: cleanup?.since() }
    const message = { id, options, changes, reconcileOnly }
    const { promise, resolve, reject } = Promise.withResolvers()
    requests.set(id, { message, resolve, reject })
    if (worker) worker.postMessage(message)
    else runLocal(id, { ...message, changes: null })
    return promise
  }

  return {
    scan: request,
    reconcile: () => request(null, true),
    activePaths: () => [...paths],
    threaded: () => Boolean(worker) && !closed,
    async close() {
      if (closed) return
      closed = true
      for (const pending of requests.values()) pending.resolve(null)
      requests.clear()
      paths = []
      fallback?.close()
      await worker?.terminate()
    },
  }
}
