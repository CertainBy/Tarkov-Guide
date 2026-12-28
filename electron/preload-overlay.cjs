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
  startDrag: (edge) => ipcRenderer.invoke('overlay:drag-start', edge),
  drag: (dx, dy, end) => ipcRenderer.invoke('overlay:drag', dx, dy, end),
  sizeStep: (step) => ipcRenderer.invoke('overlay:size-step', step),
  detail: (request) => ipcRenderer.invoke('overlay:detail', request),
  onDetailClosed: (listener) => listen('overlay:detail-closed', listener),
  onSnapshot: (listener) => listen('overlay:snapshot', listener),
  onPrefsChanged: (listener) => listen('overlay:prefs-changed', listener),
  onStatusUpdated: (listener) => listen('overlay:status-updated', listener),
}))
