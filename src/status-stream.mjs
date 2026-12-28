import { overlayStatus } from './overlay-data.mjs'

// The scanner may finish after a newer request or a directory change. Only a
// current result may advance either window, including a late overlay bootstrap.
export function createStatusStream({ scan, sendMain, sendOverlay, cleanup }) {
  let seq = 0, generation = 0
  let current = null, pending = null, timer
  let closed = false

  function collect(reason, notifyMain, changes) {
    if (closed) return Promise.resolve(null)
    const id = ++seq
    const source = generation
    async function run() {
      const data = await scan(changes)
      if (source !== generation || closed) return null
      if (id !== seq) return pending ?? current
      if (!data) return null
      const { cleanupFiles } = data
      delete data.cleanupFiles
      cleanup?.observe(data, cleanupFiles)
      current = { seq: id, data, reason }
      if (notifyMain) sendMain(current)
      sendOverlay(overlayStatus(current))
      return current
    }
    pending = run().finally(() => {
      if (source === generation && seq === id) pending = null
    })
    return pending
  }

  function invalidate() {
    generation++
    cleanup?.reset()
    current = pending = null
  }

  async function push(reason = 'watch', changes) {
    try {
      await collect(reason, true, changes)
    } catch {
      // Transient read failures are retried by the next event or full poll.
    }
  }

  return {
    read: () => collect('request', false),
    async overlayStatus() {
      try {
        if (pending) await pending
        else if (!current) await collect('overlay-boot', true)
      } catch {}
      return current && overlayStatus(current)
    },
    push,
    invalidate,
    start() {
      if (!timer && !closed) timer = setInterval(() => void push('poll'), 5000)
    },
    close() {
      closed = true
      clearInterval(timer)
      invalidate()
    },
  }
}
