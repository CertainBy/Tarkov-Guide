import { existsSync, opendirSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { writeAtomicSync } from './data-dir.mjs'
import { resolveLogFolderPath } from './guide-monitor.mjs'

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
    const id = process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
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

export function screenshotFolders({ config, defaults = [], override, picker = null }) {
  let custom = loadSavedCustom(config, override)
  let pending = false
  const [primary, ...alternates] = distinct(defaults)

  function current() {
    const shots = override
      ? [custom || override]
      : distinct([custom, primary, ...alternates.filter(existsSync)])
    return { shots, shotConfig: { custom, temporary: !!override, canPick: !!picker } }
  }

  function watchPaths() {
    return override ? [custom || override] : distinct([custom, primary, ...alternates])
  }

  async function change({ action, path } = {}) {
    if (pending) throw new FolderError('已有文件夹选择窗口，请先完成或取消选择。', 409)
    if (action === 'pick') {
      if (!picker) throw new FolderError('无法打开选择窗口，请直接输入路径。')
      pending = true
      try {
        path = await picker(current().shots.find(existsSync) || '')
      } catch {
        throw new FolderError('无法打开选择窗口或等待超时，请直接输入路径。', 503)
      } finally {
        pending = false
      }
      if (!path) return { cancelled: true }
    } else if (action !== 'save' && action !== 'reset') {
      throw new FolderError('请选择文件夹或恢复默认目录。')
    }
    const next = action === 'reset' ? '' : validateFolder(path)
    // An explicit EFT_SHOTS session must never overwrite the user's normal folder.
    if (!override) {
      try {
        writeAtomicSync(config, next)
      } catch {
        throw new FolderError('无法保存目录设置，请检查向导的数据目录写入权限。', 500)
      }
    }
    custom = next
    return { cancelled: false }
  }
  return { current, watchPaths, change }
}

export function logFolders({ config, defaultLog = '', override, picker = null }) {
  let custom = loadSavedCustom(config, override)
  let pending = false

  function current() {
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

  async function change({ action, path } = {}) {
    if (pending) throw new FolderError('已有文件夹选择窗口，请先完成或取消选择。', 409)
    if (action === 'pick') {
      if (!picker) throw new FolderError('无法打开选择窗口，请直接输入路径。')
      pending = true
      try {
        const cur = current().logs
        path = await picker(cur && existsSync(cur) ? cur : '')
      } catch {
        throw new FolderError('无法打开选择窗口或等待超时，请直接输入路径。', 503)
      } finally {
        pending = false
      }
      if (!path) return { cancelled: true }
    } else if (action !== 'save' && action !== 'reset') {
      throw new FolderError('请选择日志文件夹或恢复自动检测。')
    }
    let next = ''
    let autoResolved = false
    let pendingCreation = false
    if (action !== 'reset') {
      const validated = validateFolder(path)
      const resolved = resolveLogFolderPath(validated)
      next = resolved.pendingCreation ? resolved.path : validateFolder(resolved.path)
      autoResolved = resolved.autoResolved
      pendingCreation = Boolean(resolved.pendingCreation)
    }
    // An explicit EFT_LOGS session must never overwrite the user's normal folder.
    if (!override) {
      try {
        writeAtomicSync(config, next)
      } catch {
        throw new FolderError('无法保存目录设置，请检查向导的数据目录写入权限。', 500)
      }
    }
    custom = next
    return { cancelled: false, path: next || current().logs, autoResolved, pendingCreation }
  }

  return { current, watchPath, change }
}
