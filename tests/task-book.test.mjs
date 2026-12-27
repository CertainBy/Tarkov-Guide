import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatBackupPayload, readProgress, validateBackupPayload } from '../src/progress.mjs'
import { goalProgress, resumeLog, statusOf } from '../web/core.js'
import { createTaskProgress } from '../web/task-progress.js'
import { categoryOf, journalTasks, mapScope, mapTaskGroups, matchesMap, orderTasks, taskIndex } from '../web/task-book.js'

const id = '5c0d190cd09282029f5390d8'
const unlisted = '123456789abcdef012345678'
const daily = '616041eb031af660100c9967'
const chapter = 'manual-ef70-0001-01'
const log = (status, day) => ({ status, stamp: '2026-03-0' + day + ' 13:00:00' })
const ids = (tasks) => tasks.map((t) => t.id)

test('启动、自动刷新、切换日志目录和手动刷新只改日志，旧档目标和固定可通过备份恢复', () => {
  const state = readProgress({
    pins: [chapter, id], custom: [], log: {}, layers: { tasks: false },
    manual: {
      [id]: { status: 'active', note: '剩余目标', ticks: { a: 1, b: 0, c: 2 } },
      [chapter]: { choice: 'keep', status: 'done', note: '已选择' },
    },
  })
  const initial = structuredClone(state)
  let starts = 0
  const progress = createTaskProgress({ initialSynced: false, markSynced() { starts++ } })
  function observe(status, day, auto, force = false) {
    const event = log(status, day)
    const { changed } = progress.observe(state, { logsFound: true, tasks: { [id]: event, [chapter]: event } }, { auto, force })
    assert.deepEqual(state.manual, initial.manual)
    assert.deepEqual(state.pins, initial.pins)
    assert.equal(statusOf(state, id), 'active')
    assert.equal(statusOf(state, chapter), 'done')
    if (changed) assert.deepEqual(state.log, { [id]: event })
    return changed
  }
  assert.equal(observe('done', 1, false), true)
  assert.equal(observe('active', 2, true), true)
  assert.equal(observe('failed', 3, false), false)
  assert.equal(progress.pending, 1)
  assert.deepEqual(state.log[id], log('active', 2))
  assert.equal(observe('failed', 3, false, true), true)
  assert.equal(progress.pending, 0)
  assert.equal(observe('done', 4, true), true)
  assert.equal(starts, 1)
  const restored = validateBackupPayload(formatBackupPayload(state))
  assert.deepEqual(restored, state)
  resumeLog(restored, id)
  assert.equal(statusOf(restored, id), 'done')
  assert.deepEqual(restored.manual[id], { note: '剩余目标', ticks: { a: 1, b: 0, c: 2 } })
  assert.deepEqual(restored.pins, initial.pins)
  assert.deepEqual(['a', 'b', 'c', 'd'].map((goal) => goalProgress(restored, id, { id: goal, n: 3 })), [1, 0, 2, 3])
  assert.equal(goalProgress(restored, id, { id: 'c', n: 1 }), 1)
  assert.equal(restored.manual[id].ticks.c, 2)
})

test('固定顺序优先于等级，地图任务按范围互斥分组，未收录日志和缺图不归入通用', () => {
  const custom = { id: 'manual-001', custom: true, maps: [] }
  const state = {
    pins: ['d', 'b'], custom: [custom], log: { [daily]: log('active', 1), [unlisted]: log('active', 1) },
    manual: { e: { note: '目录已下架' } },
  }
  const catalog = [
    { id: 'a', maps: ['woods'], level: 1 }, { id: 'b', maps: ['woods'], level: 2 },
    { id: 'c', maps: ['woods'], level: 3 }, { id: 'd', maps: ['factory'], level: 4 },
    { id: 'f', maps: [], mapScope: 'unknown' }, { id, maps: [], mapScope: 'general' },
  ]
  const tasks = journalTasks(state, taskIndex(catalog, []))
  const status = (k) => ({ d: 'done', c: 'idle' })[k] || 'active'
  const groups = mapTaskGroups(tasks, 'woods', state.pins, status)
  assert.deepEqual(ids(groups.pinned), ['d', 'b'])
  assert.deepEqual(ids(groups.active), ['a'])
  assert.deepEqual(ids(groups.general), [custom.id, id])
  assert.deepEqual(ids(groups.other), ['c'])
  assert.deepEqual(ids(orderTasks(tasks, state.pins)).slice(0, 2), state.pins)
  const get = (k) => tasks.find((t) => t.id === k)
  for (const key of ['f', 'e', unlisted, daily]) {
    assert.equal(matchesMap(get(key), 'unknown'), true)
    assert.equal(matchesMap(get(key), 'woods'), false)
  }
  assert.equal(categoryOf(get(daily)), 'daily')
  assert.equal(categoryOf(get(unlisted)), 'unknown')
  assert.equal(categoryOf(get('f')), 'trader')
  assert.equal(categoryOf(custom), 'custom')
  assert.equal(mapScope(get(id)), 'general')
  assert.equal(matchesMap(get(id), 'factory'), true)
  assert.equal(matchesMap(get(id), 'general'), true)
  assert.equal(matchesMap(get('a'), 'factory'), false)
})

test('内置剧情与在线目录独立，特别任务 The Guiding Hand 只显示一次', () => {
  assert.equal(statusOf({ manual: {}, log: { [chapter]: log('done', 2) } }, chapter), 'idle')
  const local = { id: chapter, category: 'special', en: 'The Guiding Hand', name: '特别任务' }
  const index = taskIndex([{ id, en: 'The Guiding Hand' }], [local])
  assert.deepEqual([...index.keys()], [chapter])
  assert.equal(index.get(chapter).manualOnly, true)
  assert.equal(categoryOf(index.get(chapter)), 'special')
  assert.deepEqual(taskIndex([], [local]), index)
  assert.ok(taskIndex([{ id, en: local.en }], []).has(id))
})
