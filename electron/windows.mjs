import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { clampWindowBounds } from '../src/window-state.mjs'
import { isTrustedWindowUrl } from '../src/protocol-assets.mjs'

export function createGuideWindow(role, options) {
  const preload = { main: 'preload.cjs', overlay: 'preload-overlay.cjs', 'overlay-detail': 'preload-overlay-detail.cjs' }[role]
  const win = new BrowserWindow({
    ...options,
    webPreferences: {
      preload: join(import.meta.dirname, preload),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (role === 'overlay-detail' || !isTrustedWindowUrl(url, role)) event.preventDefault()
  })
  return win
}

export function createMainWindow({ preferences, icon, refreshTrayMenu }) {
  let boundsTimer
  // Create main window with clamped multi-monitor geometry
  const displays = screen.getAllDisplays()
  const primaryDisplay = screen.getPrimaryDisplay()
  const clamped = clampWindowBounds(preferences.current.bounds, displays, primaryDisplay)

  const win = createGuideWindow('main', {
    ...clamped,
    minWidth: 360,
    minHeight: 540,
    title: 'Tarkov-Guide',
    backgroundColor: '#121719',
    autoHideMenuBar: true,
    icon,
    alwaysOnTop: Boolean(preferences.current.alwaysOnTop),
    show: false,
  })

  win.webContents.on('did-finish-load', () => {
    if (preferences.current?.alwaysOnTop) applyAlwaysOnTop(true)
  })

  win.once('ready-to-show', () => {
    if (preferences.current.maximized) win.maximize()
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

  function showAndFocusWindow() {
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    refreshTrayMenu()
  }

  function toggleWindowVisibility() {
    if (!win || win.isDestroyed()) return
    if (win.isVisible() && !win.isMinimized()) win.hide()
    else showAndFocusWindow()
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

  function saveBoundsImmediate() {
    if (boundsTimer) {
      clearTimeout(boundsTimer)
      boundsTimer = null
    }
    if (win.isDestroyed()) return
    try {
      const bounds = win.getNormalBounds()
      const maximized = win.isMaximized()
      preferences.persist({ bounds, maximized })
    } catch {}
  }

  function scheduleSaveBounds() {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(saveBoundsImmediate, 250)
  }

  return { win, showAndFocusWindow, toggleWindowVisibility, applyAlwaysOnTop, saveBoundsImmediate }
}
