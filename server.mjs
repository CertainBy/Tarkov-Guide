import { createServer } from 'node:http'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { extname, resolve, join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { priceFeed } from './price-feed.mjs'
import { mapKey } from './web/core.js'
import { FolderError, screenshotFolders } from './screenshot-folders.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const web = join(root, 'web')
const port = 43127
const url = 'http://127.0.0.1:' + port

function folders() {
  let defaults = {}
  if (process.platform === 'win32') {
    const script = String.raw`
      [Console]::OutputEncoding = [Text.Encoding]::UTF8
      $game = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -eq 'Escape from Tarkov' } | Select-Object -First 1
      @{game=$game.InstallLocation;docs=[Environment]::GetFolderPath('MyDocuments')} | ConvertTo-Json -Compress
    `
    try {
      defaults = JSON.parse(
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          windowsHide: true,
          encoding: 'utf8',
          timeout: 10000,
        }).replace(/^\uFEFF/, ''),
      )
    } catch {}
  }
  const logs = process.env.EFT_LOGS || join(defaults.game || 'C:/Battlestate Games/EFT', 'Logs')
  const docs = [
    defaults.docs,
    join(homedir(), 'Documents'),
    process.env.OneDrive && join(process.env.OneDrive, 'Documents'),
  ]
  const directories = screenshotFolders({
    config: join(root, '.local', 'screenshots.txt'),
    defaults: docs.filter(Boolean).map((d) => join(d, 'Escape from Tarkov', 'Screenshots')),
    override: process.env.EFT_SHOTS,
  })
  return { logs, directories }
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
function scanScreenshots(paths, minTime = -Infinity, maxTime = Infinity) {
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
        // ShareX groups screenshots by month. Do not descend into unrelated folders or links.
        if (dir === path && entry.isDirectory() && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(entry.name)) {
          visit(join(dir, entry.name))
          continue
        }
        if (!entry.isFile() || !/\.(png|jpe?g|webp)$/i.test(entry.name)) continue
        if (state === 'empty') state = 'plain'
        const coords = screenshot(entry.name)
        if (!coords) continue
        // No image bytes or individual filenames are sent to the browser.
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
export function monitor({ logs, shots, directories }) {
  const cache = new Map()
  return () => {
    const tasks = {},
      raids = []
    let count = 0,
      unreadable = 0,
      mode
    for (const folder of files(logs, /^log_/i)) {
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
    const { shot, shots: raidShots, shotFolders } = scanScreenshots(selected?.shots || shots, minTime, maxTime)
    return {
      tasks,
      count,
      unreadable,
      raid,
      shot,
      shots: raidShots,
      logsFound: existsSync(logs),
      shotsFound: shotFolders.some((f) => f.state !== 'missing' && f.state !== 'unreadable'),
      shotFolders,
      shotConfig: selected?.shotConfig,
      mode: mode?.[1],
      serverVersion: SERVER_VERSION,
    }
  }
}
export const SERVER_VERSION = 2

export function portConflictAction(result) {
  if (!result || typeof result !== 'object' || !('logsFound' in result)) return { action: 'error' }
  if (result.serverVersion === SERVER_VERSION) {
    return { action: 'reuse', message: '塔科夫向导已在运行，正在打开页面：' + url }
  }
  return {
    action: 'stale',
    message:
      '检测到旧版塔科夫向导仍在后台占用端口 ' +
      port +
      '，请先关闭旧的「Tarkov PvE Guide」窗口后再重新运行启动向导。',
  }
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}
function openBrowser() {
  if (process.argv.includes('--open') && process.platform === 'win32')
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      windowsHide: true,
      stdio: 'ignore',
    }).unref()
}
async function folderRequest(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new FolderError('目录设置需要 JSON 数据。', 415)
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 16384) throw new FolderError('目录路径过长。', 413)
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {}
  throw new FolderError('目录设置格式无效。')
}

export function createGuideServer({ logs, directories } = folders()) {
  const scan = monitor({ logs, directories })
  const prices = priceFeed({ bundle: join(web, 'prices.json'), cache: join(root, '.local', 'prices.json') })
  return createServer(async (req, res) => {
    const address = '127.0.0.1:' + req.socket.localPort
    const origin = 'http://' + address
    const name = req.url.split('?')[0]
    const post = req.method === 'POST' && req.headers.origin === origin
    const updatePrices = name === '/api/prices' && post
    const changeFolder = name === '/api/screenshot-folder' && post
    if (
      req.headers.host !== address ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (req.method !== 'GET' && !updatePrices && !changeFolder)
    ) {
      res.writeHead(403)
      return res.end()
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-cache')
    try {
      if (changeFolder) {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', mime['.json'])
        try {
          const result = await directories.change(await folderRequest(req))
          return res.end(JSON.stringify(result))
        } catch (err) {
          res.statusCode = err instanceof FolderError ? err.status : 500
          return res.end(
            JSON.stringify({ error: err instanceof FolderError ? err.message : '无法更新截图目录。' }),
          )
        }
      }
      if (name === '/api/prices') {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', mime['.json'])
        try {
          return res.end(JSON.stringify(updatePrices ? await prices.update() : prices.current()))
        } catch {
          res.statusCode = 503
          return res.end(JSON.stringify({ error: 'PvE prices unavailable' }))
        }
      }
      if (name === '/api/status') {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', mime['.json'])
        return res.end(JSON.stringify(scan()))
      }
      if (name === '/' || /^\/(?:maps\/)?[\w-]+\.(?:js|html|json|css|svg|webp|txt)$/.test(name)) {
        const path = join(web, name === '/' ? 'index.html' : name)
        const content = readFileSync(path)
        res.setHeader('Content-Type', mime[extname(path)])
        return res.end(content)
      }
    } catch {}
    res.writeHead(404)
    res.end()
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createGuideServer()
    .on('error', async (e) => {
      if (e.code === 'EADDRINUSE') {
        try {
          const result = await (await fetch(url + '/api/status')).json()
          const verdict = portConflictAction(result)
          if (verdict.action === 'reuse') {
            console.log(verdict.message)
            return openBrowser()
          }
          if (verdict.action === 'stale') {
            console.error(verdict.message)
            process.exitCode = 1
            return
          }
        } catch {}
      }
      console.error(e)
      process.exitCode = 1
    })
    .listen(port, '127.0.0.1', () => {
      console.log('Tarkov PvE   ' + url)
      openBrowser()
    })
}
