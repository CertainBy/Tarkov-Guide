export function registerProgressIpc(handle, store) {
  let { corruptBackup, readError } = store.load()
  let reloading = false

  async function save(state, immediate) {
    // Only an explicit import or reset may recover a read-error session.
    if (reloading || (readError && !immediate)) {
      return { ok: false, error: '存档读取受限，已阻止覆写。' }
    }
    try {
      if (immediate) await store.saveImmediate(state)
      else await store.save(state)
      corruptBackup = null
      if (immediate) readError = null
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || '写入 state.json 失败。' }
    }
  }
  handle('guide:state-save', (_event, state) => save(state, false))
  handle('guide:state-save-now', (_event, state) => save(state, true))
  handle('guide:state-flush', async () => {
    try {
      await store.flush()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || '刷新保存 state.json 失败。' }
    }
  })
  handle('guide:state-reload', () => {
    const loaded = store.load()
    corruptBackup = loaded.corruptBackup
    readError = loaded.readError
    if (readError) return { ok: false, error: readError }
    reloading = true
    return { ok: true, corruptBackup }
  })
  return {
    reloading: () => reloading,
    bootstrap() {
      reloading = false
      return { state: store.getLatest(), corruptBackup, readError }
    },
  }
}
