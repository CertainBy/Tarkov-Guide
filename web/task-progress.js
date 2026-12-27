import { countPendingLogChanges, mergeLog } from './core.js'

function syncFeedback(data, mergedCount) {
  if (!data.logsFound) return { text: '未找到游戏日志目录，无法读取任务进度', cls: 'red' }
  if (mergedCount) return { text: '已同步 ' + mergedCount + ' 项任务进度', cls: 'green' }
  if (data.unreadable > 0) return { text: '任务进度已是最新（有 ' + data.unreadable + ' 组日志无法读取）', cls: 'gold' }
  return { text: '任务进度已是最新', cls: 'muted' }
}

// The main process owns the startup allowance across renderer reloads.
// A directory change is a normal observation, never an explicit refresh.
export function createTaskProgress({ initialSynced, markSynced }) {
  let synced = initialSynced
  let pending = 0
  let lastSyncAt = 0

  function observe(state, data, { auto, force = false }) {
    const previous = pending
    if (synced && !auto && !force) {
      pending = countPendingLogChanges(state, data.tasks)
      return { changed: false, pendingChanged: previous !== pending }
    }

    const feedback = force ? syncFeedback(data, countPendingLogChanges(state, data.tasks)) : null
    const changed = mergeLog(state, data.tasks)
    pending = 0
    lastSyncAt = Date.now()
    if (!synced) {
      synced = true
      markSynced()
    }
    return { changed, pendingChanged: previous !== pending, feedback }
  }

  return {
    observe,
    get pending() { return pending },
    get lastSyncAt() { return lastSyncAt },
  }
}
