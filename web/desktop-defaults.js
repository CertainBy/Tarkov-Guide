// These preferences are managed by the main window. Window bounds, maximized
// state and the overlay's restricted IPC projection remain separate.
export const desktopDefaults = Object.freeze({
  alwaysOnTop: false,
  closeToTray: false,
  quickStartSeen: false,
  autoDeleteScreenshots: false,
  pinnedTasksOnly: false,
  hotkeyEnabled: true,
  hotkey: 'Alt+M',
  taskLogAutoRefresh: true,
  taskCatalogAutoUpdate: false,
  onlineTaskGuides: false,
  priceAutoRefresh: true,
  overlayOpacity: 0.9,
  overlayClickThrough: false,
  overlayFollowRaid: true,
  overlayHotkeyEnabled: true,
  overlayHotkey: 'Alt+N',
  overlayLockHotkeyEnabled: true,
  overlayLockHotkey: 'Alt+L',
})
export const preferenceToggles = Object.freeze(Object.keys(desktopDefaults)
  .filter((key) => typeof desktopDefaults[key] === 'boolean'))
export const shortcutKeys = Object.freeze({
  main: 'hotkey', overlay: 'overlayHotkey', overlayLock: 'overlayLockHotkey',
})

export function opacityPercent(value, fallback = desktopDefaults.overlayOpacity) {
  const fraction = Number.isFinite(value) ? value : fallback
  return Math.round(Math.max(0.5, Math.min(1, fraction)) * 100)
}
