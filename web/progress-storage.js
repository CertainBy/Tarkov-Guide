import { localStamp } from './core.js'

const defaultLocate = () => ({ heading: true, trail: true, autoFloor: true })
const defaults = () => ({
  manual: {},
  log: {},
  pins: [],
  custom: [],
  layers: { labels: true, exits: true, danger: true, tasks: true, switches: false },
  locate: defaultLocate(),
  follow: true,
})

function restore(input) {
  const base = defaults()
  return {
    ...base,
    ...input,
    layers: { ...base.layers, ...input?.layers },
    locate: { ...base.locate, ...input?.locate },
  }
}

export function createProgressStorage({
  bridge, initial, readError, setSaveError, appAlert, appConfirm, toast, pauseSync, resumeSync,
}) {
  const state = restore(initial)
  let saveSeq = 0
  let replacing = false

  function save() {
    if (replacing || readError) return
    const seq = ++saveSeq
    void bridge
      .saveState(state)
      .then((res) => {
        if (seq !== saveSeq) return
        if (res && res.ok === false) setSaveError(res.error || '本地存档保存失败。')
        else setSaveError('')
      })
      .catch((err) => {
        if (seq !== saveSeq) return
        setSaveError(err?.message || '本地存档保存失败。')
      })
  }

  // An import or reset becomes visible only after the main process commits it.
  // Ignore old renderer saves until the document is replaced.
  async function replaceState(next, title) {
    if (replacing) return
    replacing = true
    pauseSync()
    const fallback = next ? '写入本地存档失败，原存档未被修改。' : '仍无法读取 state.json，请检查文件占用或权限。'
    try {
      const res = next ? await bridge.saveStateNow(next) : await bridge.reloadState()
      if (!res?.ok) throw new Error(res?.error || fallback)
      saveSeq++
      location.reload()
    } catch (err) {
      replacing = false
      resumeSync()
      await appAlert(err?.message || fallback, { title })
    }
  }

  async function retrySave() {
    if (readError || replacing) return
    try {
      const saved = await bridge.saveState(state)
      if (!saved?.ok) throw Error(saved?.error || '写入本地存档失败。')
      const flushed = await bridge.flushState()
      if (!flushed?.ok) throw Error(flushed?.error || '写入本地存档失败。')
      saveSeq++
      setSaveError('')
      toast('本地存档已保存')
    } catch (err) {
      setSaveError(err?.message || '写入本地存档失败。')
    }
  }

  async function exportBackup() {
    try {
      const res = await bridge.exportBackup(state)
      if (res?.cancelled) return
      if (!res?.ok) throw Error(res?.error)
      toast('已导出备份文件')
    } catch (err) {
      await appAlert(err?.message || '导出备份失败，请检查目标目录写入权限。', { title: '导出失败' })
    }
  }

  async function importBackup() {
    let res
    try {
      res = await bridge.importBackup()
    } catch {}
    if (res?.cancelled) return
    if (!res?.ok) {
      await appAlert(res?.error || '备份无效，请选择本工具导出的 JSON 文件。', { title: '备份无效' })
      return
    }
    const ok = await appConfirm('用此备份覆盖当前本机进度？', {
      title: '确认导入备份',
      confirmText: '覆盖并恢复',
    })
    if (ok) await replaceState(restore(res.state), '导入失败')
  }

  async function reset() {
    const ok = await appConfirm(
      '从现在开始记录？这将清除本机保存的进度、笔记和自建任务，并忽略此刻之前的日志。建议先导出备份。',
      { title: '从新档开始记录', confirmText: '确认重置', danger: true },
    )
    if (ok) await replaceState({ ...defaults(), since: localStamp() }, '重置失败')
  }

  const actions = {
    'reload-state': () => replaceState(null, '读取失败'),
    'retry-save': retrySave,
    export: exportBackup,
    import: importBackup,
    reset,
  }
  function action(cmd) {
    if (!Object.hasOwn(actions, cmd)) return false
    if (!replacing) void actions[cmd]()
    return true
  }

  return { state, save, action }
}
