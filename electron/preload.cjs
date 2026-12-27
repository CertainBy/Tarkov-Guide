'use strict'

const { contextBridge, ipcRenderer } = require('electron')

const listen = (channel, listener) => {
  if (typeof listener !== 'function') return () => {}
  const handler = (_event, payload) => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = Object.freeze({
  bootstrap: () => ipcRenderer.invoke('guide:bootstrap'),
  getStatus: () => ipcRenderer.invoke('guide:status'),
  markInitialTaskSync: () => ipcRenderer.invoke('guide:mark-initial-task-sync'),
  changeScreenshotFolder: (payload) => ipcRenderer.invoke('guide:screenshot-folder', payload),
  changeLogFolder: (payload) => ipcRenderer.invoke('guide:log-folder', payload),
  getPrices: () => ipcRenderer.invoke('guide:prices-get'),
  getPriceStatus: () => ipcRenderer.invoke('guide:prices-status'),
  updatePrices: () => ipcRenderer.invoke('guide:prices-update'),
  getTaskCatalog: () => ipcRenderer.invoke('guide:tasks-catalog-get'),
  updateTaskCatalog: (options) => ipcRenderer.invoke('guide:tasks-catalog-update', options),
  resetTaskCatalog: () => ipcRenderer.invoke('guide:tasks-catalog-reset'),
  saveState: (state) => ipcRenderer.invoke('guide:state-save', state),
  saveStateNow: (state) => ipcRenderer.invoke('guide:state-save-now', state),
  flushState: () => ipcRenderer.invoke('guide:state-flush'),
  reloadState: () => ipcRenderer.invoke('guide:state-reload'),
  exportBackup: (state) => ipcRenderer.invoke('guide:backup-export', state),
  importBackup: () => ipcRenderer.invoke('guide:backup-import'),
  updatePrefs: (partial) => ipcRenderer.invoke('guide:prefs-update', partial),
  openDataDir: () => ipcRenderer.invoke('guide:open-data-dir'),
  openExternal: (url) => ipcRenderer.invoke('guide:open-external', url),
  checkUpdate: () => ipcRenderer.invoke('guide:check-update'),
  readLicense: (name) => ipcRenderer.invoke('guide:read-license', name),
  toggleOverlay: () => ipcRenderer.invoke('guide:overlay-toggle'),
  sendToOverlay: (snapshot) => ipcRenderer.invoke('guide:overlay-send', snapshot),
  syncOverlayContext: (snapshot) => ipcRenderer.invoke('guide:overlay-sync-context', snapshot),
  resetOverlayBounds: () => ipcRenderer.invoke('guide:overlay-reset-bounds'),
  onOverlayStateChanged: (listener) => listen('guide:overlay-state-changed', listener),
  onPrefsChanged: (listener) => listen('guide:prefs-changed', listener),
  onStatusUpdated: (listener) => listen('guide:status-updated', listener),
  onTaskCatalogChanged: (listener) => listen('guide:tasks-catalog-changed', listener),
  onPricesUpdated: (listener) => listen('guide:prices-updated', listener),
})

contextBridge.exposeInMainWorld('tarkovGuide', api)
