import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { session, keyOf } from './monitor-paths.mjs'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { mapKey } from '../web/core.js'
import { createShotIndex } from './shot-index.mjs'
export { scanScreenshots, screenshot } from './shot-index.mjs'
import { activeRaid } from '../web/raid.js'

const run = promisify(execFile)

function isReadableDir(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function hasSessionLogs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isDirectory() && session.test(entry.name))
  } catch {
    return false
  }
}

function isReadableFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function resolveLogFolderPath(
  inputPath,
  { isDir = isReadableDir, isFile = isReadableFile, hasLogs = hasSessionLogs } = {},
) {
  const base = resolve(inputPath)
  if (hasLogs(base)) return { path: base, autoResolved: false, pendingCreation: false }
  const subCandidates = [join(base, 'build', 'Logs'), join(base, 'Logs')]
  for (const candidate of subCandidates) {
    if (isDir(candidate) && hasLogs(candidate)) return { path: candidate, autoResolved: true, pendingCreation: false }
  }
  for (const candidate of subCandidates) {
    if (isDir(candidate)) return { path: candidate, autoResolved: true, pendingCreation: false }
  }
  if (isFile(join(base, 'build', 'EscapeFromTarkov.exe'))) {
    return { path: join(base, 'build', 'Logs'), autoResolved: true, pendingCreation: true }
  }
  if (isFile(join(base, 'EscapeFromTarkov.exe'))) {
    return { path: join(base, 'Logs'), autoResolved: true, pendingCreation: true }
  }
  return { path: base, autoResolved: false, pendingCreation: false }
}

export function parseSteamLibraryFolders(vdfText) {
  if (typeof vdfText !== 'string') return []
  const out = []
  for (const match of vdfText.matchAll(/"path"\s+"([^"]+)"/gi)) {
    const raw = match[1].replace(/\\\\/g, '\\').trim()
    if (raw) out.push(raw)
  }
  return out
}

export function resolveLogCandidates({
  envLogs = '',
  registryGameDirs = [],
  bsgRootDir = '',
  steamLibraries = [],
  fallbackDirs = ['C:/Battlestate Games/EFT', 'C:/Battlestate Games/Escape from Tarkov'],
  isDir = isReadableDir,
  hasLogs = hasSessionLogs,
} = {}) {
  if (envLogs && typeof envLogs === 'string' && envLogs.trim()) {
    return resolveLogFolderPath(envLogs.trim(), { isDir, hasLogs }).path
  }
  const roots = [
    ...registryGameDirs,
    bsgRootDir,
    ...steamLibraries.map((lib) => join(lib, 'steamapps', 'common', 'Escape from Tarkov')),
    ...fallbackDirs,
  ].filter((v) => typeof v === 'string' && v.trim())

  const candidates = []
  const seen = new Set()
  const push = (dir) => {
    const normalized = resolve(dir)
    const key = keyOf(normalized)
    if (seen.has(key)) return
    seen.add(key)
    candidates.push(normalized)
  }

  for (const root of roots) {
    const trimmed = root.trim()
    if (/[\\/]logs$/i.test(trimmed)) {
      push(trimmed)
    } else {
      push(join(trimmed, 'build', 'Logs'))
      push(join(trimmed, 'Logs'))
    }
  }

  for (const candidate of candidates) {
    if (isDir(candidate) && hasLogs(candidate)) return candidate
  }
  for (const candidate of candidates) {
    if (isDir(candidate)) return candidate
  }
  return join(registryGameDirs[0] || bsgRootDir || 'C:/Battlestate Games/EFT', 'Logs')
}

function readBsgLauncherRootDir() {
  const appData = process.env.APPDATA
  if (!appData) return ''
  const settingsPath = join(appData, 'Battlestate Games', 'BsgLauncher', 'settings')
  try {
    const parsed = JSON.parse(readFileSync(settingsPath, 'utf8'))
    return typeof parsed?.gameRootDir === 'string' ? parsed.gameRootDir.trim() : ''
  } catch {
    return ''
  }
}

function readSteamLibraries(steamPath) {
  const roots = [steamPath, 'C:/Program Files (x86)/Steam', 'C:/Program Files/Steam'].filter(Boolean)
  const libraries = []
  const seen = new Set()
  const addLib = (dir) => {
    const normalized = resolve(dir)
    const key = keyOf(normalized)
    if (seen.has(key)) return
    seen.add(key)
    libraries.push(normalized)
  }
  for (const root of roots) {
    addLib(root)
    try {
      const vdf = readFileSync(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')
      for (const lib of parseSteamLibraryFolders(vdf)) addLib(lib)
    } catch {}
  }
  return libraries
}

export async function detectGameFoldersAsync() {
  let defaults = {}
  if (process.platform === 'win32') {
    const script = String.raw`
      [Console]::OutputEncoding = [Text.Encoding]::UTF8
      $games = @(Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like 'Escape from Tarkov*' -and $_.DisplayName -notmatch 'Launcher|Arena' -and $_.InstallLocation } |
        ForEach-Object { $_.InstallLocation })
      $steam = (Get-ItemProperty -Path 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
      @{games=$games;steam=$steam;docs=[Environment]::GetFolderPath('MyDocuments')} | ConvertTo-Json -Compress
    `
    try {
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 10000,
      })
      defaults = JSON.parse(stdout.replace(/^\uFEFF/, '')) || {}
    } catch {}
  }
  const registryGameDirs = Array.isArray(defaults.games)
    ? defaults.games
    : typeof defaults.games === 'string' && defaults.games
      ? [defaults.games]
      : []
  const bsgRootDir = process.platform === 'win32' ? readBsgLauncherRootDir() : ''
  const steamLibraries = process.platform === 'win32' ? readSteamLibraries(defaults.steam) : []
  const logOverride = process.env.EFT_LOGS ? resolveLogFolderPath(process.env.EFT_LOGS).path : undefined
  const logs =
    logOverride ||
    resolveLogCandidates({
      registryGameDirs,
      bsgRootDir,
      steamLibraries,
    })
  const docs = [
    defaults.docs,
    join(homedir(), 'Documents'),
    process.env.OneDrive && join(process.env.OneDrive, 'Documents'),
  ]
  return {
    logs,
    logOverride,
    defaults: docs.filter(Boolean).map((d) => join(d, 'Escape from Tarkov', 'Screenshots')),
    override: process.env.EFT_SHOTS || undefined,
  }
}

function sessionFolders(folder) {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && session.test(entry.name))
      .map((entry) => join(folder, entry.name))
      .sort()
  } catch {
    return []
  }
}

function readSession(folder, previous) {
  const app = [], notifications = []
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (/ application(?:_\d+)?\.log$/i.test(entry.name)) app.push(join(folder, entry.name))
    else if (/ (?:push-)?notifications(?:_\d+)?\.log$/i.test(entry.name)) notifications.push(join(folder, entry.name))
  }
  const sig = app.sort().concat(notifications.sort()).map((path) => {
    const { size, mtimeMs, ctimeMs, ino } = statSync(path)
    return [path, size, mtimeMs, ctimeMs, ino].join('\0')
  }).join('\0')
  if (previous?.sig === sig) return previous
  const read = (paths) => paths.map((path) => readFileSync(path, 'utf8')).join('\n')
  return { sig, parsed: parseSession(read(app), read(notifications)) }
}

const sceneLocations = {
  rezerv_base: 'RezervBase',
  city: 'TarkovStreets',
  shopping_mall: 'Interchange',
  factory_day: 'factory4_day',
  factory_night: 'factory4_night',
  sandbox_sl: 'Sandbox_start',
}

export function parseSession(app, notifications) {
  const modes = [],
    locations = [],
    events = []
  let scene, pending, playing
  for (const [, stamp, line] of app.matchAll(/^(\d{4}-\d\d-\d\d [\d:.]+)\|([^\r\n]*)/gm)) {
    const mode = /\bSession mode:\s*(\w+)/i.exec(line)
    if (mode) {
      modes.push([stamp, mode[1].toLowerCase()])
      scene = pending = playing = undefined
      continue
    }
    if (modes.at(-1)?.[1] !== 'pve') continue
    // Profile selection also happens at launch and after cancelled loads. Only
    // accept a return to the profile following a confirmed start in this session.
    if (/(?:^|\|)application\|CompleteSelectedProfile\b/.test(line)) {
      if (playing && stamp > playing.startedAt) playing.endedAt = stamp
      scene = pending = playing = undefined
      continue
    }
    // Local PvE can record only the current map in a Transit line. Never follow its destination.
    const location = /\bLocation:\s*(\w+)/i.exec(line) || /\[Transit\].*?\bLocations:\s*(\w+)/i.exec(line)
    if (location) {
      pending = { stamp, key: location[1] }
      locations.push(pending)
      playing = undefined
      scene = undefined
      continue
    }
    // A preset alone may be a cancelled load. Use it only after the game confirms the start.
    const preset = /\bscene preset path:.*?\brcid:(\w+)\.scenespreset\.asset/i.exec(line)
    if (preset) {
      scene = sceneLocations[preset[1].toLowerCase()] || preset[1]
      pending = playing = undefined
    }
    if (/\bGameStarted\b/i.test(line)) {
      if (scene && mapKey(scene)) {
        pending = { stamp, key: scene }
        locations.push(pending)
      }
      if (pending && /(?:^|\|)application\|GameStarted\b/.test(line)) {
        playing = pending
        playing.startedAt = stamp
      }
      scene = pending = undefined
    }
  }
  // Use the mode recorded at the exact moment of each notification, even after a profile switch.
  for (const m of notifications.matchAll(
    /^(\d{4}-\d\d-\d\d [\d:.]+)\|[^\n]*Got notification \| ChatMessageReceived\s*(\{[\s\S]*?^\})/gm,
  )) {
    if (modes.findLast(([t]) => t <= m[1])?.[1] !== 'pve') continue
    try {
      const { message } = JSON.parse(m[2])
      const status = { 10: 'active', 11: 'failed', 12: 'done' }[message.type]
      const id = /^([a-f0-9]{24})(?:\s|$)/i.exec(message.templateId)?.[1]?.toLowerCase()
      if (id && status) events.push({ id, status, stamp: m[1] })
    } catch {}
  }
  return { events, locations, pve: modes.some((m) => m[1] === 'pve'), lastMode: modes.at(-1) }
}

export function monitor({ logs, logDirectories, shots, directories }) {
  let cache = new Map()
  const scanShots = createShotIndex()
  return (changes, cleanupSince) => {
    const selectedLogs = logDirectories?.current()
    const activeLogs = selectedLogs?.logs || logs
    const tasks = {},
      raids = []
    let count = 0,
      unreadable = 0,
      mode
    // Even an equal-size replacement with preserved mtime can change the selected raid.
    const changedLogs = new Set(changes?.kind === 'logs' ? changes.paths?.map((path) => keyOf(dirname(path))) : [])
    const current = new Map()
    for (const folder of sessionFolders(activeLogs)) {
      try {
        const entry = readSession(folder, changedLogs.has(keyOf(folder)) ? null : cache.get(folder))
        current.set(folder, entry)
        const data = entry.parsed
        if (data.lastMode && (!mode || mode[0] < data.lastMode[0])) mode = data.lastMode
        if (!data.pve) continue
        count++
        for (const { id, stamp, status } of data.events) {
          if (!tasks[id] || tasks[id].stamp < stamp) tasks[id] = { status, stamp }
        }
        raids.push(...data.locations)
      } catch {
        unreadable++
      }
    }
    cache = current
    const latest = raids.sort((a, b) => a.stamp.localeCompare(b.stamp)).at(-1)
    const raid = mode?.[1] === 'pve' && latest?.stamp >= mode[0] ? latest : undefined
    const selected = directories?.current()
    const active = activeRaid({ mode: mode?.[1], raid })
    const minTime = active?.start ?? Infinity
    const maxTime = active?.end ?? -Infinity
    const changed = changes?.paths ? (changes.kind === 'shots' ? changes.paths : []) : null
    const { shot, shots: raidShots, shotFolders, cleanupFiles } = scanShots(
      selected?.shots || shots || [], minTime, maxTime, changed, active?.map,
      active && raid.endedAt ? cleanupSince : undefined,
    )
    return {
      tasks,
      count,
      unreadable,
      raid,
      shot,
      shots: raidShots,
      ...(cleanupFiles && { cleanupFiles }),
      logsFound: existsSync(activeLogs),
      logPath: activeLogs,
      logConfig: selectedLogs?.logConfig,
      shotsFound: shotFolders.some((f) => f.state !== 'missing' && f.state !== 'unreadable'),
      shotFolders,
      shotConfig: selected?.shotConfig,
      mode: mode?.[1],
    }
  }
}
