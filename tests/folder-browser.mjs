import { shotName } from './shot-name.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { localStamp } from '../web/core.js'

const guide = await launchDesktopGuide({ width: 1280, height: 800 })
const { root, game, config, page } = guide
const logs = join(guide.logs, 'log_test')
const custom = join(root, 'CustomShots', 'Screenshots')
const month = join(custom, localStamp().slice(0, 7))
const other = join(root, '其他截图')
for (const dir of [logs, month, other, '.work']) mkdirSync(dir, { recursive: true })
const start = localStamp(new Date(Date.now() - 45000))
writeFileSync(
  join(logs, 'session application_000.log'),
  start +
    '|application|Session mode: Pve\n' +
    start +
    '|application|[Transit] Flag:None, Count:0, Locations:Sandbox -> \n',
)
writeFileSync(join(month, shotName('14.5, 3.2, -10.97_0.png')), '')
writeFileSync(join(other, 'EscapeFromTarkov_test.jpg'), '')

try {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(4000)

  const click = (name) => page.locator('#dialog [data-act="' + name + '"]').click()
  const saved = (path) => page.locator('#shotFolders').filter({ hasText: path }).waitFor()
  const snap = async (name) => page.locator('#dialog').screenshot({ path: '.work/dir-' + name + '.png' })

  await guide.setPickFolder(custom)
  await page.locator('#settings').click()
  await click('position')
  await click('folder:pick')
  await saved(custom)
  await page.locator('#shotStatus').filter({ hasText: 'X 14.5' }).waitFor()
  assert.equal(await page.locator('.you').count(), 1)
  assert.equal(readFileSync(config, 'utf8'), custom)
  await snap('selected')

  await guide.setPickFolder('')
  await click('folder:pick')
  await page.locator('#folderHint').filter({ hasText: '取消' }).waitFor()
  assert.equal(readFileSync(config, 'utf8'), custom)

  await click('folder:edit')
  await page.fill('#folderPath', join(other, 'missing'))
  await click('folder:save')
  await page.locator('#folderHint').filter({ hasText: '找不到' }).waitFor()
  await saved(custom)

  await page.fill('#folderPath', other)
  await page.locator('#folderPath').press('Enter')
  await saved(other)
  assert.equal(await page.locator('.you').count(), 0)
  assert.match(await page.locator('#shotFolders').innerText(), /文件名无坐标/)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.loc').waitFor()
  await page.locator('.loc').click()
  await saved(other)

  await guide.setViewport(360, 780)
  await click('folder:edit')
  assert.equal(await page.inputValue('#folderPath'), other)
  assert.ok(await page.locator('#inside').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await snap('mobile')

  await click('folder:reset')
  await page.locator('#folderHint').filter({ hasText: '恢复' }).waitFor()
  assert.equal(readFileSync(config, 'utf8'), '')
  assert.ok(!(await page.locator('#shotFolders').innerText()).includes(other))
  assert.equal(await page.locator('#folderPath').isVisible(), false)

  writeFileSync(join(game, shotName('11.4, 21, 9_0.png')), '')
  await page.locator('#shotStatus').filter({ hasText: 'X 11.4' }).waitFor({ timeout: 8500 })

  // Manual game log folder selection in Settings (including auto-resolving Steam build\Logs)
  await guide.setViewport(1280, 800)
  const steamGame = join(root, 'SteamGame')
  const steamLogs = join(steamGame, 'build', 'Logs')
  const steamSession = join(steamLogs, 'log_steam')
  mkdirSync(steamSession, { recursive: true })
  writeFileSync(
    join(steamSession, 'steam application_000.log'),
    start +
      '|application|Session mode: Pve\n' +
      start +
      '|application|[Transit] Flag:None, Count:0, Locations:bigmap -> \n',
  )
  await click('close')
  await page.locator('#settings').click()
  await page.locator('#logStatus').filter({ hasText: '已找到日志目录' }).waitFor()
  const slider = page.locator('#settingsOverlayOpacity')
  const originalSlider = await slider.elementHandle()
  await slider.press('ArrowLeft')
  await page.waitForFunction(async () => (await window.tarkovGuide.bootstrap()).prefs.overlayOpacity === 0.85)
  await page.locator('#settingsOverlayOpacityVal').filter({ hasText: '85%' }).waitFor()
  assert.ok(await originalSlider.evaluate((input) => input.isConnected && input === document.activeElement),
    'updating opacity must keep the active slider connected through preference feedback')
  await slider.press('ArrowRight')
  await page.locator('#settingsOverlayOpacityVal').filter({ hasText: '90%' }).waitFor()
  await guide.setPickLogFolder(steamGame)
  await click('logfolder:pick')
  await page.locator('#logFolderHint').filter({ hasText: 'Logs 子目录' }).waitFor()
  await page.locator('#logFolderRow').filter({ hasText: steamLogs }).waitFor()
  await guide.setPickLogFolder('')
  await click('logfolder:pick')
  await page.locator('#logFolderHint').filter({ hasText: '取消' }).waitFor()
  await click('logfolder:edit')
  await page.fill('#logFolderPath', join(root, 'no-such-logs'))
  await page.locator('#logFolderPath').evaluate((input) => input.setSelectionRange(2, 6))
  await guide.setHook(() => globalThis.__tarkovDesktopApp.applyPrefsUpdate({ closeToTray: true }))
  await page.locator('[data-act="pref:closeToTray"].on').waitFor()
  assert.deepEqual(await page.locator('#logFolderPath').evaluate((input) =>
    [input.value, input === document.activeElement, input.selectionStart, input.selectionEnd]),
  [join(root, 'no-such-logs'), true, 2, 6])
  await page.locator('#logFolderPath').press('Enter')
  await page.locator('#logFolderHint').filter({ hasText: '找不到' }).waitFor()
  await click('logfolder:reset')
  await page.locator('#logFolderHint').filter({ hasText: '恢复自动检测' }).waitFor()

  assert.deepEqual(errors, [])
  console.log('Electron 选择目录、取消、手输路径、即时换源、刷新、恢复默认、战局定位与日志目录选择通过')
} finally {
  await guide.close()
}
