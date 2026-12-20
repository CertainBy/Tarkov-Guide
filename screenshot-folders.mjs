import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, opendirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

// This is run only when the user clicks the picker. No path is interpolated into PowerShell.
async function pickWindowsFolder(initial) {
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.Application]::EnableVisualStyles()
    $dialog = [Windows.Forms.FolderBrowserDialog]::new()
    $owner = [Windows.Forms.Form]::new()
    try {
      $owner.ShowInTaskbar = $false
      $owner.Opacity = 0
      $owner.TopMost = $true
      $owner.Show()
      $dialog.Description = '选择塔科夫截图文件夹'
      $dialog.ShowNewFolderButton = $false
      $dialog.SelectedPath = $env:EFT_PICKER_START
      if ($dialog.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
      }
    } finally {
      $dialog.Dispose()
      $owner.Dispose()
    }
  `
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
    {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 180000,
      env: { ...process.env, EFT_PICKER_START: initial },
    },
  )
  return stdout.trim()
}

export class FolderError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function validateFolder(value) {
  const path = typeof value === 'string' ? value.trim().replace(/^"(.*)"$/, '$1') : ''
  if (
    !isAbsolute(path) ||
    /[\0\r\n]/.test(path) ||
    /^[\\/]{2}/.test(path) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))
  )
    throw new FolderError('请填写本机文件夹的完整路径。')
  try {
    opendirSync(path).closeSync()
  } catch {
    throw new FolderError('找不到这个文件夹或无法读取，请核对路径和访问权限。')
  }
  return resolve(path)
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

export function screenshotFolders({
  config,
  defaults,
  override,
  picker = process.platform === 'win32' ? pickWindowsFolder : null,
}) {
  let custom = override || !existsSync(config) ? '' : readFileSync(config, 'utf8').trim()
  let pending = false
  const [primary, ...alternates] = distinct(defaults)

  function current() {
    const shots = override
      ? [custom || override]
      : distinct([custom, primary, ...alternates.filter(existsSync)])
    return { shots, shotConfig: { custom, temporary: !!override, canPick: !!picker } }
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
        mkdirSync(dirname(config), { recursive: true })
        writeFileSync(config + '.part', next, 'utf8')
        renameSync(config + '.part', config)
      } catch {
        throw new FolderError('无法保存目录设置，请检查向导的 .local 文件夹权限。', 500)
      }
    }
    custom = next
    return { cancelled: false }
  }
  return { current, change }
}
