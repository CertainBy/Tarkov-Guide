import { existsSync, opendirSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { writeAtomicSync } from './data-dir.mjs'
import { resolveLogFolderPath } from './guide-monitor.mjs'
import { keyOf } from './monitor-paths.mjs'

export class FolderError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function validatePathSyntax(value) {
  if (typeof value !== 'string' || /[\0\r\n]/.test(value)) return null
  const path = value.trim().replace(/^"(.*)"$/, '$1')
  if (
    !path ||
    !isAbsolute(path) ||
    /^[\\/]{2}/.test(path) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))
  )
    return null
  return resolve(path)
}

function validateFolder(value) {
  const path = validatePathSyntax(value)
  if (!path) throw new FolderError('请填写本机文件夹的完整路径。')
  try {
    opendirSync(path).closeSync()
  } catch {
    throw new FolderError('找不到这个文件夹或无法读取，请核对路径和访问权限。')
  }
  return path
}

function distinct(paths) {
  const found = new Set()
  return paths.filter(Boolean).filter((path) => {
    const id = keyOf(resolve(path))
    if (found.has(id)) return false
    found.add(id)
    return true
  })
}

function loadSavedCustom(config, override) {
  if (override || !config) return ''
  try {
    if (!existsSync(config)) return ''
    const raw = readFileSync(config, 'utf8').trim()
    if (!raw) return ''
    // Reject hand-edited UNC/relative/invalid paths before they ever reach periodic scanning.
    return validatePathSyntax(raw) || ''
  } catch {
    return ''
  }
}

function folderSetting({ config, override, picker, initialPath, invalidAction, resolveSelection }) {
  let custom = loadSavedCustom(config, override)
  let pending = false

  async function change({ action, path } = {}) {
    if (pending) throw new FolderError('已有文件夹选择窗口，请先完成或取消选择。', 409)
    if (action === 'pick') {
      if (!picker) throw new FolderError('无法打开选择窗口，请直接输入路径。')
      pending = true
      try {
        path = await picker(initialPath())
      } catch {
        throw new FolderError('无法打开选择窗口或等待超时，请直接输入路径。', 503)
      } finally {
        pending = false
      }
      if (!path) return { cancelled: true }
    } else if (action !== 'save' && action !== 'reset') {
      throw new FolderError(invalidAction)
    }
    const selected = action === 'reset' ? '' : validateFolder(path)
    const { next, result } = resolveSelection(selected)
    // Explicit environment overrides only apply to this session.
    if (!override) {
      try {
        writeAtomicSync(config, next)
      } catch {
        throw new FolderError('无法保存目录设置，请检查向导的数据目录写入权限。', 500)
      }
    }
    custom = next
    return { cancelled: false, ...result }
  }
  return { change, get custom() { return custom } }
}

export function selectedScreenshots({ required, optional, shotConfig }) {
  return { shots: [...required, ...optional.filter(existsSync)], shotConfig }
}

export function screenshotFolders({ config, defaults = [], override, picker = null }) {
  const setting = folderSetting({
    config, override, picker,
    initialPath: () => current().shots.find(existsSync) || '',
    invalidAction: '请选择文件夹或恢复默认目录。',
    resolveSelection: (next) => ({ next }),
  })
  const [primary, ...alternates] = distinct(defaults)

  function selection() {
    const { custom } = setting
    const required = override ? [custom || override] : distinct([custom, primary])
    const optional = override ? [] : distinct([...required, ...alternates]).slice(required.length)
    return { required, optional, shotConfig: { custom, temporary: !!override, canPick: !!picker } }
  }

  function current() {
    return selectedScreenshots(selection())
  }

  function watchPaths() {
    const { required, optional } = selection()
    return [...required, ...optional]
  }

  return { current, selection, watchPaths, change: setting.change }
}

export function logFolders({ config, defaultLog = '', override, picker = null }) {
  const setting = folderSetting({
    config, override, picker,
    initialPath() {
      const { logs } = current()
      return logs && existsSync(logs) ? logs : ''
    },
    invalidAction: '请选择日志文件夹或恢复自动检测。',
    resolveSelection(selected) {
      const resolved = selected ? resolveLogFolderPath(selected) : null
      const next = !resolved ? '' : resolved.pendingCreation ? resolved.path : validateFolder(resolved.path)
      const result = {
        path: next || override || defaultLog,
        autoResolved: Boolean(resolved?.autoResolved),
        pendingCreation: Boolean(resolved?.pendingCreation),
      }
      return { next, result }
    },
  })

  function current() {
    const { custom } = setting
    const logs = override ? custom || override : custom || defaultLog
    return {
      logs,
      logConfig: {
        custom,
        detected: defaultLog,
        temporary: !!override,
        canPick: !!picker,
      },
    }
  }

  function watchPath() {
    return current().logs
  }

  return { current, watchPath, change: setting.change }
}
