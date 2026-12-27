import { app, BrowserWindow, dialog } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { writeAtomicSync } from '../src/data-dir.mjs'
import { formatBackupPayload, validateBackupPayload } from '../src/progress.mjs'
import { localStamp } from '../web/core.js'

const filters = [{ name: 'JSON 备份文件', extensions: ['json'] }]
const maxBytes = 16 * 1024 * 1024
const failure = (error) => ({ cancelled: false, ok: false, error })
const tooLarge = '备份文件过大，请选择本工具导出的 JSON 文件。'

function isInternalFile(path, paths) {
  const target = resolve(path).toLowerCase()
  const protects = (file, suffix) => {
    const name = resolve(file).toLowerCase()
    return target === name || target.startsWith(name + suffix)
  }
  return [paths.icons, paths.taskGuides].some((dir) => protects(dir, sep)) ||
    [paths.state, paths.window, paths.prices, paths.tasks, paths.screenshots, paths.logs]
      .some((file) => protects(file, '.'))
}

async function chooseBackup(event) {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: '导入进度备份', properties: ['openFile'], filters,
  })
  if (!result.canceled && result.filePaths[0]) return { path: result.filePaths[0] }
}

async function exportPath(event, defaultName) {
  const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    title: '导出进度备份', defaultPath: join(app.getPath('documents'), defaultName), filters,
  })
  return result.canceled ? '' : result.filePath
}

export function registerBackupIpc(handle, { paths, mapKeys, testHooks }) {
  handle('guide:backup-export', async (event, state) => {
    const name = 'Tarkov-Guide-' + localStamp().slice(0, 10) + '.json'
    const path = testHooks?.exportBackupPath ? await testHooks.exportBackupPath(name) : await exportPath(event, name)
    if (!path) return { ok: true, cancelled: true }
    if (isInternalFile(path, paths)) return failure('不能直接覆盖程序内部数据文件，请选择其他备份文件名或目录。')
    try {
      const payload = formatBackupPayload(state)
      validateBackupPayload(payload, { mapKeys })
      writeAtomicSync(path, JSON.stringify(payload, null, 2))
      return { ok: true, cancelled: false, path }
    } catch (err) {
      return failure(err?.message || '导出备份失败。')
    }
  })
  handle('guide:backup-import', async (event) => {
    const selection = testHooks?.importBackup ? await testHooks.importBackup() : await chooseBackup(event)
    if (!selection || selection.cancelled) return { cancelled: true }
    let text = selection.text
    if (typeof text !== 'string') {
      try {
        const info = await stat(selection.path)
        if (!info.isFile() || info.size > maxBytes) return failure(tooLarge)
        text = await readFile(selection.path, 'utf8')
      } catch {
        return failure('无法读取备份文件，请检查路径与权限。')
      }
    }
    if (Buffer.byteLength(text, 'utf8') > maxBytes) return failure(tooLarge)
    try {
      const state = validateBackupPayload(JSON.parse(text), { mapKeys })
      return { cancelled: false, ok: true, state }
    } catch {
      return failure('备份无效，请选择本工具导出的 JSON 文件。')
    }
  })
}
