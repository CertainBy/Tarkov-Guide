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
import { FolderError, screenshotFolders } from '../src/screenshot-folders.mjs'
import { priceFeed } from '../src/price-feed.mjs'
import { createPriceScheduler } from '../src/price-scheduler.mjs'
import { createItemIconCache } from '../src/item-icon-cache.mjs'
import { taskFeed } from '../src/task-feed.mjs'
import { watchHub } from '../src/watch-hub.mjs'
import { dataPaths, migrateLegacyDataDir, resolveDataDir } from '../src/data-dir.mjs'
import { createStateStore, formatBackupPayload, sanitizeState, validateBackupPayload } from '../src/state-store.mjs'
import { clampWindowBounds, createWindowStateStore, normalizeAccelerator } from '../src/window-state.mjs'
import { checkForUpdate } from '../src/updater.mjs'
import {
  CSP_HEADER,
  isAllowedExternalUrl,
  isTrustedRendererUrl,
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
let stateStore = null
let windowStore = null
let currentPrefs = null
let hotkeyStatus = { enabled: true, hotkey: 'Alt+M', registered: false, error: '' }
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

function applyHotkey() {
  globalShortcut.unregisterAll()
  if (!currentPrefs.hotkeyEnabled || !currentPrefs.hotkey) {
    hotkeyStatus = {
      enabled: false,
      hotkey: currentPrefs.hotkey || 'Alt+M',
      registered: false,
      error: '',
    }
    return hotkeyStatus
  }
  if (testHooks?.registerHotkey) {
    const ok = Boolean(testHooks.registerHotkey(currentPrefs.hotkey))
    hotkeyStatus = {
      enabled: true,
      hotkey: currentPrefs.hotkey,
      registered: ok,
      error: ok ? '' : `快捷键 ${currentPrefs.hotkey} 已被其他程序占用，请更换组合键。`,
    }
    return hotkeyStatus
  }
  let ok = false
  try {
    ok = globalShortcut.register(currentPrefs.hotkey, toggleWindowVisibility)
  } catch {
    ok = false
  }
  hotkeyStatus = {
    enabled: true,
    hotkey: currentPrefs.hotkey,
    registered: ok,
    error: ok ? '' : `快捷键 ${currentPrefs.hotkey} 已被其他程序占用，请更换组合键。`,
  }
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
  if (typeof partial?.taskLogAutoRefresh === 'boolean') next.taskLogAutoRefresh = partial.taskLogAutoRefresh
  if (typeof partial?.taskCatalogAutoUpdate === 'boolean') next.taskCatalogAutoUpdate = partial.taskCatalogAutoUpdate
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

  const prevHotkey = currentPrefs.hotkey
  const prevHotkeyEnabled = currentPrefs.hotkeyEnabled
  currentPrefs = windowStore.update(next)

  if (typeof next.alwaysOnTop === 'boolean') {
    applyAlwaysOnTop(currentPrefs.alwaysOnTop)
  }
  if (currentPrefs.hotkey !== prevHotkey || currentPrefs.hotkeyEnabled !== prevHotkeyEnabled) {
    applyHotkey()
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
    {
      label: visible ? '隐藏窗口' : '显示窗口',
      click: () => toggleWindowVisibility(),
    },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: Boolean(currentPrefs?.alwaysOnTop),
      click: (item) => applyPrefsUpdate({ alwaysOnTop: item.checked }),
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => requestUserQuit(),
    },
  ])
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
    const mainFrame = win && !win.isDestroyed() ? win.webContents.mainFrame : null
    if (!event.senderFrame || event.senderFrame !== mainFrame || !isTrustedRendererUrl(event.senderFrame.url)) {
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

  const scan = monitor({ logs: detected.logs, directories })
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
    if (!win || win.isDestroyed() || awaitingReload) return
    try {
      const envelope = await readStatusSnapshot(reason)
      if (win && !win.isDestroyed() && !awaitingReload) {
        win.webContents.send('guide:status-updated', envelope)
      }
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
      initialTaskLogSynced,
      taskCatalog,
      priceStatus: priceScheduler.getStatus(),
    }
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
    [paths.state, paths.window, paths.prices, paths.tasks, paths.screenshots].map((p) =>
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
        name.startsWith('screenshots.txt.')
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
    if (!isTrustedRendererUrl(targetUrl)) {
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
  })

  win.on('session-end', () => {
    forceQuit = true
    saveBoundsImmediate()
    try {
      stateStore.flushSync()
    } catch {}
  })

  // Windows may cancel logoff after query-session-end: flush safely without sticking forceQuit = true.
  win.on('query-session-end', () => {
    saveBoundsImmediate()
    try {
      stateStore.flushSync()
    } catch {}
  })

  createTray()
  applyHotkey()

  if (process.env.TARKOV_GUIDE_DISABLE_WATCH !== '1') {
    watcher = watchHub({
      logs: detected.logs,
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
    try {
      stateStore?.flushSync()
    } catch {}
  })
  return init()
}).catch((err) => {
  console.error('Failed to start Tarkov-Guide:', err)
  app.exit(1)
})
