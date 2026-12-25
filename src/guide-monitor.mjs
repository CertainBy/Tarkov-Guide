import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { mapKey } from '../web/core.js'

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
    return readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isDirectory() && /^log_/i.test(entry.name))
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
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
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
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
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

function files(folder, pattern) {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((f) => !f.isSymbolicLink() && pattern.test(f.name))
      .map((f) => join(folder, f.name))
      .sort()
  } catch {
    return []
  }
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
  let scene
  for (const [, stamp, line] of app.matchAll(/^(\d{4}-\d\d-\d\d [\d:.]+)\|([^\r\n]*)/gm)) {
    const mode = /\bSession mode:\s*(\w+)/i.exec(line)
    if (mode) {
      modes.push([stamp, mode[1].toLowerCase()])
      scene = undefined
      continue
    }
    if (modes.at(-1)?.[1] !== 'pve') continue
    // Local PvE can record only the current map in a Transit line. Never follow its destination.
    const location = /\bLocation:\s*(\w+)/i.exec(line) || /\[Transit\].*?\bLocations:\s*(\w+)/i.exec(line)
    if (location) {
      locations.push({ stamp, key: location[1] })
      scene = undefined
      continue
    }
    // A preset alone may be a cancelled load. Use it only after the game confirms the start.
    const preset = /\bscene preset path:.*?\brcid:(\w+)\.scenespreset\.asset/i.exec(line)
    if (preset) scene = sceneLocations[preset[1].toLowerCase()] || preset[1]
    if (scene && /\bGameStarted\b/i.test(line)) {
      if (mapKey(scene)) locations.push({ stamp, key: scene })
      scene = undefined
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
      const id = /^([a-f0-9]{24})(?:\s|$)/i.exec(message.templateId)?.[1]
      if (id && status) events.push({ id, status, stamp: m[1] })
    } catch {}
  }
  return { events, locations, pve: modes.some((m) => m[1] === 'pve'), lastMode: modes.at(-1) }
}
const shotNum = '(-?\\d+(?:[.,]\\d+)?(?:e[+-]?\\d+)?)'
const shotPattern = new RegExp(
  `\\d{4}[-.]\\d\\d[-.]\\d\\d(?:\\[\\d\\d-\\d\\d(?:-\\d\\d)?\\]|_\\d\\d-\\d\\d-\\d\\d)_${shotNum},\\s*${shotNum},\\s*${shotNum}_(?:${shotNum},\\s*${shotNum},\\s*${shotNum},\\s*${shotNum}(?:_|\\s|$|\\.(?:png|jpe?g|webp)$))?`,
  'i',
)
const toNum = (n) => Number(n.replace(',', '.'))

export function screenshot(name) {
  const match = shotPattern.exec(name)
  if (!match) return null
  const [x, y, z] = match.slice(1, 4).map(toNum)
  if (![x, y, z].every(Number.isFinite)) return null
  const result = { x, y, z }
  if (match[4] !== undefined) {
    const q = match.slice(4, 8).map(toNum)
    if (q.every(Number.isFinite) && Math.hypot(...q) > 1e-6) result.q = q
  }
  return result
}
export function scanScreenshots(paths, minTime = -Infinity, maxTime = Infinity) {
  const recent = []
  const shotFolders = paths.map((path) => {
    let state = 'empty'
    function visit(dir) {
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch (err) {
        if (dir === path) state = err.code === 'ENOENT' ? 'missing' : 'unreadable'
        return
      }
      for (const entry of entries) {
        // Some screenshot tools group screenshots by month (YYYY-MM). Do not descend into unrelated folders or links.
        if (dir === path && entry.isDirectory() && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(entry.name)) {
          visit(join(dir, entry.name))
          continue
        }
        if (!entry.isFile() || !/\.(png|jpe?g|webp)$/i.test(entry.name)) continue
        if (state === 'empty') state = 'plain'
        const coords = screenshot(entry.name)
        if (!coords) continue
        // No image bytes or individual filenames are sent to the renderer.
        try {
          const time = statSync(join(dir, entry.name)).mtimeMs
          state = 'coordinates'
          if (time < minTime || time > maxTime) continue
          // Maintain only the newest 10 shots within the active raid window without sorting all history.
          if (recent.length < 10 || time > recent[0].time) {
            let pos = recent.length
            while (pos > 0 && recent[pos - 1].time > time) pos--
            recent.splice(pos, 0, { ...coords, time })
            if (recent.length > 10) recent.shift()
          }
        } catch {}
      }
    }
    visit(path)
    return { path, state }
  })
  return { shot: recent.at(-1) || null, shots: recent, shotFolders }
}
export function monitor({ logs, logDirectories, shots, directories }) {
  const cache = new Map()
  return () => {
    const selectedLogs = logDirectories?.current()
    const activeLogs = selectedLogs?.logs || logs
    const tasks = {},
      raids = []
    let count = 0,
      unreadable = 0,
      mode
    for (const folder of files(activeLogs, /^log_/i)) {
      const app = files(folder, / application(?:_\d+)?\.log$/i)
      const notes = files(folder, / (?:push-)?notifications(?:_\d+)?\.log$/i)
      try {
        const sig = app
          .concat(notes)
          .map((path) => {
            const s = statSync(path)
            return path + s.size + '-' + s.mtimeMs
          })
          .join()
        if (cache.get(folder)?.sig !== sig) {
          const read = (paths) => paths.map((f) => readFileSync(f, 'utf8')).join('\n')
          cache.set(folder, { sig, parsed: parseSession(read(app), read(notes)) })
        }
        const data = cache.get(folder).parsed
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
    const latest = raids.sort((a, b) => a.stamp.localeCompare(b.stamp)).at(-1)
    const raid = mode?.[1] === 'pve' && latest?.stamp >= mode[0] ? latest : undefined
    const selected = directories?.current()
    const now = Date.now()
    const activeRaid = mode?.[1] === 'pve' && raid
    const minTime = activeRaid ? Math.max(Date.parse(raid.stamp.replace(' ', 'T')), now - 3600000) : Infinity
    const maxTime = activeRaid ? now + 60000 : -Infinity
    const { shot, shots: raidShots, shotFolders } = scanScreenshots(selected?.shots || shots || [], minTime, maxTime)
    return {
      tasks,
      count,
      unreadable,
      raid,
      shot,
      shots: raidShots,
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
