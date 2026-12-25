import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectGameFoldersAsync, monitor } from '../src/guide-monitor.mjs'
import { FolderError, logFolders, screenshotFolders } from '../src/screenshot-folders.mjs'
import { priceFeed } from '../src/price-feed.mjs'
import { createPriceScheduler } from '../src/price-scheduler.mjs'
import { createItemIconCache } from '../src/item-icon-cache.mjs'
import { taskFeed } from '../src/task-feed.mjs'
import { watchHub } from '../src/watch-hub.mjs'
import { dataPaths, migrateLegacyDataDir, resolveDataDir } from '../src/data-dir.mjs'
import { createStateStore, formatBackupPayload, sanitizeState, validateBackupPayload } from '../src/state-store.mjs'
import { clampOverlayOpacity, clampWindowBounds, createWindowStateStore, DEFAULT_WINDOW_PREFS, normalizeAccelerator } from '../src/window-state.mjs'
import { checkForUpdate } from '../src/updater.mjs'
import {
  CSP_HEADER,
  isAllowedExternalUrl,
  isTrustedIpcSender,
  isTrustedRendererUrl,
  isTrustedWindowUrl,
  resolveAssetPath,
  resolveIconRequest,
  resolveTaskGuidePaths,
  taskGuideResponse,
} from '../src/protocol-assets.mjs'
import { localStamp } from '../web/core.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appRoot = join(__dirname, '..')
const webRoot = join(appRoot, 'web')
const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'))
const APP_VERSION = pkg.version || '0.1.0'
const TEST_MODE = process.env.TARKOV_GUIDE_TEST_MODE === '1'
const ALLOW_MULTI_INSTANCE = process.env.TARKOV_GUIDE_ALLOW_MULTI_INSTANCE === '1'

if (process.env.TARKOV_GUIDE_USER_DATA_DIR) {
  app.setPath('userData', process.env.TARKOV_GUIDE_USER_DATA_DIR)
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
    },
  },
])

if (!ALLOW_MULTI_INSTANCE) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
    process.exit(0)
  }
}

const testHooks = TEST_MODE ? (globalThis.__tarkovTestHooks ??= {}) : null

let win = null
let overlayWin = null
let tray = null
let watcher = null
let priceScheduler = null
let itemIconCache = null
let statusSeq = 0
let initialTaskLogSynced = false
let startupCatalogChecked = false
let quitRequested = false
let forceQuit = false
let boundsTimer = null
let overlayBoundsTimer = null
let stateStore = null
let windowStore = null
let currentPrefs = null
let hotkeyStatus = { enabled: true, hotkey: 'Alt+M', registered: false, error: '', main: null, overlay: null, overlayLock: null }
let overlayContext = null
let lastStatusEnvelope = null
let overlayClickThroughApplied = false
let overlayWantVisible = false
let overlayLogicalSize = { width: DEFAULT_WINDOW_PREFS.overlayBounds.width, height: DEFAULT_WINDOW_PREFS.overlayBounds.height }
let overlayProgrammaticMove = false
let trayMenuLabels = []
let pendingCorruptBackup = null
let pendingReadError = null
let awaitingReload = false

function resourceFile(relativePath) {
  return app.isPackaged ? join(process.resourcesPath, relativePath) : join(appRoot, relativePath)
}

function loadMapsKeys() {
  const maps = JSON.parse(readFileSync(join(webRoot, 'maps.json'), 'utf8'))
  return Object.keys(maps)
}

function loadReferenceItemIds() {
  const ref = JSON.parse(readFileSync(join(webRoot, 'reference.json'), 'utf8'))
  return new Set(Object.keys(ref.items || {}))
}

function atomicWriteText(filePath, content) {
  const tmp = filePath + '.part'
  writeFileSync(tmp, content, 'utf8')
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      renameSync(tmp, filePath)
      return
    } catch (err) {
      if ((err?.code !== 'EPERM' && err?.code !== 'EBUSY') || attempt === 4) throw err
    }
  }
}

function showAndFocusWindow() {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  refreshTrayMenu()
}

function toggleWindowVisibility() {
  if (!win || win.isDestroyed()) return
  if (win.isVisible() && !win.isMinimized()) {
    win.hide()
  } else {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  refreshTrayMenu()
}

function emitPrefsChanged() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('guide:prefs-changed', {
      prefs: currentPrefs,
      hotkeyStatus,
    })
  }
}


function isOverlayVisible() {
  return Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible())
}

function overlayState() {
  return { visible: isOverlayVisible(), clickThrough: Boolean(currentPrefs?.overlayClickThrough), opacity: currentPrefs?.overlayOpacity ?? 0.9 }
}

function sanitizeOverlayContext(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  let source
  try {
    const encoded = JSON.stringify(snapshot)
    if (encoded.length > 250000) return null
    source = JSON.parse(encoded)
  } catch { return null }
  const clean = {}
  if (typeof source.map === 'string' && /^[a-z0-9-]{1,60}$/.test(source.map)) clean.map = source.map
  if (Number.isInteger(source.floor) && source.floor >= 0 && source.floor < 20) clean.floor = source.floor
  if (source.side === 'pmc' || source.side === 'scav') clean.side = source.side
  if (Number.isInteger(source.focusExit) && source.focusExit >= -1 && source.focusExit < 1000) clean.focusExit = source.focusExit
  for (const key of ['position', 'focusAt', 'focusZoom']) if (source[key] !== undefined) clean[key] = source[key]
  if (typeof source.explicit === 'boolean') clean.explicit = source.explicit
  for (const key of ['trail', 'quests']) if (Array.isArray(source[key])) clean[key] = source[key].slice(-200)
  for (const key of ['layers', 'locate']) {
    if (!source[key] || typeof source[key] !== 'object' || Array.isArray(source[key])) continue
    const allowed = key === 'layers' ? ['labels', 'exits', 'danger', 'tasks', 'switches'] : ['heading', 'trail', 'autoFloor']
    clean[key] = Object.fromEntries(allowed.filter((name) => typeof source[key][name] === 'boolean').map((name) => [name, source[key][name]]))
  }
  return clean
}

function emitOverlayState() {
  if (win && !win.isDestroyed()) win.webContents.send('guide:overlay-state-changed', overlayState())
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:prefs-changed', { prefs: currentPrefs })
}

function applyOverlayWindowPrefs() {
  if (!overlayWin || overlayWin.isDestroyed()) return
  overlayWin.setAlwaysOnTop(true, 'screen-saver')
  try { overlayWin.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true }) } catch {}
  overlayWin.setOpacity(currentPrefs.overlayOpacity)
  overlayClickThroughApplied = Boolean(currentPrefs.overlayClickThrough)
  if (overlayClickThroughApplied) overlayWin.setIgnoreMouseEvents(true, { forward: true })
  else overlayWin.setIgnoreMouseEvents(false)
}

function saveOverlayBoundsImmediate() {
  if (overlayBoundsTimer) { clearTimeout(overlayBoundsTimer); overlayBoundsTimer = null }
  if (!overlayWin || overlayWin.isDestroyed() || !windowStore) return
  try {
    const [x, y] = overlayWin.getPosition()
    currentPrefs = windowStore.update({
      overlayBounds: {
        x,
        y,
        width: overlayLogicalSize.width,
        height: overlayLogicalSize.height,
      },
    })
  } catch {}
}

function scheduleSaveOverlayBounds() {
  if (overlayBoundsTimer) clearTimeout(overlayBoundsTimer)
  overlayBoundsTimer = setTimeout(saveOverlayBoundsImmediate, 250)
}

function createOverlayWindow() {
  if (overlayWin && !overlayWin.isDestroyed()) return overlayWin
  const displays = screen.getAllDisplays()
  const primaryDisplay = screen.getPrimaryDisplay()
  const bounds = clampWindowBounds(currentPrefs.overlayBounds, displays, primaryDisplay, DEFAULT_WINDOW_PREFS.overlayBounds, { width: 260, height: 220 })
  overlayLogicalSize = { width: bounds.width, height: bounds.height }
  overlayWin = new BrowserWindow({
    ...bounds, frame: false, resizable: true, movable: true, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false,
    minWidth: 260, minHeight: 220, backgroundColor: '#0f1517', opacity: currentPrefs.overlayOpacity,
    webPreferences: { preload: join(__dirname, 'preload-overlay.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  overlayWin.setMenuBarVisibility(false)
  // Normalize initial DPI-scaled frameless bounds once so the first drag never jumps or grows.
  overlayProgrammaticMove = true
  try { overlayWin.setBounds(bounds) } finally { overlayProgrammaticMove = false }
  applyOverlayWindowPrefs()
  overlayWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  overlayWin.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedWindowUrl(targetUrl, 'overlay')) event.preventDefault()
  })
  overlayWin.on('will-resize', (_event, newBounds) => {
    if (overlayProgrammaticMove || !newBounds) return
    overlayLogicalSize = {
      width: Math.max(260, Math.round(newBounds.width)),
      height: Math.max(220, Math.round(newBounds.height)),
    }
  })
  overlayWin.on('move', scheduleSaveOverlayBounds)
  overlayWin.on('resize', () => {
    if (overlayProgrammaticMove) return
    scheduleSaveOverlayBounds()
  })
  overlayWin.on('close', (event) => {
    if (!quitRequested && !forceQuit) { event.preventDefault(); overlayWantVisible = false; overlayWin.hide(); refreshTrayMenu(); return }
    saveOverlayBoundsImmediate()
  })
  overlayWin.on('show', () => { overlayWantVisible = true; refreshTrayMenu(); emitOverlayState() })
  overlayWin.on('hide', () => { overlayWantVisible = false; refreshTrayMenu(); emitOverlayState() })
  overlayWin.on('closed', () => { overlayWantVisible = false; overlayWin = null; refreshTrayMenu() })
  void overlayWin.loadURL('app://guide/overlay.html')
  return overlayWin
}

function waitForOverlayReady(target) {
  if (!target || target.isDestroyed() || !target.webContents.isLoadingMainFrame()) return Promise.resolve()
  return new Promise((resolveReady) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      if (!target.isDestroyed()) {
        target.webContents.removeListener('did-finish-load', done)
        target.webContents.removeListener('did-fail-load', done)
        target.removeListener('closed', done)
      }
      resolveReady()
    }
    target.webContents.once('did-finish-load', done)
    target.webContents.once('did-fail-load', done)
    target.once('closed', done)
  })
}

async function showOverlay() {
  overlayWantVisible = true
  const target = createOverlayWindow()
  applyOverlayWindowPrefs()
  await waitForOverlayReady(target)
  if (overlayWantVisible && overlayWin === target && !target.isDestroyed()) {
    target.showInactive()
  }
  refreshTrayMenu()
  emitOverlayState()
}

async function toggleOverlay() {
  if (isOverlayVisible() || overlayWantVisible) {
    overlayWantVisible = false
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide()
    refreshTrayMenu()
    emitOverlayState()
    return { ok: true, ...overlayState() }
  }
  await showOverlay()
  return { ok: true, ...overlayState() }
}

function toggleOverlayLock() {
  currentPrefs = windowStore.update({ overlayClickThrough: !currentPrefs.overlayClickThrough })
  applyOverlayWindowPrefs()
  emitOverlayState()
  refreshTrayMenu()
  return currentPrefs.overlayClickThrough
}

function resetOverlayBounds() {
  const primary = screen.getPrimaryDisplay()
  const bounds = clampWindowBounds(null, [primary], primary, DEFAULT_WINDOW_PREFS.overlayBounds, { width: 260, height: 220 })
  overlayLogicalSize = { width: bounds.width, height: bounds.height }
  currentPrefs = windowStore.update({ overlayBounds: bounds, overlayClickThrough: false })
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayProgrammaticMove = true
    try { overlayWin.setBounds(bounds) } finally { overlayProgrammaticMove = false }
    applyOverlayWindowPrefs()
  }
  emitPrefsChanged()
  emitOverlayState()
  refreshTrayMenu()
  return { ok: true, prefs: currentPrefs, ...overlayState() }
}

function registerHotkey(accel, slot, enabled, callback) {
  if (!enabled || !accel) return { enabled: false, hotkey: accel || '', registered: false, error: '' }
  let ok = false
  try { ok = testHooks?.registerHotkey ? Boolean(testHooks.registerHotkey(accel, slot)) : globalShortcut.register(accel, callback) } catch {}
  return { enabled: true, hotkey: accel, registered: ok, error: ok ? '' : `快捷键 ${accel} 已被其他程序占用，请更换组合键。` }
}

function applyHotkey() {
  globalShortcut.unregisterAll()
  const main = registerHotkey(currentPrefs.hotkey, 'main', currentPrefs.hotkeyEnabled, toggleWindowVisibility)
  const overlay = registerHotkey(currentPrefs.overlayHotkey, 'overlay', currentPrefs.overlayHotkeyEnabled, toggleOverlay)
  const overlayLock = registerHotkey(currentPrefs.overlayLockHotkey, 'overlayLock', currentPrefs.overlayLockHotkeyEnabled, toggleOverlayLock)
  hotkeyStatus = { ...main, main, overlay, overlayLock }
  return hotkeyStatus
}

function applyAlwaysOnTop(enabled) {
  if (!win || win.isDestroyed()) return
  const target = Boolean(enabled)
  win.setAlwaysOnTop(target)
  // Guard against Electron/Windows Aura z-order cache drift after reload or focus changes.
  if (target && !win.isAlwaysOnTop()) {
    win.setAlwaysOnTop(false)
    win.setAlwaysOnTop(true, 'screen-saver')
  }
}

function applyPrefsUpdate(partial) {
  const next = {}
  if (typeof partial?.alwaysOnTop === 'boolean') next.alwaysOnTop = partial.alwaysOnTop
  if (typeof partial?.closeToTray === 'boolean') next.closeToTray = partial.closeToTray
  if (typeof partial?.hotkeyEnabled === 'boolean') next.hotkeyEnabled = partial.hotkeyEnabled
  for (const key of ['overlayHotkeyEnabled', 'overlayLockHotkeyEnabled', 'overlayClickThrough', 'overlayFollowRaid']) {
    if (typeof partial?.[key] === 'boolean') next[key] = partial[key]
  }
  if (Number.isFinite(partial?.overlayOpacity)) next.overlayOpacity = clampOverlayOpacity(partial.overlayOpacity)
  if (typeof partial?.taskLogAutoRefresh === 'boolean') next.taskLogAutoRefresh = partial.taskLogAutoRefresh
  if (typeof partial?.taskCatalogAutoUpdate === 'boolean') next.taskCatalogAutoUpdate = partial.taskCatalogAutoUpdate
  if (typeof partial?.onlineTaskGuides === 'boolean') next.onlineTaskGuides = partial.onlineTaskGuides
  if (typeof partial?.priceAutoRefresh === 'boolean') next.priceAutoRefresh = partial.priceAutoRefresh
  if (typeof partial?.hotkey === 'string') {
    const normalized = normalizeAccelerator(partial.hotkey)
    if (!normalized) {
      return {
        ok: false,
        error: '快捷键格式无效，请使用组合键（如 Alt+M、Ctrl+Shift+M）或功能键（F1-F12）。',
        prefs: currentPrefs,
        hotkeyStatus,
      }
    }
    next.hotkey = normalized
  }

  for (const key of ['overlayHotkey', 'overlayLockHotkey']) {
    if (typeof partial?.[key] !== 'string') continue
    const normalized = normalizeAccelerator(partial[key])
    if (!normalized) return { ok: false, error: '快捷键格式无效，请使用组合键（如 Alt+N）或功能键（F1-F12）。', prefs: currentPrefs, hotkeyStatus }
    next[key] = normalized
  }

  const proposed = { ...currentPrefs, ...next }
  const slots = [
    ['main', proposed.hotkeyEnabled, proposed.hotkey],
    ['overlay', proposed.overlayHotkeyEnabled, proposed.overlayHotkey],
    ['overlayLock', proposed.overlayLockHotkeyEnabled, proposed.overlayLockHotkey],
  ].filter(([, enabled]) => enabled)
  if (new Set(slots.map(([, , accelerator]) => accelerator)).size !== slots.length) {
    return { ok: false, error: '已启用的快捷键不能重复，请为主窗口、悬浮小窗和鼠标穿透设置不同组合键。', prefs: currentPrefs, hotkeyStatus }
  }

  const prevHotkeys = ['hotkey', 'hotkeyEnabled', 'overlayHotkey', 'overlayHotkeyEnabled', 'overlayLockHotkey', 'overlayLockHotkeyEnabled'].map((key) => currentPrefs[key]).join('|')
  const prevOverlayPrefs = ['overlayOpacity', 'overlayClickThrough', 'overlayFollowRaid'].map((key) => currentPrefs[key]).join('|')
  currentPrefs = windowStore.update(next)

  if (typeof next.alwaysOnTop === 'boolean') {
    applyAlwaysOnTop(currentPrefs.alwaysOnTop)
  }
  if (['hotkey', 'hotkeyEnabled', 'overlayHotkey', 'overlayHotkeyEnabled', 'overlayLockHotkey', 'overlayLockHotkeyEnabled'].map((key) => currentPrefs[key]).join('|') !== prevHotkeys) {
    applyHotkey()
  }
  if (['overlayOpacity', 'overlayClickThrough', 'overlayFollowRaid'].map((key) => currentPrefs[key]).join('|') !== prevOverlayPrefs) {
    applyOverlayWindowPrefs()
    emitOverlayState()
  }
  if (typeof next.priceAutoRefresh === 'boolean') {
    priceScheduler?.setEnabled(currentPrefs.priceAutoRefresh)
  }
  refreshTrayMenu()
  emitPrefsChanged()
  return { ok: true, prefs: currentPrefs, hotkeyStatus }
}

function flushOrPromptQuit() {
  saveBoundsImmediate()
  saveOverlayBoundsImmediate()
  if (!stateStore) return true
  try {
    stateStore.flushSync()
    return true
  } catch (err) {
    if (testHooks?.onFlushError) {
      return Boolean(testHooks.onFlushError(err?.message || '保存失败'))
    }
    if (win && !win.isDestroyed()) showAndFocusWindow()
    const choice = dialog.showMessageBoxSync(win && !win.isDestroyed() ? win : undefined, {
      type: 'error',
      buttons: ['取消退出（留在本界面导出备份）', '仍要退出（放弃未保存更改）'],
      defaultId: 0,
      cancelId: 0,
      title: '保存本地存档失败',
      message: '无法将最新进度写入 state.json，是否先取消退出并导出备份？',
      detail: err?.message || '',
    })
    return choice === 1
  }
}

function requestUserQuit() {
  quitRequested = true
  if (!flushOrPromptQuit()) {
    quitRequested = false
    return
  }
  forceQuit = true
  app.quit()
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return
  const visible = Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
  const menu = Menu.buildFromTemplate([
    { label: visible ? '隐藏主窗口' : '显示主窗口', click: () => toggleWindowVisibility() },
    { label: '主窗口置顶', type: 'checkbox', checked: Boolean(currentPrefs?.alwaysOnTop), click: (item) => applyPrefsUpdate({ alwaysOnTop: item.checked }) },
    { type: 'separator' },
    {
      label: `${isOverlayVisible() ? '隐藏' : '显示'}悬浮小窗 (${currentPrefs?.overlayHotkey || 'Alt+N'})`,
      click: () => toggleOverlay(),
    },
    { label: '悬浮小窗鼠标穿透', type: 'checkbox', checked: Boolean(currentPrefs?.overlayClickThrough), click: () => toggleOverlayLock() },
    { label: '重置悬浮小窗位置', click: () => resetOverlayBounds() },
    { type: 'separator' },
    { label: '退出', click: () => requestUserQuit() },
  ])
  trayMenuLabels = menu.items.map((item) => item.label || '')
  tray.setContextMenu(menu)
}
function createTray() {
  const iconPath = resourceFile(join('build', 'tray.ico'))
  const img = nativeImage.createFromPath(iconPath)
  tray = new Tray(img)
  tray.setToolTip('Tarkov-Guide')
  tray.on('click', () => toggleWindowVisibility())
  refreshTrayMenu()
}

function saveBoundsImmediate() {
  if (boundsTimer) {
    clearTimeout(boundsTimer)
    boundsTimer = null
  }
  if (!win || win.isDestroyed() || !windowStore) return
  try {
    const bounds = win.getNormalBounds()
    const maximized = win.isMaximized()
    currentPrefs = windowStore.update({ bounds, maximized })
  } catch {}
}

function scheduleSaveBounds() {
  if (boundsTimer) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(saveBoundsImmediate, 250)
}

function handleTrusted(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    const expectedFrame = win && !win.isDestroyed() ? win.webContents.mainFrame : null
    if (!isTrustedIpcSender({ senderFrame: event.senderFrame, expectedFrame, role: 'main' })) {
      throw new Error('Untrusted IPC sender')
    }
    return handler(event, ...args)
  })
}

function handleTrustedOverlay(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    const expectedFrame = overlayWin && !overlayWin.isDestroyed() ? overlayWin.webContents.mainFrame : null
    if (!isTrustedIpcSender({ senderFrame: event.senderFrame, expectedFrame, role: 'overlay' })) {
      throw new Error('Untrusted IPC sender')
    }
    return handler(event, ...args)
  })
}

async function init() {
  nativeTheme.themeSource = 'dark'
  Menu.setApplicationMenu(null)

  const resolvedData = resolveDataDir({
    execDir: dirname(process.execPath),
    portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    appDataDir: app.getPath('appData'),
    envOverride: process.env.TARKOV_GUIDE_DATA_DIR,
    devRoot: appRoot,
    isPackaged: app.isPackaged,
  })
  try {
    migrateLegacyDataDir({
      targetDir: resolvedData.dir,
      appDataDir: app.getPath('appData'),
      source: resolvedData.source,
      sanitizeState,
    })
  } catch (error) {
    console.warn('Failed to migrate legacy Tarkov-Guide data:', error)
  }
  const paths = dataPaths(resolvedData.dir)

  stateStore = createStateStore(paths.state, { debounceMs: 250 })
  const loadedState = stateStore.load()
  pendingCorruptBackup = loadedState.corruptBackup
  pendingReadError = loadedState.readError

  windowStore = createWindowStateStore(paths.window)
  currentPrefs = windowStore.load()

  const detected = await detectGameFoldersAsync()
  const defaultShots = process.env.TARKOV_GUIDE_DEFAULT_SHOTS
    ? process.env.TARKOV_GUIDE_DEFAULT_SHOTS.split(';').filter(Boolean)
    : detected.defaults

  const directories = screenshotFolders({
    config: paths.screenshots,
    defaults: defaultShots,
    override: detected.override,
    picker: async (initial) => {
      if (testHooks?.pickFolder) {
        return (await testHooks.pickFolder(initial)) || ''
      }
      const res = await dialog.showOpenDialog(win, {
        title: '选择塔科夫截图文件夹',
        defaultPath: initial || undefined,
        properties: ['openDirectory'],
      })
      return res.canceled || !res.filePaths?.[0] ? '' : res.filePaths[0]
    },
  })

  const logDirectories = logFolders({
    config: paths.logs,
    defaultLog: detected.logs,
    override: detected.logOverride,
    picker: async (initial) => {
      if (testHooks?.pickLogFolder) {
        return (await testHooks.pickLogFolder(initial)) || ''
      }
      const res = await dialog.showOpenDialog(win, {
        title: '选择塔科夫游戏日志目录（或游戏安装目录）',
        defaultPath: initial || undefined,
        properties: ['openDirectory'],
      })
      return res.canceled || !res.filePaths?.[0] ? '' : res.filePaths[0]
    },
  })

  const scan = monitor({ logs: detected.logs, logDirectories, directories })
  const prices = priceFeed({
    bundle: join(webRoot, 'prices.json'),
    cache: paths.prices,
    request: (url, init) => (testHooks?.fetchPrices ? testHooks.fetchPrices(url, init) : net.fetch(url, init)),
  })
  const currentPrices = () => testHooks?.getPrices ? testHooks.getPrices() : prices.current()

  function emitPricesUpdated(payload) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('guide:prices-updated', payload)
    }
  }

  const testIntervalMs =
    TEST_MODE && Number(process.env.TARKOV_GUIDE_PRICE_INTERVAL_MS) > 0
      ? Number(process.env.TARKOV_GUIDE_PRICE_INTERVAL_MS)
      : undefined

  priceScheduler = createPriceScheduler({
    enabled: currentPrefs.priceAutoRefresh !== false,
    ...(testIntervalMs ? { intervalMs: testIntervalMs } : {}),
    now: TEST_MODE
      ? () => (typeof testHooks?.priceNow === 'function' ? testHooks.priceNow() : Date.now())
      : Date.now,
    getAsOf: () => prices.current()?.asOf ?? null,
    update: ({ force }) => (testHooks?.updatePrices ? testHooks.updatePrices({ force }) : prices.update({ force })),
    onUpdate: (payload) => emitPricesUpdated(payload),
  })

  const mapKeys = loadMapsKeys()
  const referenceItemIds = loadReferenceItemIds()
  const tasksCatalog = taskFeed({
    bundleTasks: join(webRoot, 'tasks.json'),
    bundleItems: join(webRoot, 'items.json'),
    cache: paths.tasks,
    appVersion: APP_VERSION,
    mapKeys,
    request: (url, init) => net.fetch(url, init),
  })
  let taskItemIds = new Set(Object.keys(tasksCatalog.current().items || {}))

  itemIconCache = createItemIconCache({
    iconsDir: paths.icons,
    isAllowedId: (id) => referenceItemIds.has(id) || taskItemIds.has(id),
    request: (url, init) => {
      if (testHooks?.fetchIcon) return testHooks.fetchIcon(url, init)
      if (process.env.TARKOV_GUIDE_DISABLE_ICON_CDN === '1') {
        return Promise.reject(new Error('offline'))
      }
      return net.fetch(url, init)
    },
  })

  function emitTaskCatalogChanged(catalog) {
    if (catalog?.items && typeof catalog.items === 'object') {
      taskItemIds = new Set(Object.keys(catalog.items))
    }
    if (win && !win.isDestroyed()) {
      win.webContents.send('guide:tasks-catalog-changed', catalog)
    }
  }

  async function readStatusSnapshot(reason = 'poll') {
    const seq = ++statusSeq
    watcher?.reconcile()
    const data = testHooks?.getStatus ? await testHooks.getStatus() : scan()
    return { seq, data, reason }
  }

  async function pushStatus(reason = 'watch') {
    if (awaitingReload) return
    try {
      const envelope = await readStatusSnapshot(reason)
      lastStatusEnvelope = envelope
      if (win && !win.isDestroyed() && !awaitingReload) win.webContents.send('guide:status-updated', envelope)
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:status-updated', envelope)
    } catch {}
  }

  function maybeAutoUpdateTaskCatalog() {
    if (startupCatalogChecked) return
    startupCatalogChecked = true
    if (!currentPrefs?.taskCatalogAutoUpdate) return
    const shouldRun = testHooks?.shouldAutoUpdateTaskCatalog
      ? Boolean(testHooks.shouldAutoUpdateTaskCatalog())
      : tasksCatalog.shouldAutoUpdate()
    if (!shouldRun) return
    void (async () => {
      try {
        const next = testHooks?.updateTaskCatalog
          ? await testHooks.updateTaskCatalog({ auto: true })
          : await tasksCatalog.update()
        if (next) emitTaskCatalogChanged(next)
      } catch {
        // Keep bundled or previously cached catalog when startup auto-update fails.
      }
    })()
  }

  protocol.handle('app', async (request) => {
    if (testHooks?.assetResponse) {
      const override = await testHooks.assetResponse(request.url)
      if (override) {
        if (override.abort) return Response.error()
        return new Response(override.body, {
          status: override.status ?? 200,
          headers: {
            'Content-Type': override.contentType || 'application/json; charset=utf-8',
            'Content-Security-Policy': CSP_HEADER,
            'Cross-Origin-Resource-Policy': 'same-origin',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-cache',
          },
        })
      }
    }
    const iconReq = resolveIconRequest(request.url)
    if (iconReq) {
      const iconRes = await itemIconCache.resolve(iconReq.id)
      if (iconRes.ok) {
        return new Response(iconRes.bytes, {
          status: 200,
          headers: {
            'Content-Type': iconReq.mimeType,
            'Content-Security-Policy': CSP_HEADER,
            'Cross-Origin-Resource-Policy': 'same-origin',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=86400',
          },
        })
      }
      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Security-Policy': CSP_HEADER,
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      })
    }
    const guide = resolveTaskGuidePaths(request.url, {
      dataTaskGuidesDir: paths.taskGuides,
      webTaskGuidesDir: join(webRoot, 'task-guides'),
    })
    if (guide) return taskGuideResponse(guide)
    const asset = resolveAssetPath(request.url, webRoot)
    if (!asset) {
      return new Response('Not Found', { status: 404 })
    }
    try {
      const content = await readFile(asset.filePath)
      return new Response(content, {
        status: 200,
        headers: {
          'Content-Type': asset.mimeType,
          'Content-Security-Policy': CSP_HEADER,
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-cache',
        },
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  })

  // IPC Handlers
  handleTrusted('guide:bootstrap', async () => {
    awaitingReload = false
    const taskCatalog = testHooks?.getTaskCatalog
      ? await testHooks.getTaskCatalog()
      : tasksCatalog.current()
    setImmediate(maybeAutoUpdateTaskCatalog)
    return {
      version: APP_VERSION,
      dataDir: resolvedData.dir,
      dataDirSource: resolvedData.source,
      state: stateStore.getLatest(),
      corruptBackup: pendingCorruptBackup,
      readError: pendingReadError,
      prefs: currentPrefs,
      hotkeyStatus,
      overlayVisible: isOverlayVisible(),
      initialTaskLogSynced,
      taskCatalog,
      priceStatus: priceScheduler.getStatus(),
    }
  })

  handleTrusted('guide:overlay-toggle', () => toggleOverlay())
  handleTrusted('guide:overlay-send', async (_event, snapshot) => {
    const clean = sanitizeOverlayContext(snapshot)
    if (!clean) return { ok: false, error: '悬浮小窗地图数据无效。', ...overlayState() }
    overlayContext = clean
    overlayWantVisible = true
    const target = createOverlayWindow()
    await waitForOverlayReady(target)
    if (overlayWantVisible && overlayWin === target && !target.isDestroyed()) {
      target.webContents.send('overlay:snapshot', { ...overlayContext, explicit: true })
      target.showInactive()
    }
    refreshTrayMenu()
    emitOverlayState()
    return { ok: true, ...overlayState() }
  })
  handleTrusted('guide:overlay-sync-context', (_event, snapshot) => {
    const clean = sanitizeOverlayContext(snapshot)
    if (!clean) return { ok: false }
    overlayContext = clean
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:snapshot', { ...overlayContext, explicit: false })
    return { ok: true }
  })
  handleTrusted('guide:overlay-reset-bounds', () => resetOverlayBounds())

  handleTrustedOverlay('overlay:bootstrap', async () => {
    if (!lastStatusEnvelope) {
      try { lastStatusEnvelope = await readStatusSnapshot('overlay-boot') } catch {}
    }
    return { prefs: currentPrefs, snapshot: overlayContext, statusEnvelope: lastStatusEnvelope }
  })
  handleTrustedOverlay('overlay:prefs-update', (_event, partial) => {
    if (!partial || typeof partial !== 'object' || Array.isArray(partial) || Object.keys(partial).some((key) => !['overlayOpacity', 'overlayClickThrough', 'overlayFollowRaid'].includes(key))) {
      return { ok: false, error: '悬浮小窗只允许更新透明度、鼠标穿透和战局跟随设置。' }
    }
    if ('overlayOpacity' in partial && !Number.isFinite(partial.overlayOpacity)) return { ok: false, error: '透明度无效。' }
    for (const key of ['overlayClickThrough', 'overlayFollowRaid']) if (key in partial && typeof partial[key] !== 'boolean') return { ok: false, error: '悬浮小窗设置无效。' }
    const result = applyPrefsUpdate(partial)
    return { ...result, prefs: currentPrefs }
  })
  handleTrustedOverlay('overlay:hide', () => {
    overlayWantVisible = false
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide()
    return { ok: true }
  })
  handleTrustedOverlay('overlay:focus-main', () => { showAndFocusWindow(); return { ok: true } })
  handleTrustedOverlay('overlay:move-by', (_event, payload) => {
    const dx = payload?.dx, dy = payload?.dy
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !overlayWin || overlayWin.isDestroyed()) return { ok: false }
    const [x, y] = overlayWin.getPosition()
    const nextX = x + Math.round(Math.max(-500, Math.min(500, dx)))
    const nextY = y + Math.round(Math.max(-500, Math.min(500, dy)))
    // Use setBounds with the locked logical size instead of setPosition to avoid Windows fractional-DPI window growth.
    overlayProgrammaticMove = true
    try {
      overlayWin.setBounds({
        x: nextX,
        y: nextY,
        width: overlayLogicalSize.width,
        height: overlayLogicalSize.height,
      })
    } finally {
      overlayProgrammaticMove = false
    }
    return { ok: true }
  })

  handleTrusted('guide:status', async () => {
    return readStatusSnapshot('poll')
  })

  handleTrusted('guide:mark-initial-task-sync', () => {
    initialTaskLogSynced = true
    return { ok: true }
  })

  handleTrusted('guide:screenshot-folder', async (_event, payload) => {
    try {
      const res = await directories.change(payload)
      if (!res.cancelled) watcher?.reconcile()
      return { ok: true, ...res }
    } catch (err) {
      if (err instanceof FolderError) {
        return { ok: false, status: err.status, error: err.message }
      }
      return { ok: false, status: 500, error: '无法更新截图目录。' }
    }
  })

  handleTrusted('guide:log-folder', async (_event, payload) => {
    try {
      const res = await logDirectories.change(payload)
      if (!res.cancelled) watcher?.reconcile()
      return { ok: true, ...res }
    } catch (err) {
      if (err instanceof FolderError) {
        return { ok: false, status: err.status, error: err.message }
      }
      return { ok: false, status: 500, error: '无法更新游戏日志目录。' }
    }
  })

  handleTrusted('guide:prices-get', currentPrices)

  handleTrusted('guide:prices-status', () => {
    return priceScheduler.getStatus()
  })

  handleTrusted('guide:prices-update', async () => {
    return priceScheduler.refresh('manual')
  })

  handleTrusted('guide:tasks-catalog-get', async () => {
    if (testHooks?.getTaskCatalog) return testHooks.getTaskCatalog()
    return tasksCatalog.current()
  })

  handleTrusted('guide:tasks-catalog-update', async (_event, options) => {
    try {
      const next = testHooks?.updateTaskCatalog
        ? await testHooks.updateTaskCatalog(options)
        : await tasksCatalog.update(options)
      emitTaskCatalogChanged(next)
      return { ok: true, catalog: next }
    } catch (err) {
      return {
        ok: false,
        code: err?.code || '',
        error: err?.message || '无法更新任务资料，请检查网络连接后重试。',
      }
    }
  })

  handleTrusted('guide:tasks-catalog-reset', async () => {
    try {
      const next = testHooks?.resetTaskCatalog
        ? await testHooks.resetTaskCatalog()
        : tasksCatalog.reset()
      emitTaskCatalogChanged(next)
      return { ok: true, catalog: next }
    } catch (err) {
      return { ok: false, error: err?.message || '恢复内置任务资料失败。' }
    }
  })

  handleTrusted('guide:state-save', async (_event, nextState) => {
    if (pendingReadError || awaitingReload) return { ok: false, error: '存档读取受限，已阻止自动覆写。' }
    pendingCorruptBackup = null
    try {
      await stateStore.save(nextState)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || '写入 state.json 失败。' }
    }
  })

  handleTrusted('guide:state-save-now', async (_event, nextState) => {
    try {
      await stateStore.saveImmediate(nextState)
      pendingCorruptBackup = null
      pendingReadError = null
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || '写入 state.json 失败。' }
    }
  })

  handleTrusted('guide:state-flush', async () => {
    try {
      await stateStore.flush()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || '刷新保存 state.json 失败。' }
    }
  })

  handleTrusted('guide:state-reload', () => {
    const reloaded = stateStore.load()
    pendingCorruptBackup = reloaded.corruptBackup
    pendingReadError = reloaded.readError
    if (reloaded.readError) {
      return { ok: false, error: reloaded.readError }
    }
    // Block any in-flight autosave from the old page until the reloaded renderer calls bootstrap().
    awaitingReload = true
    return { ok: true, corruptBackup: reloaded.corruptBackup }
  })

  const internalDataDirNorm = resolve(resolvedData.dir).toLowerCase()
  const internalDirs = [paths.icons, paths.taskGuides].map((path) => resolve(path).toLowerCase())
  const internalDataFiles = new Set(
    [paths.state, paths.window, paths.prices, paths.tasks, paths.screenshots, paths.logs].map((p) =>
      resolve(p).toLowerCase(),
    ),
  )
  function isInternalDataFile(targetPath) {
    const norm = resolve(targetPath).toLowerCase()
    if (internalDataFiles.has(norm)) return true
    if (internalDirs.some((dir) => norm === dir || norm.startsWith(dir + sep))) return true
    if (dirname(norm) === internalDataDirNorm) {
      const name = basename(norm)
      if (
        name.startsWith('state.json.') ||
        name.startsWith('window.json.') ||
        name.startsWith('prices.json.') ||
        name.startsWith('tasks.json.') ||
        name.startsWith('screenshots.txt.') ||
        name.startsWith('logs.txt.')
      ) {
        return true
      }
    }
    return false
  }

  handleTrusted('guide:backup-export', async (_event, stateSnapshot) => {
    const defaultName = 'Tarkov-Guide-' + localStamp().slice(0, 10) + '.json'
    let filePath = ''
    if (testHooks?.exportBackupPath) {
      filePath = (await testHooks.exportBackupPath(defaultName)) || ''
    } else {
      const res = await dialog.showSaveDialog(win, {
        title: '导出进度备份',
        defaultPath: join(app.getPath('documents'), defaultName),
        filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      })
      if (!res.canceled && res.filePath) filePath = res.filePath
    }
    if (!filePath) return { ok: true, cancelled: true }
    if (isInternalDataFile(filePath)) {
      return {
        ok: false,
        cancelled: false,
        error: '不能直接覆盖程序内部数据文件，请选择其他备份文件名或目录。',
      }
    }
    try {
      const payload = formatBackupPayload(stateSnapshot)
      atomicWriteText(filePath, JSON.stringify(payload, null, 2))
      return { ok: true, cancelled: false, path: filePath }
    } catch (err) {
      return { ok: false, cancelled: false, error: err?.message || '导出备份失败。' }
    }
  })

  const MAX_BACKUP_BYTES = 16 * 1024 * 1024
  handleTrusted('guide:backup-import', async () => {
    let rawText = null
    if (testHooks?.importBackup) {
      const res = await testHooks.importBackup()
      if (!res || res.cancelled) return { cancelled: true }
      if (typeof res.text === 'string') {
        if (Buffer.byteLength(res.text, 'utf8') > MAX_BACKUP_BYTES) {
          return { cancelled: false, ok: false, error: '备份文件过大，请选择本工具导出的 JSON 文件。' }
        }
        rawText = res.text
      } else {
        try {
          const info = await stat(res.path)
          if (!info.isFile() || info.size > MAX_BACKUP_BYTES) {
            return { cancelled: false, ok: false, error: '备份文件过大，请选择本工具导出的 JSON 文件。' }
          }
          rawText = await readFile(res.path, 'utf8')
        } catch {
          return { cancelled: false, ok: false, error: '无法读取备份文件，请检查路径与权限。' }
        }
      }
    } else {
      const res = await dialog.showOpenDialog(win, {
        title: '导入进度备份',
        properties: ['openFile'],
        filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      })
      if (res.canceled || !res.filePaths?.[0]) return { cancelled: true }
      try {
        const info = await stat(res.filePaths[0])
        if (!info.isFile() || info.size > MAX_BACKUP_BYTES) {
          return { cancelled: false, ok: false, error: '备份文件过大，请选择本工具导出的 JSON 文件。' }
        }
        rawText = await readFile(res.filePaths[0], 'utf8')
      } catch {
        return { cancelled: false, ok: false, error: '无法读取备份文件，请检查权限后重试。' }
      }
    }
    try {
      const parsed = JSON.parse(rawText)
      const cleanedState = validateBackupPayload(parsed, { mapKeys })
      return { cancelled: false, ok: true, state: cleanedState }
    } catch {
      return { cancelled: false, ok: false, error: '备份无效，请选择本工具导出的 JSON 文件。' }
    }
  })

  handleTrusted('guide:prefs-update', (_event, partial) => applyPrefsUpdate(partial))

  handleTrusted('guide:open-data-dir', async () => {
    if (testHooks?.openDataDir) {
      testHooks.openDataDir(resolvedData.dir)
      return { ok: true, path: resolvedData.dir }
    }
    const err = await shell.openPath(resolvedData.dir)
    return err ? { ok: false, error: err } : { ok: true, path: resolvedData.dir }
  })

  handleTrusted('guide:open-external', async (_event, url) => {
    if (!isAllowedExternalUrl(url)) {
      return { ok: false, error: '仅允许打开 HTTPS 外部链接。' }
    }
    if (testHooks?.openExternal) {
      testHooks.openExternal(url)
      return { ok: true }
    }
    await shell.openExternal(url)
    return { ok: true }
  })

  handleTrusted('guide:check-update', async () => {
    if (testHooks?.checkUpdate) return testHooks.checkUpdate(APP_VERSION)
    return checkForUpdate({
      currentVersion: APP_VERSION,
      request: (url, init) => net.fetch(url, init),
    })
  })

  handleTrusted('guide:read-license', async (_event, name) => {
    if (name !== 'lucide.txt' && name !== 'tarkov-dev.txt') {
      throw new Error('Invalid license file')
    }
    const text = await readFile(join(webRoot, name), 'utf8')
    return { name, text }
  })

  // Create main window with clamped multi-monitor geometry
  const displays = screen.getAllDisplays()
  const primaryDisplay = screen.getPrimaryDisplay()
  const clamped = clampWindowBounds(currentPrefs.bounds, displays, primaryDisplay)

  win = new BrowserWindow({
    x: clamped.x,
    y: clamped.y,
    width: clamped.width,
    height: clamped.height,
    minWidth: 360,
    minHeight: 540,
    title: 'Tarkov-Guide',
    backgroundColor: '#121719',
    autoHideMenuBar: true,
    icon: resourceFile(join('build', 'icon.ico')),
    alwaysOnTop: Boolean(currentPrefs.alwaysOnTop),
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedWindowUrl(targetUrl, 'main')) {
      event.preventDefault()
    }
  })
  win.webContents.on('did-finish-load', () => {
    if (currentPrefs?.alwaysOnTop) applyAlwaysOnTop(true)
  })

  win.once('ready-to-show', () => {
    if (currentPrefs.maximized) win.maximize()
    if (process.env.TARKOV_GUIDE_START_HIDDEN !== '1') {
      win.show()
    }
    refreshTrayMenu()
  })

  win.on('move', scheduleSaveBounds)
  win.on('resize', scheduleSaveBounds)
  win.on('maximize', scheduleSaveBounds)
  win.on('unmaximize', scheduleSaveBounds)
  win.on('show', refreshTrayMenu)
  win.on('hide', refreshTrayMenu)
  win.on('minimize', refreshTrayMenu)
  win.on('restore', refreshTrayMenu)

  win.on('close', (event) => {
    if (!quitRequested && !forceQuit && currentPrefs.closeToTray) {
      event.preventDefault()
      win.hide()
      refreshTrayMenu()
      return
    }
    if (!forceQuit && !flushOrPromptQuit()) {
      event.preventDefault()
      quitRequested = false
      return
    }
    forceQuit = true
    saveOverlayBoundsImmediate()
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
  })

  win.on('session-end', () => {
    forceQuit = true
    saveBoundsImmediate()
    saveOverlayBoundsImmediate()
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
    try {
      stateStore.flushSync()
    } catch {}
  })

  // Windows may cancel logoff after query-session-end: flush safely without sticking forceQuit = true.
  win.on('query-session-end', () => {
    saveBoundsImmediate()
    saveOverlayBoundsImmediate()
    try {
      stateStore.flushSync()
    } catch {}
  })

  createTray()
  applyHotkey()

  if (process.env.TARKOV_GUIDE_DISABLE_WATCH !== '1') {
    watcher = watchHub({
      logs: detected.logs,
      logDirectories,
      directories,
      onChange: (reason) => {
        void pushStatus(reason)
      },
    })
    watcher.reconcile()
  }

  if (TEST_MODE) {
    globalThis.__tarkovDesktopApp = {
      win,
      getPrefs: () => currentPrefs,
      getHotkeyStatus: () => hotkeyStatus,
      getOverlayWindow: () => overlayWin,
      isOverlayVisible: () => isOverlayVisible(),
      toggleOverlay: () => toggleOverlay(),
      toggleOverlayLock: () => toggleOverlayLock(),
      resetOverlayBounds: () => resetOverlayBounds(),
      getTrayMenuLabels: () => [...trayMenuLabels],
      getOverlayClickThroughApplied: () => overlayClickThroughApplied,
      toggleVisibility: () => toggleWindowVisibility(),
      applyPrefsUpdate: (p) => applyPrefsUpdate(p),
      getDataDir: () => resolvedData.dir,
      getStateStore: () => stateStore,
      getTaskFeed: () => tasksCatalog,
      getPriceScheduler: () => priceScheduler,
      getItemIconCache: () => itemIconCache,
      startPriceScheduler: () => priceScheduler?.start(),
      triggerPowerResume: () => priceScheduler?.onResume(),
      pushStatus: (reason = 'watch') => pushStatus(reason),
      reconcileWatchers: () => watcher?.reconcile(),
      getWatchedPaths: () => watcher?.activePaths?.() || [],
      resetInitialTaskSync: () => {
        initialTaskLogSynced = false
      },
      resetStartupCatalogCheck: () => {
        startupCatalogChecked = false
      },
      requestUserQuit: () => requestUserQuit(),
      quitNow: () => {
        forceQuit = true
        app.quit()
      },
    }
  }

  await win.loadURL('app://guide/')

  if (process.env.TARKOV_GUIDE_DISABLE_AUTO_PRICE !== '1') {
    priceScheduler.start()
  }
}

app.on('second-instance', () => {
  showAndFocusWindow()
})

app.on('before-quit', (event) => {
  quitRequested = true
  if (!forceQuit && !flushOrPromptQuit()) {
    event.preventDefault()
    quitRequested = false
    return
  }
  forceQuit = true
  saveOverlayBoundsImmediate()
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  if (priceScheduler) {
    priceScheduler.stop()
    priceScheduler = null
  }
  if (watcher) {
    watcher.close()
    watcher = null
  }
  if (tray && !tray.isDestroyed()) {
    tray.destroy()
    tray = null
  }
})

app.on('window-all-closed', () => {
  app.quit()
})

app.whenReady().then(() => {
  powerMonitor.on('resume', () => {
    priceScheduler?.onResume()
  })
  powerMonitor.on('shutdown', () => {
    forceQuit = true
    saveBoundsImmediate()
    saveOverlayBoundsImmediate()
    try {
      stateStore?.flushSync()
    } catch {}
  })
  return init()
}).catch((err) => {
  console.error('Failed to start Tarkov-Guide:', err)
  app.exit(1)
})
