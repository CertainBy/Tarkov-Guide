import {
  app,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  protocol,
  shell,
  Tray,
} from 'electron'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectGameFoldersAsync } from '../src/guide-monitor.mjs'
import { logFolders, screenshotFolders } from '../src/screenshot-folders.mjs'
import { registerCatalogs } from './catalogs.mjs'
import { createStatusStream } from '../src/status-stream.mjs'
import { createScreenshotCleanup } from '../src/screenshot-cleanup.mjs'
import { createOverlay } from './overlay-window.mjs'
import { createPreferences } from './preferences.mjs'
import { createDesktopMonitor } from '../src/desktop-monitor.mjs'
import { dataPaths, migrateLegacyDataDir, resolveDataDir } from '../src/data-dir.mjs'
import { createStateStore } from '../src/state-store.mjs'
import { createMainWindow } from './windows.mjs'
import { registerAssets } from './protocol.mjs'
import { registerShellIpc } from './shell-ipc.mjs'
import { windowIpc } from './ipc.mjs'
import { registerProgressIpc } from './progress-ipc.mjs'
import { registerStatusIpc } from './status-ipc.mjs'
import { registerBackupIpc } from './backup-ipc.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appRoot = join(__dirname, '..')
const webRoot = join(appRoot, 'web')
const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'))
const APP_VERSION = pkg.version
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
let overlay = null
let tray = null
let desktopMonitor = null
let priceScheduler = null
let statusStream = null
let quitRequested = false
let forceQuit = false
let mainWindow = null
let stateStore = null
let preferences = null
let trayMenuLabels = []

function resourceFile(relativePath) {
  return app.isPackaged ? join(process.resourcesPath, relativePath) : join(appRoot, relativePath)
}

function loadMapsKeys() {
  const maps = JSON.parse(readFileSync(join(webRoot, 'maps.json'), 'utf8'))
  return Object.keys(maps)
}

function sendMain(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function emitPrefsChanged() {
  sendMain('guide:prefs-changed', { prefs: preferences.current, hotkeyStatus: preferences.hotkeys })
}

function flushOrPromptQuit() {
  mainWindow?.saveBoundsImmediate()
  overlay?.flushBounds()
  if (!stateStore) return true
  try {
    stateStore.flushSync()
    return true
  } catch (err) {
    if (testHooks?.onFlushError) {
      return Boolean(testHooks.onFlushError(err?.message || '保存失败'))
    }
    if (win && !win.isDestroyed()) mainWindow?.showAndFocusWindow()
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
    { label: visible ? '隐藏主窗口' : '显示主窗口', click: () => mainWindow.toggleWindowVisibility() },
    { label: '主窗口置顶', type: 'checkbox', checked: Boolean(preferences.current?.alwaysOnTop), click: (item) => preferences.update({ alwaysOnTop: item.checked }) },
    { type: 'separator' },
    {
      label: (overlay.visible() ? '隐藏' : '显示') + '悬浮小窗' +
        (preferences.hotkeys.overlay?.registered ? ' (' + preferences.hotkeys.overlay.hotkey + ')' : ''),
      click: () => overlay.toggle(),
    },
    { label: '悬浮小窗鼠标穿透', type: 'checkbox', checked: Boolean(preferences.current?.overlayClickThrough), click: () => overlay.toggleLock() },
    { label: '重置悬浮小窗位置', click: () => overlay.resetBounds() },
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
  tray.on('click', () => mainWindow.toggleWindowVisibility())
  refreshTrayMenu()
}

function directoryPicker(title, testKey) {
  return async (initial) => {
    if (testHooks?.[testKey]) return (await testHooks[testKey](initial)) || ''
    const res = await dialog.showOpenDialog(win, {
      title,
      defaultPath: initial || undefined,
      properties: ['openDirectory'],
    })
    return res.canceled || !res.filePaths?.[0] ? '' : res.filePaths[0]
  }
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
    })
  } catch (error) {
    console.warn('Failed to migrate legacy Tarkov-Guide data:', error)
  }
  const paths = dataPaths(resolvedData.dir)

  stateStore = createStateStore(paths.state, { debounceMs: 250 })
  const handleTrusted = windowIpc('main', () => win)
  const progress = registerProgressIpc(handleTrusted, stateStore)
  const cleanup = createScreenshotCleanup({
    trashItem: (path) => TEST_MODE ? testHooks.trashItem(path) : shell.trashItem(path),
  })
  preferences = createPreferences({
    file: paths.window, testHooks,
    actions: {
      main: () => mainWindow.toggleWindowVisibility(),
      overlay: () => overlay.toggle(),
      overlayLock: () => overlay.toggleLock(),
    },
    onChange(fields, overlayChanged) {
      if ('alwaysOnTop' in fields) mainWindow.applyAlwaysOnTop(fields.alwaysOnTop)
      if ('priceAutoRefresh' in fields) priceScheduler?.setEnabled(fields.priceAutoRefresh)
      if ('autoDeleteScreenshots' in fields) cleanup.setEnabled(fields.autoDeleteScreenshots)
      if (overlayChanged) overlay.refresh()
      refreshTrayMenu()
      emitPrefsChanged()
    },
  })

  cleanup.setEnabled(preferences.current.autoDeleteScreenshots)
  const detected = await detectGameFoldersAsync()
  const defaultShots = process.env.TARKOV_GUIDE_DEFAULT_SHOTS
    ? process.env.TARKOV_GUIDE_DEFAULT_SHOTS.split(';').filter(Boolean)
    : detected.defaults

  const directories = screenshotFolders({
    config: paths.screenshots,
    defaults: defaultShots,
    override: detected.override,
    picker: directoryPicker('选择塔科夫截图文件夹', 'pickFolder'),
  })

  const logDirectories = logFolders({
    config: paths.logs,
    defaultLog: detected.logs,
    override: detected.logOverride,
    picker: directoryPicker('选择塔科夫游戏日志目录（或游戏安装目录）', 'pickLogFolder'),
  })

  const mapKeys = loadMapsKeys()
  const catalogs = registerCatalogs(handleTrusted, {
    paths, mapKeys, webRoot, version: APP_VERSION, preferences, testHooks, send: sendMain,
  })
  priceScheduler = catalogs.priceScheduler

  desktopMonitor = createDesktopMonitor({
    logDirectories, directories, cleanup,
    watch: process.env.TARKOV_GUIDE_DISABLE_WATCH !== '1',
    onChange: (kind, paths) => statusStream.push(kind, paths && { kind, paths }),
  })
  statusStream = createStatusStream({
    cleanup,
    scan: (changes) => testHooks?.getStatus ? testHooks.getStatus() : desktopMonitor.scan(changes),
    sendMain(envelope) {
      if (!progress.reloading()) sendMain('guide:status-updated', envelope)
    },
    sendOverlay(envelope) {
      overlay.sendStatus(envelope)
    },
  })

  overlay = createOverlay({
    handleTrusted, preferences, statusStream, showAndFocusWindow: () => mainWindow.showAndFocusWindow(),
    isQuitting: () => quitRequested || forceQuit,
    notify(state) {
      sendMain('guide:overlay-state-changed', state)
      refreshTrayMenu()
    },
  })
  registerAssets({ webRoot, paths, itemIconCache: catalogs.itemIconCache, testHooks })

  const taskSync = registerStatusIpc(handleTrusted, { statusStream, desktopMonitor, directories, logDirectories })
  handleTrusted('guide:bootstrap', async () => {
    return {
      version: APP_VERSION,
      dataDir: resolvedData.dir,
      dataDirSource: resolvedData.source,
      ...progress.bootstrap(),
      prefs: preferences.current,
      hotkeyStatus: preferences.hotkeys,
      overlayVisible: overlay.visible(),
      initialTaskLogSynced: taskSync.synced(),
      ...await catalogs.bootstrap(),
    }
  })

  registerBackupIpc(handleTrusted, { paths, mapKeys, testHooks })
  registerShellIpc(handleTrusted, { dataDir: paths.dir, version: APP_VERSION, webRoot, testHooks })

  handleTrusted('guide:prefs-update', (_event, partial) => preferences.update(partial))

  mainWindow = createMainWindow({ preferences, icon: resourceFile(join('build', 'icon.ico')), refreshTrayMenu })
  win = mainWindow.win
  win.on('close', (event) => {
    if (!quitRequested && !forceQuit && preferences.current.closeToTray) {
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
    overlay.destroy()
  })

  win.on('session-end', () => {
    forceQuit = true
    mainWindow?.saveBoundsImmediate()
    overlay.destroy()
    try {
      stateStore.flushSync()
    } catch {}
  })

  // Windows may cancel logoff after query-session-end: flush safely without sticking forceQuit = true.
  win.on('query-session-end', () => {
    mainWindow?.saveBoundsImmediate()
    overlay?.flushBounds()
    try {
      stateStore.flushSync()
    } catch {}
  })

  preferences.register()
  createTray()

  statusStream.start()
  await desktopMonitor.reconcile()

  if (TEST_MODE) {
    globalThis.__tarkovDesktopApp = {
      win,
      getPrefs: () => preferences.current,
      getHotkeyStatus: () => preferences.hotkeys,
      getOverlayWindow: overlay.getWindow,
      isOverlayVisible: () => overlay.visible(),
      toggleOverlay: () => overlay.toggle(),
      toggleOverlayLock: () => overlay.toggleLock(),
      resetOverlayBounds: () => overlay.resetBounds(),
      getTrayMenuLabels: () => [...trayMenuLabels],
      getOverlayClickThroughApplied: overlay.clickThrough,
      toggleVisibility: () => mainWindow.toggleWindowVisibility(),
      applyPrefsUpdate: (p) => preferences.update(p),
      getDataDir: () => resolvedData.dir,
      getStateStore: () => stateStore,
      getTaskFeed: () => catalogs.tasksCatalog,
      getPriceScheduler: () => priceScheduler,
      getItemIconCache: () => catalogs.itemIconCache,
      startPriceScheduler: () => priceScheduler?.start(),
      triggerPowerResume: () => priceScheduler?.onResume(),
      pushStatus: statusStream.push,
      reconcileWatchers: desktopMonitor.reconcile,
      getWatchedPaths: desktopMonitor.activePaths,
      scannerThreaded: desktopMonitor.threaded,
      resetInitialTaskSync: taskSync.reset,
      resetStartupCatalogCheck: catalogs.resetStartupCatalogCheck,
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
  mainWindow?.showAndFocusWindow()
})

app.on('before-quit', (event) => {
  quitRequested = true
  if (!forceQuit && !flushOrPromptQuit()) {
    event.preventDefault()
    quitRequested = false
    return
  }
  forceQuit = true
  overlay?.destroy()
})

app.on('will-quit', () => {
  preferences?.close()
  if (priceScheduler) {
    priceScheduler.stop()
    priceScheduler = null
  }
  statusStream?.close()
  void desktopMonitor?.close()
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
    void statusStream?.push('resume')
  })
  powerMonitor.on('shutdown', () => {
    forceQuit = true
    mainWindow?.saveBoundsImmediate()
    overlay?.flushBounds()
    try {
      stateStore?.flushSync()
    } catch {}
  })
  return init()
}).catch((err) => {
  console.error('Failed to start Tarkov-Guide:', err)
  app.exit(1)
})
