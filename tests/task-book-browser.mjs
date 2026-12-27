import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { storyTasks } from '../web/story-tasks.js'
import tasks from '../web/tasks.json' with { type: 'json' }
import items from '../web/items.json' with { type: 'json' }

const dir = mkdtempSync(join(tmpdir(), 'guide-task-book-'))
const logs = join(dir, 'Logs')
const session = join(logs, 'log_tasks')
const target = '657315ddab5a49b71f098853'
const second = '657315df034d76585f032e01'
const local = '657315e270bb0b8dba00cc48'
const general = '5c0d190cd09282029f5390d8'
const unknown = '0123456789abcdef01234567'
const repeat = '616041eb031af660100c9967'
const trader = tasks.find((t) => t.id === target)
const chapter = storyTasks.find((t) => t.en === 'The Ticket')
const special = storyTasks.find((t) => t.en === 'The Guiding Hand')
const stamp = (n) => '2026-05-01 11:00:0' + n + '.000'
const event = (n, type) => stamp(n) + '|push-notifications|Got notification | ChatMessageReceived\r\n' +
  JSON.stringify({ message: { type, templateId: target + ' description' } }, null, 2) + '\r\n'
const note = '保留手动进度及固定'
let guide, page
const act = (a) => page.locator('[data-act="' + a + '"]').first()
const click = (a) => act(a).click()
const rows = (sel) => page.locator(sel + ' .row').evaluateAll((els) => els.map((el) => el.dataset.act.split(':')[1]))
const state = async () => {
  await page.evaluate(() => window.tarkovGuide.flushState())
  return JSON.parse(readFileSync(guide.stateFile, 'utf8'))
}
async function start() {
  guide = await launchDesktopGuide({ dataDir: dir, logs })
  page = guide.page
  page.setDefaultTimeout(4500)
}

try {
  mkdirSync(session, { recursive: true })
  writeFileSync(join(session, 'test application_000.log'), stamp(0) + '|test|Info|application|Session mode: Pve\r\n')
  const notifications = join(session, 'test push-notifications_000.log')
  writeFileSync(notifications, event(1, 10))
  const active = { status: 'active', stamp: stamp(1) }
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    pins: [second], layers: { tasks: false }, map: 'woods',
    log: { [general]: active, [unknown]: active, [local]: active, [repeat]: active },
    manual: { [second]: { status: 'done' } },
  }))
  await start()
  await page.locator('#navigation .badge').filter({ hasText: /^5$/ }).waitFor()
  await click('tasks')
  assert.equal(await page.locator('#filters .active').getAttribute('data-act'), 'filter:all')
  const initialRows = await rows('#taskrows')
  assert.equal(initialRows[0], second, '首次打开手册时，已完成的固定任务仍排在首位')
  const activeIds = [general, unknown, local, repeat, target].sort()
  assert.deepEqual(initialRows.slice(1, 6).sort(), activeIds)
  await click('filter:active')
  assert.deepEqual((await rows('#taskrows')).sort(), activeIds)
  await click('filter:done')
  assert.deepEqual(await rows('#taskrows'), [second])
  await click('category:trader')
  await click('open:' + target)
  assert.equal(await page.locator('.requirements li').first().innerText(), trader.requirements[0])
  await click('showgoal:0:ground-zero')
  await page.locator('#bubble:visible').waitFor()
  const preview = page.locator('.marker.quest.preview').first()
  await preview.waitFor()
  assert.ok(await preview.evaluate((el) => {
    const r = el.getBoundingClientRect(), map = document.querySelector('#map').getBoundingClientRect()
    return Math.abs(r.x + r.width / 2 - map.x - map.width / 2) < 2 &&
      Math.abs(r.y + r.height / 2 - map.y - map.height / 2) < 2
  }))
  assert.deepEqual((await state()).pins, [second])
  assert.equal((await state()).layers.tasks, false)
  await click('hide')
  assert.equal(await page.locator('.marker.quest').count(), 0)
  await click('detail:' + target)
  await click('tick:0')
  await click('change:1:1')
  await page.selectOption('#taskstate', 'failed')
  await page.fill('#note', note)
  await click('pin:' + target)
  await click('showgoal:0:ground-zero')
  await preview.waitFor()
  await click('maps')
  await click('map:woods')
  await click('maps')
  await click('map:ground-zero')
  assert.equal(await page.locator('.marker.quest').count(), 0)
  const pins = [target, second]
  assert.deepEqual((await state()).pins, pins)
  assert.equal((await state()).layers.tasks, false)
  const panel = await rows('#panel')
  assert.deepEqual(panel.slice(0, 4), [...pins, local, general])
  assert.equal(panel.length, new Set(panel).size)
  assert.ok(!panel.includes(unknown) && !panel.includes(repeat))
  await page.locator('#generalTasks summary').click()
  assert.equal(await act('detail:' + general).isVisible(), false)
  await click('maptasks')
  assert.equal(await page.inputValue('#taskmap'), 'ground-zero')
  for (const k of ['ground-zero', 'factory', 'general']) {
    await page.selectOption('#taskmap', k)
    assert.equal(await act('open:' + general).count(), 1)
    assert.equal(await act('open:' + unknown).count(), 0)
  }
  await page.selectOption('#taskmap', 'unknown')
  await click('category:unknown')
  assert.match(await act('open:' + unknown).innerText(), /地图未收录/)
  await click('category:daily')
  assert.match(await act('open:' + repeat).innerText(), /重复任务/)
  await page.selectOption('#taskmap', '')
  await click('category:all')
  await click('filter:pins')
  assert.deepEqual(await rows('#taskrows'), pins)
  await click('category:special')
  await click('open:' + special.id)
  assert.equal(await page.locator('.task-description').innerText(), special.description)
  await click('related:' + special.needs[0])
  await act('pin:' + special.needs[0]).waitFor()
  await click('backlist')
  await click('category:story')
  await click('open:' + chapter.id)
  assert.equal(await page.locator('.task-description').first().innerText(), chapter.description)
  assert.deepEqual(await page.locator('.requirements li').allTextContents(), chapter.requirements)
  assert.doesNotMatch(await page.locator('#inside').innerText(), /PvE 日志|恢复日志同步/)
  assert.equal(await page.locator('#taskChoice option').count(), 5)
  assert.deepEqual(await page.locator('#taskChoice option').allTextContents(),
    ['未设置', ...chapter.choices.map((c) => c.label)])
  const [first, choice] = chapter.choices
  await page.selectOption('#taskChoice', first.id)
  await page.selectOption('#taskChoice', choice.id)
  assert.equal(await page.locator('.task-description').last().innerText(), choice.description)
  await page.selectOption('#taskstate', 'active')
  await click('backlist')
  assert.deepEqual(await rows('#taskrows'), storyTasks.filter((t) => t.category === 'story').map((t) => t.id))
  await click('category:all')
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks.updateTaskCatalog = () => { throw Object.assign(new Error('cancel'), { code: 'UPDATE_CANCELLED' }) }
  })
  await click('update-task-catalog')
  await page.locator('#taskSyncStatus.muted').filter({ hasText: '已取消更新' }).waitFor()
  await guide.setHook((_e, catalog) => {
    globalThis.__tarkovTestHooks.updateTaskCatalog = () => catalog
  }, {
    tasks: [...tasks, { ...trader, id: 'ef0000000000000000000123', en: special.en, name: special.name }],
    items, source: 'cache', revision: 100, updatedAt: Date.now(), version: 'PvE test-123',
  })
  await click('update-task-catalog')
  await page.locator('#manualCatalogSummary').filter({ hasText: 'PvE test-123' }).waitFor()
  assert.equal(await page.locator('#taskrows .row').filter({ hasText: special.name }).count(), 1)
  await click('open:' + target)
  writeFileSync(notifications, event(1, 10) + event(2, 12))
  await page.locator('.task-source').filter({ hasText: /手动标记：失败.*最新 PvE 日志：已完成/ }).waitFor()
  const snapshot = await state()
  assert.equal(snapshot.manual[chapter.id].choice, choice.id)
  assert.equal(snapshot.log[chapter.id], undefined)
  assert.equal(snapshot.manual[target].note, note)
  assert.deepEqual(snapshot.manual[target].ticks, { [trader.goals[0].id]: 1, [trader.goals[1].id]: 1 })
  assert.deepEqual(snapshot.pins, pins)
  await click('close')
  await click('settings')
  const path = join(dir, 'backup.json')
  await guide.setExportPath(path)
  await click('export')
  await page.locator('#toast').filter({ hasText: '已导出备份' }).waitFor()
  await click('close')
  await click('tasks')
  await click('category:story')
  await click('open:' + chapter.id)
  await page.selectOption('#taskChoice', '')
  assert.ok(!Object.hasOwn((await state()).manual[chapter.id], 'choice'))
  await click('close')
  await click('settings')
  await guide.setImportPayload({ path })
  await click('import')
  const reloaded = page.waitForEvent('load')
  await guide.confirmPrompt()
  await reloaded
  await act('tasks').waitFor()
  assert.deepEqual((await state()).manual, snapshot.manual)
  assert.deepEqual(guide.pageErrors, [])
  await guide.close()
  guide = null
  writeFileSync(notifications, event(3, 10))
  await start()
  await click('tasks')
  assert.deepEqual((await rows('#taskrows')).slice(0, 2), pins, '重启后失败和已完成的固定任务仍按最近固定顺序置顶')
  await click('filter:failed')
  assert.deepEqual(await rows('#taskrows'), [target])
  await click('category:story')
  await click('open:' + chapter.id)
  assert.equal(await page.inputValue('#taskChoice'), choice.id)
  await click('backlist')
  await click('category:all')
  await click('filter:pins')
  assert.deepEqual(await rows('#taskrows'), pins)
  await click('open:' + target)
  await page.locator('.task-source').filter({ hasText: /手动标记：失败.*最新 PvE 日志：进行中/ }).waitFor()
  assert.deepEqual((await state()).manual, snapshot.manual)
  await click('close')
  const other = join(dir, 'other', 'Logs')
  mkdirSync(join(other, 'log_other'), { recursive: true })
  writeFileSync(join(other, 'log_other', 'test application_000.log'), stamp(0) + '|test|Info|application|Session mode: Pve\r\n')
  writeFileSync(join(other, 'log_other', 'test push-notifications_000.log'), event(4, 11))
  await guide.setPickLogFolder(other)
  await click('settings')
  await click('logfolder:pick')
  await page.locator('#logFolderHint').filter({ hasText: '已应用' }).waitFor()
  const switched = await state()
  assert.equal(switched.log[target].stamp, stamp(4))
  assert.deepEqual(switched.manual, snapshot.manual)
  assert.deepEqual(switched.pins, pins)
  await click('logfolder:reset')
  await page.locator('#logFolderHint').filter({ hasText: '已恢复' }).waitFor()
  await click('close')
  await click('tasks')
  await click('filter:pins')
  await click('pref:taskLogAutoRefresh')
  await page.locator('#taskSyncAutoBtn').filter({ hasText: '日志手动刷新' }).waitFor()
  writeFileSync(notifications, event(3, 10) + event(5, 12))
  await page.locator('#taskSyncLogBtn.has-pending').waitFor()
  await click('refresh-task-logs:modal')
  await page.locator('#taskSyncStatus').filter({ hasText: '已同步 1 项' }).waitFor()
  await click('open:' + target)
  assert.deepEqual((await state()).manual, snapshot.manual)
  await click('resume-log')
  assert.equal(await page.inputValue('#taskstate'), 'done')
  assert.equal(await page.inputValue('#note'), note)
  assert.equal(await page.locator('.counter span').innerText(), '1 / 3')
  assert.equal(await act('tick:0').getAttribute('class'), 'checked')
  assert.deepEqual((await state()).pins, pins)
  await click('complete')
  await click('complete')
  assert.deepEqual((await state()).pins, pins)
  assert.deepEqual(guide.pageErrors, [])
  console.log('任务手册、地图预览、手动状态、日志更新、目录热更新、分支备份与重启通过')
} finally {
  await guide?.close()
  rmSync(dir, { recursive: true, force: true })
}
