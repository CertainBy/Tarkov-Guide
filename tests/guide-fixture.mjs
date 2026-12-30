import { _electron as electron } from 'playwright-core'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// Launch real Electron with isolated temp dataDir, userData, logs, and default screenshot folder.
export async function launchDesktopGuide({
  width = 1280,
  height = 800,
  logs,
  game,
  dataDir,
  userDataDir,
  keepTutorial = false,
  entryPoint = appRoot,
  executablePath,
  extraEnv = {},
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pve-electron-'))
  const logsDir = logs || join(root, 'Logs')
  const gameDir = game || join(root, '游戏截图')
  const data = dataDir || join(root, 'data')
  const userData = userDataDir || join(root, 'userData')
  for (const dir of [logsDir, gameDir, data, userData]) mkdirSync(dir, { recursive: true })

  const env = {
    ...process.env,
    TARKOV_GUIDE_TEST_MODE: '1',
    TARKOV_GUIDE_ALLOW_MULTI_INSTANCE: '1',
    TARKOV_GUIDE_DISABLE_AUTO_PRICE: '1',
    TARKOV_GUIDE_DISABLE_ICON_CDN: '1',
    TARKOV_GUIDE_DATA_DIR: data,
    TARKOV_GUIDE_USER_DATA_DIR: userData,
    EFT_LOGS: logsDir,
    TARKOV_GUIDE_DEFAULT_SHOTS: gameDir,
    ...extraEnv,
  }
  delete env.EFT_SHOTS
  if (extraEnv.EFT_SHOTS !== undefined) env.EFT_SHOTS = extraEnv.EFT_SHOTS

  const electronApp = await electron.launch({
    executablePath,
    args: executablePath ? [] : [entryPoint],
    cwd: executablePath ? dirname(executablePath) : appRoot,
    env,
  })

  const pageErrors = []
  electronApp.context().on('weberror', (event) => pageErrors.push(event.error().message))
  const page = await electronApp.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.locator('#navigation button').first().waitFor({ timeout: 10000 })
  if (!keepTutorial && await page.locator('#quickStart').isVisible()) {
    await page.locator('[data-act="intro:skip"]').click()
  }

  async function setViewport(w, h) {
    await electronApp.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0]
        if (!win) return
        if (win.isMaximized()) win.unmaximize()
        win.setMinimumSize(320, 480)
        win.setContentSize(size.w, size.h)
      },
      { w, h },
    )
    await page.setViewportSize({ width: w, height: h })
    await page.waitForTimeout(80)
  }

  await setViewport(width, height)

  return {
    root,
    logs: logsDir,
    game: gameDir,
    dataDir: data,
    userDataDir: userData,
    config: join(data, 'screenshots.txt'),
    logConfig: join(data, 'logs.txt'),
    stateFile: join(data, 'state.json'),
    windowFile: join(data, 'window.json'),
    tasksFile: join(data, 'tasks.json'),
    electronApp,
    page,
    pageErrors,
    setViewport,
    async setHook(fn, arg) {
      return electronApp.evaluate(fn, arg)
    },
    async setStatusMock(payload) {
      await electronApp.evaluate((_e, data) => {
        if (data === null) delete globalThis.__tarkovTestHooks.getStatus
        else globalThis.__tarkovTestHooks.getStatus = () => structuredClone(data)
      }, payload)
    },
    async setPickFolder(value) {
      await electronApp.evaluate((_e, selected) => {
        globalThis.__tarkovTestHooks.pickFolder = async () => selected
      }, value)
    },
    async setPickLogFolder(value) {
      await electronApp.evaluate((_e, selected) => {
        globalThis.__tarkovTestHooks.pickLogFolder = async () => selected
      }, value)
    },
    async setExportPath(targetPath) {
      await electronApp.evaluate((_e, p) => {
        globalThis.__tarkovTestHooks.exportBackupPath = async () => p
      }, targetPath)
    },
    async setImportPayload(payload) {
      await electronApp.evaluate((_e, item) => {
        globalThis.__tarkovTestHooks.importBackup = async () => item
      }, payload)
    },
    async setAssetOverride(urlSuffix, override) {
      await electronApp.evaluate(
        (_e, { suffix, spec }) => {
          const map = (globalThis.__tarkovTestHooks._assets ??= {})
          if (!spec) delete map[suffix]
          else map[suffix] = spec
          globalThis.__tarkovTestHooks.assetResponse = (url) => {
            for (const [k, v] of Object.entries(map)) {
              if (url.endsWith(k)) return v
            }
            return null
          }
        },
        { suffix: urlSuffix, spec: override },
      )
    },
    async confirmPrompt() {
      const dialog = page.locator('#promptDialog[open]')
      await dialog.waitFor({ timeout: 4000 })
      const text = await dialog.innerText()
      await dialog.locator('[data-prompt="confirm"]').click()
      await dialog.waitFor({ state: 'hidden', timeout: 4000 })
      return text
    },
    async dismissPrompt({ escape = false } = {}) {
      const dialog = page.locator('#promptDialog[open]')
      await dialog.waitFor({ timeout: 4000 })
      const text = await dialog.innerText()
      if (escape) {
        await page.keyboard.press('Escape')
      } else {
        await dialog.locator('[data-prompt="cancel"]').first().click()
      }
      await dialog.waitFor({ state: 'hidden', timeout: 4000 })
      return text
    },
    async close({ keepRoot = false } = {}) {
      try {
        await electronApp.evaluate(() => globalThis.__tarkovDesktopApp?.quitNow())
      } catch {}
      try {
        await electronApp.close()
      } catch {}
      if (!keepRoot) {
        for (let i = 0; i < 6; i++) {
          try {
            rmSync(root, { recursive: true, force: true })
            break
          } catch {
            await new Promise((r) => setTimeout(r, 150))
          }
        }
      }
    },
  }
}
