import { preferenceToggles, shortcutKeys } from '../web/desktop-defaults.js'
import { globalShortcut } from 'electron'
import { existsSync } from 'node:fs'
import { clampOverlayOpacity, createWindowStateStore, normalizeAccelerator } from '../src/window-state.mjs'

const shortcuts = Object.entries(shortcutKeys)

export function createPreferences({ file, actions, onChange, testHooks }) {
  // Capture this before the first resize writes window.json. Older profiles have no guide flag.
  const firstRun = !existsSync(file)
  const store = createWindowStateStore(file)
  let prefs = store.load()
  let hotkeys = {}

  function register() {
    globalShortcut.unregisterAll()
    const status = {}
    for (const [slot, key] of shortcuts) {
      const hotkey = prefs[key]
      const enabled = Boolean(prefs[key + 'Enabled'] && hotkey)
      let registered = false
      if (enabled) {
        try {
          registered = testHooks?.registerHotkey
            ? Boolean(testHooks.registerHotkey(hotkey, slot))
            : globalShortcut.register(hotkey, actions[slot])
        } catch {}
      }
      const error = enabled && !registered ? '快捷键 ' + hotkey + ' 已被其他程序占用，请更换组合键。' : ''
      status[slot] = { enabled, hotkey, registered, error }
    }
    hotkeys = { ...status.main, ...status }
  }

  function persist(fields) {
    prefs = store.update(fields)
  }

  function update(partial) {
    const fail = (error) => ({ ok: false, error, prefs, hotkeyStatus: hotkeys })
    const next = {}
    for (const key of preferenceToggles) if (typeof partial?.[key] === 'boolean') next[key] = partial[key]
    if (Number.isFinite(partial?.overlayOpacity)) next.overlayOpacity = clampOverlayOpacity(partial.overlayOpacity)
    for (const [, key] of shortcuts) {
      if (typeof partial?.[key] !== 'string') continue
      const normalized = normalizeAccelerator(partial[key])
      if (!normalized) return fail('快捷键格式无效，请使用组合键（如 Alt+M、Ctrl+Shift+M）或功能键（F1-F12）。')
      next[key] = normalized
    }
    const proposed = { ...prefs, ...next }
    const changed = (key) => proposed[key] !== prefs[key]
    const keysChanged = shortcuts.some(([, key]) => changed(key) || changed(key + 'Enabled'))
    if (keysChanged) {
      const enabled = shortcuts.filter(([, key]) => proposed[key + 'Enabled']).map(([, key]) => proposed[key])
      if (new Set(enabled).size !== enabled.length) {
        return fail('已启用的快捷键不能重复，请为主窗口、悬浮小窗和鼠标穿透设置不同组合键。')
      }
    }
    const overlayChanged = keysChanged || ['overlayOpacity', 'overlayClickThrough', 'overlayFollowRaid'].some(changed)
    persist(next)
    if (keysChanged) register()
    onChange(next, overlayChanged)
    return { ok: true, prefs, hotkeyStatus: hotkeys }
  }

  return {
    get current() { return { ...prefs, firstRun } },
    get hotkeys() { return hotkeys },
    register, update, persist,
    resetOverlay(bounds) {
      const fields = { overlayBounds: bounds, overlayClickThrough: false }
      persist(fields)
      onChange(fields, true)
    },
    close: () => globalShortcut.unregisterAll(),
  }
}
