import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { testGuide } from './guide-fixture.mjs'
import { localStamp } from '../web/core.js'

let selection
const guide = await testGuide(async () => selection)
const { root, game, config } = guide
const logs = join(guide.logs, 'log_test')
const custom = join(root, 'ShareX', 'Screenshots')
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
writeFileSync(join(month, '2026-12-20[12-00]_14.5, 3.2, -10.97_0.png'), '')
writeFileSync(join(other, 'EscapeFromTarkov_test.jpg'), '')
selection = custom
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(3000)
  const click = (name) => page.locator('#dialog [data-act="' + name + '"]').click()
  const saved = (path) => page.locator('#shotFolders').filter({ hasText: path }).waitFor()
  const snap = async (name) => page.locator('#dialog').screenshot({ path: '.work/dir-' + name + '.png' })
  await page.goto(guide.origin + '/', { waitUntil: 'networkidle' })
  await page.locator('#settings').click()
  await click('position')
  await click('folder:pick')
  await saved(custom)
  await page.locator('#shotStatus').filter({ hasText: 'X 14.5' }).waitFor()
  assert.equal(await page.locator('.you').count(), 1)
  assert.equal(readFileSync(config, 'utf8'), custom)
  await snap('selected')
  selection = ''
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
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.loc').click()
  await saved(other)
  await page.setViewportSize({ width: 360, height: 780 })
  await click('folder:edit')
  assert.equal(await page.inputValue('#folderPath'), other)
  assert.ok(await page.locator('#inside').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await snap('mobile')
  await click('folder:reset')
  await page.locator('#folderHint').filter({ hasText: '恢复' }).waitFor()
  assert.equal(readFileSync(config, 'utf8'), '')
  assert.ok(!(await page.locator('#shotFolders').innerText()).includes(other))
  assert.equal(await page.locator('#folderPath').isVisible(), false)
  writeFileSync(join(game, '2026-12-20[12-01]_11.4, 21, 9_0.png'), '')
  await page.locator('#shotStatus').filter({ hasText: 'X 11.4' }).waitFor({ timeout: 8500 })
  assert.deepEqual(errors, [])
  console.log('选择目录、取消、手输路径、即时换源、刷新、恢复默认、战局定位通过')
} finally {
  await browser?.close()
  await guide.close()
}
