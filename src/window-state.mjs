import { readFileSync } from 'node:fs'
import { writeAtomicSync } from './data-dir.mjs'

export const DEFAULT_WINDOW_PREFS = Object.freeze({
  bounds: Object.freeze({ width: 1360, height: 860 }),
  maximized: false,
  alwaysOnTop: false,
  closeToTray: false,
  hotkeyEnabled: true,
  hotkey: 'Alt+M',
  taskLogAutoRefresh: true,
  taskCatalogAutoUpdate: false,
  onlineTaskGuides: false,
  priceAutoRefresh: true,
  overlayBounds: Object.freeze({ width: 460, height: 380 }),
  overlayOpacity: 0.9,
  overlayClickThrough: false,
  overlayFollowRaid: true,
  overlayHotkeyEnabled: true,
  overlayHotkey: 'Alt+N',
  overlayLockHotkeyEnabled: true,
  overlayLockHotkey: 'Alt+L',
})

const modifiers = ['Ctrl', 'Alt', 'Shift', 'Super']
const aliases = new Map([
  ['ctrl', 'Ctrl'],
  ['control', 'Ctrl'],
  ['commandorcontrol', 'Ctrl'],
  ['cmdorctrl', 'Ctrl'],
  ['alt', 'Alt'],
  ['option', 'Alt'],
  ['shift', 'Shift'],
  ['super', 'Super'],
  ['meta', 'Super'],
  ['win', 'Super'],
])
const namedKeys = ['Space', 'Tab', 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right']
const punctuation = "`-=[]\\;',./"

export function normalizeAccelerator(input) {
  if (typeof input !== 'string') return null
  const parts = input.split('+').map((v) => v.trim().toLowerCase())
  const last = parts.pop()
  if (!last) return null
  const active = new Set()
  for (const part of parts) {
    const modifier = aliases.get(part)
    if (!modifier || active.has(modifier)) return null
    active.add(modifier)
  }
  const fn = /^f(?:[1-9]|1\d|2[0-4])$/.test(last)
  if (!fn && !active.size) return null
  const key = fn || /^[a-z0-9]$/.test(last) || (last.length === 1 && punctuation.includes(last))
    ? last.toUpperCase()
    : namedKeys.find((k) => k.toLowerCase() === last)
  if (!key) return null
  return [...modifiers.filter((m) => active.has(m)), key].join('+')
}

export function clampOverlayOpacity(value, fallback = DEFAULT_WINDOW_PREFS.overlayOpacity) {
  const number = Number.isFinite(value) ? value : fallback
  return Math.round(Math.max(0.5, Math.min(1, number)) * 100) / 100
}

function size(n, fallback) {
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : fallback
}

function validArea(area) {
  return Number.isFinite(area?.x) && Number.isFinite(area.y) && size(area.width, 0) && size(area.height, 0)
}

export function clampWindowBounds(saved, displays = [], primaryDisplay = null, defaults = DEFAULT_WINDOW_PREFS.bounds, minimum = null) {
  const width = Math.max(minimum?.width || 1, size(saved?.width, defaults.width))
  const height = Math.max(minimum?.height || 1, size(saved?.height, defaults.height))
  const x = saved?.x
  const y = saved?.y
  const areas = displays.map((display) => display?.workArea).filter(validArea)
  const primary = validArea(primaryDisplay?.workArea) ? primaryDisplay.workArea : areas[0]
  if (!primary) return { x: 0, y: 0, width, height }

  let best = null
  let largest = 0
  if (Number.isFinite(x) && Number.isFinite(y)) {
    for (const area of areas.length ? areas : [primary]) {
      if (y < area.y - 8 || y > area.y + area.height - 40) continue
      const w = Math.min(x + width, area.x + area.width) - Math.max(x, area.x)
      const h = Math.min(y + height, area.y + area.height) - Math.max(y, area.y)
      if (w >= 120 && h >= 80 && w * h > largest) {
        best = area
        largest = w * h
      }
    }
  }

  const target = best || primary
  const w = Math.max(minimum?.width || 1, Math.min(width, target.width))
  const h = Math.max(minimum?.height || 1, Math.min(height, target.height))
  const left = best ? Math.max(0, Math.min(x - target.x, target.width - w)) : (target.width - w) / 2
  const top = best ? Math.max(0, Math.min(y - target.y, target.height - h)) : (target.height - h) / 2
  return { x: Math.round(target.x + left), y: Math.round(target.y + top), width: w, height: h }
}

function preferences(input, previous = DEFAULT_WINDOW_PREFS) {
  const prefs = structuredClone(previous)
  for (const key of [
    'maximized', 'alwaysOnTop', 'closeToTray', 'hotkeyEnabled',
    'taskLogAutoRefresh', 'taskCatalogAutoUpdate', 'onlineTaskGuides', 'priceAutoRefresh',
  ]) {
    if (typeof input?.[key] === 'boolean') prefs[key] = input[key]
  }
  for (const key of ['overlayClickThrough', 'overlayFollowRaid', 'overlayHotkeyEnabled', 'overlayLockHotkeyEnabled']) {
    if (typeof input?.[key] === 'boolean') prefs[key] = input[key]
  }
  prefs.overlayOpacity = clampOverlayOpacity(input?.overlayOpacity, previous.overlayOpacity)
  prefs.overlayHotkey = normalizeAccelerator(input?.overlayHotkey) || previous.overlayHotkey
  prefs.overlayLockHotkey = normalizeAccelerator(input?.overlayLockHotkey) || previous.overlayLockHotkey
  prefs.hotkey = normalizeAccelerator(input?.hotkey) || previous.hotkey
  const bounds = input?.bounds
  if (bounds) {
    for (const key of ['width', 'height']) prefs.bounds[key] = size(bounds[key], previous.bounds[key])
    if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
      prefs.bounds.x = Math.round(bounds.x)
      prefs.bounds.y = Math.round(bounds.y)
    }
  }
  const overlayBounds = input?.overlayBounds
  if (overlayBounds) {
    prefs.overlayBounds.width = Math.max(260, size(overlayBounds.width, previous.overlayBounds.width))
    prefs.overlayBounds.height = Math.max(220, size(overlayBounds.height, previous.overlayBounds.height))
    if (Number.isFinite(overlayBounds.x) && Number.isFinite(overlayBounds.y)) {
      prefs.overlayBounds.x = Math.round(overlayBounds.x)
      prefs.overlayBounds.y = Math.round(overlayBounds.y)
    }
  }
  return prefs
}

export function createWindowStateStore(filePath) {
  let current = DEFAULT_WINDOW_PREFS
  return {
    load() {
      try {
        current = preferences(JSON.parse(readFileSync(filePath, 'utf8')))
      } catch {
        current = DEFAULT_WINDOW_PREFS
      }
      return structuredClone(current)
    },
    update(partial) {
      const next = preferences(partial, current)
      writeAtomicSync(filePath, JSON.stringify(next))
      current = next
      return structuredClone(current)
    },
  }
}
