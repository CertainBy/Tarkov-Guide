'use strict'

const { contextBridge, ipcRenderer } = require('electron')

const listen = (channel, listener) => {
  if (typeof listener !== 'function') return () => {}
  const handler = (_event, payload) => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('tarkovOverlay', Object.freeze({
  bootstrap: () => ipcRenderer.invoke('overlay:bootstrap'),
  updatePrefs: (partial) => ipcRenderer.invoke('overlay:prefs-update', partial),
  hide: () => ipcRenderer.invoke('overlay:hide'),
  focusMain: () => ipcRenderer.invoke('overlay:focus-main'),
  moveBy: (dx, dy) => ipcRenderer.invoke('overlay:move-by', { dx, dy }),
  onSnapshot: (listener) => listen('overlay:snapshot', listener),
  onPrefsChanged: (listener) => listen('overlay:prefs-changed', listener),
  onStatusUpdated: (listener) => listen('overlay:status-updated', listener),
}))
