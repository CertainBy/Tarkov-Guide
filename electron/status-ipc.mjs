import { FolderError } from '../src/screenshot-folders.mjs'

export function registerStatusIpc(handle, { statusStream, desktopMonitor, directories, logDirectories }) {
  let initialSync = false
  handle('guide:status', statusStream.read)
  handle('guide:mark-initial-task-sync', () => {
    initialSync = true
    return { ok: true }
  })

  function changeFolder(source, message) {
    return async (_event, payload) => {
      try {
        const result = await source.change(payload)
        if (!result.cancelled) {
          statusStream.invalidate()
          await desktopMonitor.reconcile()
        }
        return { ok: true, ...result }
      } catch (err) {
        if (err instanceof FolderError) return { ok: false, status: err.status, error: err.message }
        return { ok: false, status: 500, error: message }
      }
    }
  }
  handle('guide:screenshot-folder', changeFolder(directories, '无法更新截图目录。'))
  handle('guide:log-folder', changeFolder(logDirectories, '无法更新游戏日志目录。'))

  return {
    synced: () => initialSync,
    reset: () => { initialSync = false },
  }
}
