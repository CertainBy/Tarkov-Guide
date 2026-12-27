import { ipcMain } from 'electron'
import { isTrustedIpcSender } from '../src/protocol-assets.mjs'

// Resolve the live frame on each request. Both windows can reload, and the
// overlay can be created after these handlers are registered.
export function windowIpc(role, getWindow) {
  return (channel, handler) => {
    ipcMain.handle(channel, async (event, ...args) => {
      const win = getWindow()
      const expectedFrame = win && !win.isDestroyed() ? win.webContents.mainFrame : null
      if (!isTrustedIpcSender({ senderFrame: event.senderFrame, expectedFrame, role })) {
        throw new Error('Untrusted IPC sender')
      }
      return handler(event, ...args)
    })
  }
}
