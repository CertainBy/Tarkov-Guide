import { net, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isAllowedExternalUrl } from '../src/protocol-assets.mjs'
import { checkForUpdate } from '../src/updater.mjs'

export function registerShellIpc(handle, { dataDir, version, webRoot, testHooks }) {
  handle('guide:open-data-dir', async () => {
    if (testHooks?.openDataDir) {
      testHooks.openDataDir(dataDir)
      return { ok: true, path: dataDir }
    }
    const err = await shell.openPath(dataDir)
    return err ? { ok: false, error: err } : { ok: true, path: dataDir }
  })

  handle('guide:open-external', async (_event, url) => {
    if (!isAllowedExternalUrl(url)) {
      return { ok: false, error: '仅允许打开 HTTPS 外部链接。' }
    }
    if (testHooks?.openExternal) {
      testHooks.openExternal(url)
      return { ok: true }
    }
    await shell.openExternal(url)
    return { ok: true }
  })

  handle('guide:check-update', async () => {
    if (testHooks?.checkUpdate) return testHooks.checkUpdate(version)
    return checkForUpdate({
      currentVersion: version,
      request: (url, init) => net.fetch(url, init),
    })
  })

  handle('guide:read-license', async (_event, name) => {
    if (name !== 'lucide.txt' && name !== 'tarkov-dev.txt') {
      throw new Error('Invalid license file')
    }
    const text = await readFile(join(webRoot, name), 'utf8')
    return { name, text }
  })
}
