import { screen } from 'electron'
import { clampWindowBounds, DEFAULT_WINDOW_PREFS } from '../src/window-state.mjs'
import { overlayPrefs, sanitizeOverlayContext } from '../src/overlay-data.mjs'
import { createGuideWindow } from './windows.mjs'
import { windowIpc } from './ipc.mjs'

export function createOverlay({ handleTrusted, preferences, statusStream, showAndFocusWindow, isQuitting, notify }) {
  let overlayWin = null
  let overlayBoundsTimer = null
  let overlayContext = null
  let overlayClickThroughApplied = false
  let overlayWantVisible = false
  let overlayLogicalSize = { width: DEFAULT_WINDOW_PREFS.overlayBounds.width, height: DEFAULT_WINDOW_PREFS.overlayBounds.height }
  let overlayProgrammaticMove = false
  const handleTrustedOverlay = windowIpc('overlay', () => overlayWin)

  function isOverlayVisible() {
    return Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible())
  }

  function overlayState() {
    return {
      visible: isOverlayVisible(),
      clickThrough: preferences.current?.overlayClickThrough ?? DEFAULT_WINDOW_PREFS.overlayClickThrough,
      opacity: preferences.current?.overlayOpacity ?? DEFAULT_WINDOW_PREFS.overlayOpacity,
    }
  }

  function emitOverlayState() {
    notify(overlayState())
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('overlay:prefs-changed', { prefs: overlayPrefs(preferences.current, preferences.hotkeys) })
    }
  }

  function applyOverlayWindowPrefs() {
    if (!overlayWin || overlayWin.isDestroyed()) return
    overlayWin.setAlwaysOnTop(true, 'screen-saver')
    try { overlayWin.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true }) } catch {}
    overlayWin.setOpacity(preferences.current.overlayOpacity)
    overlayClickThroughApplied = Boolean(preferences.current.overlayClickThrough)
    if (overlayClickThroughApplied) overlayWin.setIgnoreMouseEvents(true, { forward: true })
    else overlayWin.setIgnoreMouseEvents(false)
  }

  function saveOverlayBoundsImmediate() {
    if (overlayBoundsTimer) { clearTimeout(overlayBoundsTimer); overlayBoundsTimer = null }
    if (!overlayWin || overlayWin.isDestroyed()) return
    try {
      const [x, y] = overlayWin.getPosition()
      preferences.persist({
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
    const bounds = clampWindowBounds(preferences.current.overlayBounds, displays, primaryDisplay, DEFAULT_WINDOW_PREFS.overlayBounds, { width: 260, height: 220 })
    overlayLogicalSize = { width: bounds.width, height: bounds.height }
    overlayWin = createGuideWindow('overlay', {
      ...bounds, frame: false, resizable: true, movable: true, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false,
      minWidth: 260, minHeight: 220, backgroundColor: '#0f1517', opacity: preferences.current.overlayOpacity,
    })
    // Normalize initial DPI-scaled frameless bounds once so the first drag never jumps or grows.
    overlayProgrammaticMove = true
    try { overlayWin.setBounds(bounds) } finally { overlayProgrammaticMove = false }
    applyOverlayWindowPrefs()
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
      if (!isQuitting()) {
        event.preventDefault()
        overlayWantVisible = false
        overlayWin.hide()
        return
      }
      saveOverlayBoundsImmediate()
    })
    overlayWin.on('show', () => {
      overlayWantVisible = true
      emitOverlayState()
    })
    overlayWin.on('hide', () => {
      overlayWantVisible = false
      emitOverlayState()
    })
    overlayWin.on('closed', () => {
      overlayWantVisible = false
      overlayWin = null
      emitOverlayState()
    })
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

  async function showOverlay(snapshot) {
    overlayWantVisible = true
    const target = createOverlayWindow()
    applyOverlayWindowPrefs()
    await waitForOverlayReady(target)
    if (overlayWantVisible && overlayWin === target && !target.isDestroyed()) {
      if (snapshot) target.webContents.send('overlay:snapshot', snapshot)
      target.showInactive()
    }
    emitOverlayState()
  }

  async function toggleOverlay() {
    if (isOverlayVisible() || overlayWantVisible) {
      overlayWantVisible = false
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide()
      emitOverlayState()
      return { ok: true, ...overlayState() }
    }
    await showOverlay()
    return { ok: true, ...overlayState() }
  }

  function toggleOverlayLock() {
    preferences.update({ overlayClickThrough: !preferences.current.overlayClickThrough })
    return preferences.current.overlayClickThrough
  }

  function resetOverlayBounds() {
    const primary = screen.getPrimaryDisplay()
    const bounds = clampWindowBounds(null, [primary], primary, DEFAULT_WINDOW_PREFS.overlayBounds, { width: 260, height: 220 })
    overlayLogicalSize = { width: bounds.width, height: bounds.height }
    preferences.resetOverlay(bounds)
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayProgrammaticMove = true
      try { overlayWin.setBounds(bounds) } finally { overlayProgrammaticMove = false }
    }
    return { ok: true, prefs: preferences.current, ...overlayState() }
  }

  handleTrusted('guide:overlay-toggle', () => toggleOverlay())
  handleTrusted('guide:overlay-send', async (_event, snapshot) => {
    const clean = sanitizeOverlayContext(snapshot)
    if (!clean) return { ok: false, error: '悬浮小窗地图数据无效。', ...overlayState() }
    overlayContext = { ...clean, explicit: true }
    await showOverlay(overlayContext)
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
    const statusEnvelope = await statusStream.overlayStatus()
    return { prefs: overlayPrefs(preferences.current, preferences.hotkeys), snapshot: overlayContext, statusEnvelope }
  })
  handleTrustedOverlay('overlay:prefs-update', (_event, partial) => {
    if (!partial || typeof partial !== 'object' || Array.isArray(partial) || Object.keys(partial).some((key) => !['overlayOpacity', 'overlayClickThrough', 'overlayFollowRaid'].includes(key))) {
      return { ok: false, error: '悬浮小窗只允许更新透明度、鼠标穿透和战局跟随设置。' }
    }
    if ('overlayOpacity' in partial && !Number.isFinite(partial.overlayOpacity)) return { ok: false, error: '透明度无效。' }
    for (const key of ['overlayClickThrough', 'overlayFollowRaid']) if (key in partial && typeof partial[key] !== 'boolean') return { ok: false, error: '悬浮小窗设置无效。' }
    const result = preferences.update(partial)
    if (!result.ok) return { ok: false, error: result.error }
    return { ok: true, prefs: overlayPrefs(preferences.current, preferences.hotkeys) }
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

  return {
    visible: isOverlayVisible,
    toggle: toggleOverlay,
    toggleLock: toggleOverlayLock,
    resetBounds: resetOverlayBounds,
    flushBounds: saveOverlayBoundsImmediate,
    clickThrough: () => overlayClickThroughApplied,
    getWindow: () => overlayWin,
    refresh() {
      applyOverlayWindowPrefs()
      emitOverlayState()
    },
    sendStatus(envelope) {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:status-updated', envelope)
    },
    destroy() {
      saveOverlayBoundsImmediate()
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
    },
  }
}
