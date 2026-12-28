import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { shotName } from './shot-name.mjs'
import { localStamp } from '../web/core.js'
import tasks from '../web/tasks.json' with { type: 'json' }

const root = mkdtempSync(join(tmpdir(), 'guide-quick-start-'))
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const a = tasks.find((t) => t.id === '657315ddab5a49b71f098853')
const b = tasks.find((t) => t.id === '657315df034d76585f032e01')
const active = { status: 'active', stamp: '2026-05-08' }
const oldState = { map: 'ground-zero', log: { [a.id]: active, [b.id]: active }, pins: [] }

async function run(profile, test, options = {}) {
  const guide = await launchDesktopGuide({ ...options, dataDir: join(root, profile) })
  const { page } = guide
  page.setDefaultTimeout(5000)
  const click = (act) => page.locator('[data-act="' + act + '"]').first().click()
  try {
    await test(guide, page, click)
    assert.deepEqual(guide.pageErrors, [])
  } finally {
    await guide.close()
  }
}

async function openOverlay({ page, electronApp }) {
  const opened = electronApp.waitForEvent('window', { timeout: 5000 })
  await page.locator('#toggleOverlay').click()
  const overlay = await opened
  overlay.setDefaultTimeout(5000)
  await overlay.locator('#overlayMapName').waitFor()
  return overlay
}

async function markers(page, overlay, expected) {
  for (const win of [page, overlay]) {
    await win.waitForFunction((titles) => {
      const actual = [...document.querySelectorAll('.marker.quest')].map((el) => el.title).sort()
      return JSON.stringify(actual) === JSON.stringify(titles)
    }, expected.map((task) => task.name).sort())
  }
}

try {
  await run('skip', async (guide, page, click) => {
    assert.ok(await page.locator('#quickStart').isVisible())
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await click('tab:goals')
    await click('tasks')
    await page.locator('#taskrows').waitFor()
    await click('close')
    await guide.setViewport(360, 540)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await click('intro:skip')
    assert.ok(await page.locator('#quickStart').isHidden())
    await page.locator('#settings').click()
    assert.equal(await page.locator('#inside button').last().getAttribute('data-act'), 'intro:open')
    await click('intro:open')
    assert.ok(await page.locator('#quickStart').isVisible())
    await click('intro:tasks')
    await click('intro:done')
    await page.keyboard.press('F1')
    assert.ok(await page.locator('#quickStart').isHidden())
    await page.locator('#settings').click()
    await click('intro:open')
    assert.equal(await page.locator('[data-act="intro:maps"]').getAttribute('aria-pressed'), 'true')
    await click('intro:skip')
    assert.equal(read(guide.windowFile).quickStartSeen, true)
    assert.equal(existsSync(guide.stateFile), false)
  })
  await run('skip', async (_guide, page, click) => {
    assert.ok(await page.locator('#quickStart').isHidden())
    await click('settings')
    await click('intro:open')
    assert.ok(await page.locator('#quickStart').isVisible())
    assert.equal(await page.locator('dialog[open]').count(), 0)
    for (const [topic, tip, target] of [
      ['tasks', '固定到本局', '#taskrows'],
      ['position', '截图键', '#shotStatus'],
      ['maps', '撤离点', '.maplist'],
    ]) {
      await click('intro:' + topic)
      assert.ok((await page.innerText('#quickTip')).includes(tip))
      await click('intro:try')
      await page.locator(target).waitFor()
      await click('close')
    }
    await click('intro:done')
    assert.ok(await page.locator('#quickStart').isHidden())
  })
  await run('done', async (_guide, page, click) => {
    await click('intro:position')
    await click('intro:done')
    assert.ok(await page.locator('#quickStart').isHidden())
  })
  await run('done', async (_guide, page) => assert.ok(await page.locator('#quickStart').isHidden()))
  console.log('新手引导可跳过、从设置重开、自选主题，跳过或完成后重启不再弹出')

  const game = join(realpathSync.native(root), 'screenshots')
  await run('cleanup', async (guide, page, click) => {
    await guide.setHook(() => {
      const hooks = globalThis.__tarkovTestHooks
      hooks.trashed = []
      hooks.trashItem = async (path) => { hooks.trashed.push(path) }
    })
    const trashed = () => guide.setHook(() => globalThis.__tarkovTestHooks.trashed)
    const session = join(guide.logs, 'log_cleanup')
    mkdirSync(session)
    const app = join(session, 'test application_000.log')
    const line = (text, offset = 0) => localStamp(new Date(Date.now() + offset)) + '|test|Info|application|' + text + '\n'
    writeFileSync(app, line('Session mode: Pve', -5000) + line('Location: Sandbox', -4000) + line('GameStarted:1', -3000))
    const old = join(game, shotName('12, 0, 1_0, 0, 0, 1_1.png'))
    writeFileSync(old, 'old')
    const toggle = 'pref:autoDeleteScreenshots'
    const pressed = () => page.locator('dialog[open] [data-act="' + toggle + '"]').getAttribute('aria-pressed')
    await click('settings')
    assert.equal(await pressed(), 'false')
    await click(toggle)
    assert.equal(read(guide.windowFile).autoDeleteScreenshots, true)
    await click('close')
    await click('position')
    assert.equal(await pressed(), 'true')
    await click(toggle)
    assert.equal(await pressed(), 'false')
    await click(toggle)
    await page.waitForTimeout(60)
    const fresh = join(game, shotName('15, 0, 1_0, 0, 0, 1_1.png'))
    writeFileSync(fresh, 'new')
    writeFileSync(join(game, 'photo.png'), 'ordinary')
    const readStatus = () => page.evaluate(async () => (await window.tarkovGuide.getStatus()).data)
    assert.equal((await readStatus()).shot.x, 15)
    assert.deepEqual(await trashed(), [])
    appendFileSync(app, line('CompleteSelectedProfile'))
    await page.waitForFunction(async () => (await window.tarkovGuide.getStatus()).data.cleanupStatus?.moved === 1)
    assert.equal('cleanupFiles' in await readStatus(), false)
    assert.deepEqual(await trashed(), [fresh])
    assert.ok(existsSync(old))
    await click('close')
  }, { game })
  await run('cleanup', async (_guide, page, click) => {
    await click('settings')
    assert.equal(await page.locator('[data-act="pref:autoDeleteScreenshots"]').getAttribute('aria-pressed'), 'true')
  })
  console.log('自动清理默认关闭、双入口开关同步、离局筛选、主窗路径隔离与重启偏好通过')

  mkdirSync(join(root, 'legacy'))
  writeFileSync(join(root, 'legacy', 'window.json'), JSON.stringify({ closeToTray: true }))
  await run('legacy', async (_guide, page) => {
    assert.ok(await page.locator('#quickStart').isHidden())
    assert.equal(await page.locator('#taskFilter').getAttribute('aria-pressed'), 'false')
  })
  mkdirSync(join(root, 'filter'))
  writeFileSync(join(root, 'filter', 'state.json'), JSON.stringify(oldState))
  await run('filter', async (guide, page, click) => {
    assert.ok(await page.locator('#quickStart').isHidden())
    const overlay = await openOverlay(guide)
    await markers(page, overlay, [a, b, b])
    const clicked = guide.electronApp.waitForEvent('window', { timeout: 5000 })
    await overlay.locator('.marker.quest[title="' + a.name + '"]').click()
    const panel = await clicked
    panel.setDefaultTimeout(5000)
    await panel.locator('#photo img').waitFor()
    await panel.locator('#photo img').evaluate(img => img.decode())
    assert.equal(await panel.innerText('h1'), a.name)
    assert.match(await panel.innerText('#tip'), /Emercom/)
    assert.equal(await panel.locator('ol li').count(), 2)
    assert.match(await panel.innerText('#sections'), /兴奋剂/)
    assert.ok(await panel.locator('nav').isHidden())
    await Promise.all([panel.waitForEvent('close'), panel.locator('header button').click()])
    const exits = async () => Promise.all([page, overlay].map((win) => win.locator('.marker.extract').count()))
    const initialExits = await exits()
    assert.ok(initialExits.every((n) => n > 0))
    await click('tab:goals')
    const sidebar = await page.innerText('#panel')
    await page.getByRole('button', { name: '只看固定任务' }).click()
    await markers(page, overlay, [])
    assert.deepEqual(await exits(), initialExits)
    assert.equal(await page.innerText('#panel'), sidebar)
    assert.match(await page.innerText('#taskFilterHint'), /固定到本局/)
    assert.deepEqual(read(guide.stateFile), oldState)
    await click('tasks')
    await click('filter:active')
    assert.equal(await page.locator('#taskrows .row').count(), 2)
    await click('open:' + a.id)
    await click('pin:' + a.id)
    await markers(page, overlay, [a])
    await click('pin:' + a.id)
    await markers(page, overlay, [])
    await click('pin:' + a.id)
    await markers(page, overlay, [a])
    await click('close')
    await click('detail:' + b.id)
    await click('showgoal:0:ground-zero')
    await page.locator('.quest.preview').waitFor()
    assert.equal(await overlay.locator('.quest').count(), 1)
    await click('hide')
    assert.equal(await page.locator('.quest.preview').count(), 0)
    await click('fit')
    await markers(page, overlay, [a])
    await click('layers')
    await click('layer:tasks')
    await markers(page, overlay, [])
    assert.match(await page.innerText('#taskFilterHint'), /图层/)
    await click('close')
    await click('detail:' + b.id)
    await click('showgoal:0:ground-zero')
    await page.locator('.quest.preview').waitFor()
    assert.ok(await page.locator('#taskFilterHint').isHidden())
    assert.equal(await overlay.locator('.quest').count(), 0)
    await page.keyboard.press('Escape')
    await markers(page, overlay, [])
    assert.ok(await page.locator('#taskFilterHint').isVisible())
    await click('fit')
    await click('layers')
    await click('layer:tasks')
    await click('close')
    await markers(page, overlay, [a])
    await click('maps')
    await click('map:woods')
    await markers(page, overlay, [])
    assert.match(await page.innerText('#taskFilterHint'), /本图/)
    await click('maps')
    await click('map:ground-zero')
    await markers(page, overlay, [a])
    await page.evaluate(() => window.tarkovGuide.flushState())
    const state = read(guide.stateFile)
    assert.deepEqual(state.pins, [a.id])
    assert.deepEqual(state.log, oldState.log)
    assert.equal(state.layers.tasks, true)
    assert.equal(read(guide.windowFile).pinnedTasksOnly, true)
  })
  await run('filter', async (guide, page) => {
    const overlay = await openOverlay(guide)
    assert.equal(await page.locator('#taskFilter').getAttribute('aria-pressed'), 'true')
    await markers(page, overlay, [a])
    await page.locator('#taskFilter').click()
    await markers(page, overlay, [a, b, b])
  })
  console.log('旧档、固定与取消、双窗图层、地点预览、切图和重启后的筛选均正常')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
