import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { localStamp } from '../web/core.js'
import { storyTasks } from '../web/story-tasks.js'
import guides from '../web/task-guides/index.json' with { type: 'json' }
import walkthroughs from '../web/task-walkthroughs.json' with { type: 'json' }
import reference from '../web/reference.json' with { type: 'json' }
import prices from '../web/prices.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }
import { launchDesktopGuide } from './guide-fixture.mjs'
import { shotName } from './shot-name.mjs'

const executablePath = resolve(process.argv[2] || 'dist/win-unpacked', 'Tarkov-Guide.exe')
assert.ok(existsSync(executablePath), '请先运行 npm run pack 或指定解压后的程序目录')
const task = '657315ddab5a49b71f098853'
const latestEvent = { status: 'done', stamp: '2026-01-03 08:10:12.002' }
const note = '打包版离线备份往返'
const legacy = {
  format: 1,
  state: {
    layers: {}, custom: [], pins: [task.toUpperCase(), task], hideout: {},
    log: {
      [task]: { status: 'active', stamp: '2026-01-03 08:10:11.007' },
      [task.toUpperCase()]: latestEvent,
    },
    manual: { [task]: { status: 'active', ticks: { g0: 1 }, held: { g0: 2 }, note } },
  },
}

async function checkBuild(guide) {
  const { page, electronApp } = guide
  page.setDefaultTimeout(7000)
  const info = await electronApp.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    worker: globalThis.__tarkovDesktopApp.scannerThreaded(),
    dir: globalThis.__tarkovDesktopApp.getDataDir(),
  }))
  assert.equal(info.packaged, true)
  assert.equal(info.version, pkg.version)
  assert.equal(info.dir, guide.dataDir)
  assert.equal(info.worker, true, '打包版未启动扫描线程')
  await page.locator('[data-act="market"]').first().click()
  await page.fill('#marketSearch', 'GPU')
  await page.locator('#refDetail').filter({ hasText: 'Graphics card' }).waitFor()
  const gpu = prices.prices['57347ca924597744596b4e71']
  assert.ok((await page.innerText('#refDetail')).includes(reference.traders[gpu.trader.id]))
  await page.locator('[data-act="close"]').first().click()
}

async function checkBundledTasks(page) {
  const click = (name) => page.locator('[data-act="' + name + '"]').first().click()
  const chapters = storyTasks.filter(t => t.category === 'story')
  const ending = chapters.find(t => t.en === 'The Ticket')
  await click('tasks')
  await click('category:story')
  assert.equal(await page.locator('#taskrows .row').count(), chapters.length)
  await click('open:' + ending.id)
  assert.deepEqual(await page.locator('#taskChoice option').allTextContents(), ['未设置', ...ending.choices.map(c => c.label)])
  await click('close')

  // Compare with the source manifest so a stale or incomplete ASAR cannot pass.
  const bundledText = await page.evaluate(async () => (await fetch('task-walkthroughs.json')).json())
  assert.deepEqual(bundledText, walkthroughs)
  const expected = [...new Set(guides.entries.flatMap(e => e.images.map(i => i.src)).filter(Boolean))].sort()
  const actual = await page.evaluate(async () => {
    const index = await (await fetch('task-guides/index.json')).json()
    const files = [...new Set(index.entries.flatMap(e => e.images.map(i => i.src)).filter(Boolean))]
    for (let start = 0; start < files.length; start += 6) {
      await Promise.all(files.slice(start, start + 6).map(async src => {
        const image = new Image()
        image.src = 'task-guides/' + src
        try {
          await image.decode()
        } catch {
          throw Error('打包版无法解码 ' + src)
        }
      }))
    }
    return files.sort()
  })
  assert.deepEqual(actual, expected)
  console.log('打包版主线章节、结局选项和离线图片解码通过', chapters.length, actual.length)
}

const guide = await launchDesktopGuide({ executablePath })
try {
  const { page, electronApp } = guide
  await checkBuild(guide)
  await page.locator('#settings').click()
  assert.equal(await page.locator('[data-act="pref:autoDeleteScreenshots"]').getAttribute('aria-pressed'), 'false')
  const tutorial = page.locator('#inside button').last()
  assert.equal(await tutorial.getAttribute('data-act'), 'intro:open')
  assert.equal(await tutorial.innerText(), '重新打开新手教程')
  assert.equal(await tutorial.getAttribute('aria-keyshortcuts'), null)
  await tutorial.click()
  await page.locator('#quickStart').waitFor()
  assert.match(await page.innerText('#lessonTitle'), /截图键/)
  await page.locator('[data-act="intro:skip"]').click()
  await page.keyboard.press('F1')
  assert.ok(await page.locator('#quickStart').isHidden())
  await checkBundledTasks(page)
  const overlayReady = electronApp.waitForEvent('window', { timeout: 5000 })
  await page.locator('#toggleOverlay').click()
  const overlay = await overlayReady
  const session = join(guide.logs, 'log_offline')
  mkdirSync(session)
  const stamp = localStamp(new Date(Date.now() - 15000))
  writeFileSync(join(session, 'client application_000.log'),
    stamp + '|application|Session mode: Pve\n' + stamp + '|application|Location: Sandbox\n')
  writeFileSync(join(guide.game, shotName('14.5, 3.2, -10.97_0.png')), '')
  await page.locator('#xyz').filter({ hasText: 'X 14.5' }).waitFor()
  await overlay.locator('#ovCoords').filter({ hasText: 'X 14.5' }).waitFor({ timeout: 7000 })
  await page.locator('#toggleOverlay').click()
  const path = join(guide.root, '历史备份.json')
  writeFileSync(path, JSON.stringify(legacy))
  await guide.setImportPayload({ path })
  await page.locator('#settings').click()
  const reload = page.waitForEvent('load')
  await page.locator('[data-act="import"]').click()
  await guide.confirmPrompt()
  await reload
  await page.locator('#settings').waitFor()
  assert.deepEqual(guide.pageErrors, [])
  await guide.close({ keepRoot: true })

  const second = await launchDesktopGuide({
    executablePath, dataDir: guide.dataDir, userDataDir: guide.userDataDir, logs: guide.logs, game: guide.game,
  })
  try {
    await checkBuild(second)
    const click = (name) => second.page.locator('[data-act="' + name + '"]').first().click()
    await click('tasks')
    await click('filter:pins')
    await click('open:' + task)
    assert.equal(await second.page.inputValue('#note'), note)
    await click('close')
    const out = join(second.root, '重启后导出.json')
    await second.setExportPath(out)
    await second.page.locator('#settings').click()
    await click('export')
    await second.page.locator('#toast').filter({ hasText: '已导出备份' }).waitFor()
    const clean = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(clean.format, 1)
    assert.equal(clean.state.hideout, undefined)
    assert.deepEqual(clean.state.pins, [task])
    assert.deepEqual(clean.state.log, { [task]: latestEvent })
    assert.deepEqual(clean.state.manual[task], { status: 'active', ticks: { g0: 1 }, note })
    assert.deepEqual(second.pageErrors, [])
    console.log('打包版后台扫描、双窗定位、内置估价、大小写混用的旧备份导入、离线重启和重新导出通过')
  } finally {
    await second.close()
  }
} finally {
  await guide.close()
}
