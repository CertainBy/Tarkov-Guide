import { screen } from 'electron'
import { clampWindowBounds, DEFAULT_WINDOW_PREFS } from '../src/window-state.mjs'
import { overlayPrefs, sanitizeOverlayContext } from '../src/overlay-data.mjs'
import { fitOverlay, overlayMinimum, resizeOverlay } from '../src/overlay-geometry.mjs'
import { createOverlayDetail } from './overlay-detail.mjs'
import { createGuideWindow } from './windows.mjs'
import { windowIpc } from './ipc.mjs'

export function createOverlay({ handleTrusted, preferences, statusStream, showAndFocusWindow, isQuitting, notify }) {
  let overlayWin = null
  let overlayBoundsTimer = null
  let overlayContext = null
  let overlayClickThroughApplied = false
  let overlayWantVisible = false
  let overlayLogicalSize = { width: DEFAULT_WINDOW_PREFS.overlayBounds.width, height: DEFAULT_WINDOW_PREFS.overlayBounds.height }
  let drag = null
  const detail = createOverlayDetail(() => overlayWin)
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
    if (overlayClickThroughApplied) {
      cancelInteraction()
      overlayWin.setIgnoreMouseEvents(true, { forward: true })
    } else overlayWin.setIgnoreMouseEvents(false)
  }

  function saveOverlayBoundsImmediate() {
    if (overlayBoundsTimer) { clearTimeout(overlayBoundsTimer); overlayBoundsTimer = null }
    if (!overlayWin || overlayWin.isDestroyed()) return
    try {
      preferences.persist({ overlayBounds: currentBounds() })
    } catch {}
  }

  function scheduleSaveOverlayBounds() {
    if (overlayBoundsTimer) clearTimeout(overlayBoundsTimer)
    overlayBoundsTimer = setTimeout(saveOverlayBoundsImmediate, 250)
  }

  function cancelInteraction() {
    detail.close()
    if (drag?.edge === 'move') fitToDisplay()
    drag = null
  }

  function currentBounds() {
    const [x, y] = overlayWin.getPosition()
    return { x, y, ...overlayLogicalSize }
  }

  function applyBounds(bounds) {
    // Keep requested DIP dimensions. Reading back fractional-DPI bounds on each
    // mousemove can grow a frameless window by a pixel at every step.
    overlayLogicalSize = { width: bounds.width, height: bounds.height }
    overlayWin.setBounds(bounds)
    scheduleSaveOverlayBounds()
  }

  function fitToDisplay() {
    if (!overlayWin || overlayWin.isDestroyed()) return
    drag = null
    const bounds = currentBounds()
    applyBounds(fitOverlay(bounds, screen.getDisplayMatching(bounds).workArea))
    detail.follow()
  }

  function createOverlayWindow() {
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin
    const displays = screen.getAllDisplays()
    const primaryDisplay = screen.getPrimaryDisplay()
    const bounds = clampWindowBounds(preferences.current.overlayBounds, displays, primaryDisplay, DEFAULT_WINDOW_PREFS.overlayBounds, overlayMinimum)
    overlayLogicalSize = { width: bounds.width, height: bounds.height }
    overlayWin = createGuideWindow('overlay', {
      ...bounds, frame: false, thickFrame: false, resizable: false, movable: true, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false,
      minWidth: overlayMinimum.width, minHeight: overlayMinimum.height, backgroundColor: '#0f1517', opacity: preferences.current.overlayOpacity,
    })
    overlayWin.setBounds(bounds)
    applyOverlayWindowPrefs()
    overlayWin.on('move', detail.follow)
    overlayWin.on('resize', detail.follow)
    overlayWin.webContents.on('did-start-loading', cancelInteraction)
    overlayWin.webContents.on('render-process-gone', cancelInteraction)
    screen.on('display-removed', fitToDisplay)
    screen.on('display-metrics-changed', fitToDisplay)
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
      cancelInteraction()
      saveOverlayBoundsImmediate()
      overlayWantVisible = false
      emitOverlayState()
    })
    overlayWin.on('closed', () => {
      screen.removeListener('display-removed', fitToDisplay)
      screen.removeListener('display-metrics-changed', fitToDisplay)
      cancelInteraction()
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
    const bounds = clampWindowBounds(null, [primary], primary, DEFAULT_WINDOW_PREFS.overlayBounds, overlayMinimum)
    cancelInteraction()
    preferences.resetOverlay(bounds)
    if (overlayWin && !overlayWin.isDestroyed()) applyBounds(bounds)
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
  const canInteract = () => isOverlayVisible() && !overlayClickThroughApplied
  handleTrustedOverlay('overlay:focus-main', () => {
    if (!canInteract()) return { ok: false }
    showAndFocusWindow()
    return { ok: true }
  })
  handleTrustedOverlay('overlay:detail', (_event, request) =>
    canInteract() && detail.update(request, overlayContext?.quests))

  handleTrustedOverlay('overlay:drag-start', (_event, edge) => {
    if (!canInteract() || !['move', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].includes(edge)) return false
    const start = currentBounds()
    drag = { start, edge, area: screen.getDisplayMatching(start).workArea }
    return true
  })
  handleTrustedOverlay('overlay:drag', (_event, dx, dy, end) => {
    if (!canInteract() || !drag || typeof end !== 'boolean' ||
        ![dx, dy].every((v) => Number.isInteger(v) && Math.abs(v) <= 32768)) return false
    const { start, edge, area } = drag
    if (end) drag = null
    if (edge === 'move') {
      // Allow crossing display boundaries while captured, then fit on release.
      const moved = { ...start, x: start.x + dx, y: start.y + dy }
      const target = screen.getDisplayMatching(moved).workArea
      const reachable = moved.x + moved.width >= target.x + 40 && moved.x <= target.x + target.width - 40 &&
        moved.y + 20 >= target.y && moved.y <= target.y + target.height - 20
      applyBounds(end || !reachable ? fitOverlay(moved, target) : moved)
    } else {
      applyBounds(resizeOverlay(start, edge, dx, dy, area))
    }
    return true
  })
  handleTrustedOverlay('overlay:size-step', (_event, step) => {
    if (!canInteract() || drag || ![-1, 1].includes(step)) return false
    const bounds = currentBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    applyBounds(fitOverlay({ ...bounds, width: bounds.width + step * 60, height: bounds.height + step * 48 }, area))
    return true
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
      cancelInteraction()
      saveOverlayBoundsImmediate()
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
    },
  }
}
