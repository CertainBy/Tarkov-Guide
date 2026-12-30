import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { storyTasks } from '../web/story-tasks.js'
import { goalEvidence, goalProgress, mapKeys, mergeLog, resumeLog, setProgress, statusOf } from '../web/core.js'
import { taskLog } from '../web/story-log.js'
import { journalTasks, taskIndex } from '../web/task-book.js'
import { parseSession } from '../src/guide-monitor.mjs'
import { formatBackupPayload, readProgress, validateBackupPayload } from '../src/progress.mjs'

const readJson = (name) => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'))
const maps = readJson('maps.json')
const logMaps = new Set(Object.values(mapKeys))
const task = (en) => storyTasks.find((entry) => entry.en === en)
const stories = storyTasks.filter((entry) => entry.category === 'story')
const cn = /\p{Script=Han}/u
const snapshot = () => ({ pins: [], manual: {}, log: {}, layers: {}, custom: [] })

test('10 章共用 PvE 通知过滤、时间边界和备份，忽略警告、PvP 和伪造的本机编号', () => {
  const time = n => '2026-12-29 11:00:0' + n + '.000'
  const notification = (n, type, id) => time(n) + '|push-notifications|Got notification | ChatMessageReceived\n' +
    JSON.stringify({ message: { type, templateId: id + ' description' } }, null, 2) + '\n'
  assert.equal(new Set(stories.map(t => t.logId)).size, 10)
  for (const chapter of stories) {
    const { id, logId } = chapter
    assert.match(logId, /^[0-9a-f]{24}$/)
    const app = time(0) + '|application|Session mode: Pve\n' + time(5) + '|application|Session mode: Pvp\n'
    const input = notification(1, 10, logId.toUpperCase()) + notification(2, 11, logId) +
      notification(3, 12, logId) + notification(4, 10, id) + notification(6, 10, logId) +
      time(7) + '|Warn|output|Quest with id ' + logId + " wasn't found!"
    const { events } = parseSession(app, input)
    assert.deepEqual(events.map(e => e.status), ['active', 'failed', 'done'])
    const state = snapshot()
    state.since = time(1)
    assert.equal(mergeLog(state, { [logId]: events[0] }), false)
    state.since = time(0)
    for (const e of events) {
      assert.ok(mergeLog(state, { [e.id]: { status: e.status, stamp: e.stamp } }))
      assert.equal(statusOf(state, id), e.status)
    }
    assert.equal(mergeLog(state, { [logId]: events[0] }), false)
    assert.equal(goalProgress(state, id, chapter.goals[0]), 0)
    assert.equal(statusOf(validateBackupPayload(formatBackupPayload(state)), id), 'done')
    const index = taskIndex([{ id: logId, en: chapter.en }], storyTasks)
    assert.equal(journalTasks(state, index).length, storyTasks.length)
    assert.equal(index.get(id).manualOnly, false)
    assert.equal(state.log[id], undefined)
  }
})

test('港口委托只勾选通话，手动状态和明确章节事件优先，不改写分支、笔记或勾选', () => {
  const state = snapshot()
  const { id, logId, goals } = task('Tour')
  const retreat = '6afff81825e7cd0e1237ebb5'
  const stamp = '2026-12-29 12:00:00'
  state.log[retreat] = { status: 'failed', stamp }
  assert.equal(statusOf(state, id), 'idle')
  state.log[retreat].status = 'done'
  assert.equal(statusOf(state, id), 'active')
  assert.equal(taskLog(state.log, id).inferredFrom, 'Failed Retreat')
  assert.deepEqual(goals.filter(g => goalProgress(state, id, g)).map(g => g.id), [id + '-0c'])
  assert.ok(mergeLog(state, { [logId]: { status: 'done', stamp: '2026-12-28 12:00:00' } }))
  assert.equal(statusOf(state, id), 'done')
  assert.deepEqual(goals.filter(g => goalProgress(state, id, g)).map(g => g.id), [id + '-0c'])
  const skies = task('Falling Skies')
  const entry = state.manual[skies.id] = { note: '测试', choice: 'keep', ticks: {} }
  setProgress(entry, skies.goals[0], 1)
  assert.equal(statusOf(state, skies.id), 'active')
  entry.status = 'failed'
  mergeLog(state, { [skies.logId]: { status: 'done', stamp } })
  assert.equal(statusOf(state, skies.id), 'failed')
  resumeLog(state, skies.id)
  assert.equal(statusOf(state, skies.id), 'done')
  assert.deepEqual(entry, { note: '测试', choice: 'keep', ticks: { [skies.goals[0].id]: 1 } })
})

test('按 PvE 委托前置逐项推断，不外推交物、其他章节或结局', () => {
  const state = snapshot()
  const tour = task('Tour'), boreas = task('Boreas')
  const checked = t => t.goals.filter(g => goalProgress(state, t.id, g)).map(g => g.id.slice(-2))
  const stamp = '2026-12-29 12:00:00'
  const active = { status: 'active', stamp }
  const done = { status: 'done', stamp }
  const events = {
    '6a763df2161e4b45b1015663': active,
    '657315ddab5a49b71f098853': done,
    '5ae449c386f7744bde357697': active,
    '657315e270bb0b8dba00cc48': done,
    '657315e4a6af4ab4b50f3459': active,
    '69ce1de03e15cd80bd06f6c9': done,
  }
  state.since = stamp
  assert.equal(mergeLog(state, events), false)
  assert.deepEqual(checked(tour), [])
  delete state.since
  assert.ok(mergeLog(state, events))
  assert.deepEqual(checked(tour), ['01', '14', '03', '15', '16'])
  assert.deepEqual(checked(boreas), ['1a'])
  assert.deepEqual(stories.filter(t => statusOf(state, t.id) === 'active'), [tour, boreas])
  assert.equal(taskLog(state.log, boreas.id).inferredFrom, 'Oil Change')
  assert.deepEqual(state.manual, {})
  assert.deepEqual(state.log, events)
  assert.deepEqual(checked(task('The Ticket')), [])
})

test('同一对话选最新有效来源，手动取消随备份保留，恢复后重新按日志计算', () => {
  const state = snapshot()
  const { id, goals } = task('Tour')
  const talk = goals.find(g => g.id === id + '-16')
  const weapons = goals.find(g => g.id === id + '-07')
  state.manual[id] = { status: 'active', ticks: { [weapons.id]: 1 } }
  state.log = {
    '5d2495a886f77425cd51e403': { status: 'active', stamp: '2026-12-29 12:00:01' },
    '657315e4a6af4ab4b50f3459': { status: 'done', stamp: '2026-12-29 12:00:00' },
    '675c1570526ff496850895d9': { status: 'failed', stamp: '2026-12-29 12:00:02' },
  }
  assert.equal(goalEvidence(state, id, talk).name, 'Introduction')
  assert.equal(goalProgress(state, id, talk), 1)
  assert.equal(goalProgress(state, id, weapons), 1)
  setProgress(state.manual[id], talk, 0)
  const restored = validateBackupPayload(formatBackupPayload(state))
  resumeLog(restored, id)
  assert.equal(goalProgress(restored, id, talk), 0)
  delete restored.manual[id].ticks[talk.id]
  assert.equal(goalProgress(restored, id, talk), 1)
  restored.log = {}
  assert.equal(goalProgress(restored, id, talk), 0)
  assert.equal(goalProgress(restored, id, weapons), 1)
})

test('PvE 剧情的固定编号、中英文名及章节前置', () => {
  assert.deepEqual(Object.fromEntries(stories.map((t) => [t.en, t.id])), {
    Tour: 'manual-ef70-0001-01',
    'Falling Skies': 'manual-ef70-0001-02',
    'Blue Fire': 'manual-ef70-0001-03',
    'Accidental Witness': 'manual-ef70-0001-04',
    'The Labyrinth': 'manual-ef70-0001-05',
    'The Unheard': 'manual-ef70-0001-06',
    'They Are Already Here': 'manual-ef70-0001-07',
    Batya: 'manual-ef70-0001-08',
    Boreas: 'manual-ef70-0001-09',
    'The Ticket': 'manual-ef70-0001-0a',
  })
  assert.deepEqual(task('Falling Skies').needs, [task('Tour').id])
  assert.deepEqual(task('The Ticket').needs, [task('Falling Skies').id])
  assert.ok(task('The Ticket').maps.includes('terminal'))
  assert.ok(task('Boreas').maps.includes('icebreaker'))
  assert.ok(task('The Labyrinth').maps.includes('the-labyrinth'))
  for (const t of storyTasks) {
    assert.match(t.name, cn)
    assert.match(t.en, /[A-Za-z]/)
    assert.match(t.description, cn)
    assert.ok(t.requirements.length && t.requirements.every((s) => typeof s === 'string' && cn.test(s)))
    assert.equal(new URL(t.wikiLink).protocol, 'https:')
    assert.equal(t.mapScope, 'specific')
    assert.ok(t.maps.length && t.maps.every((key) => logMaps.has(key) && Object.hasOwn(maps, key)))
    assert.equal(new Set(t.maps).size, t.maps.length)
    assert.ok(t.needs.every((id) => id !== t.id && stories.some((p) => p.id === id)))
  }
})

test('剧情目标可勾选，编号独立于商人目录、自建任务和游戏日志，不生成坐标', () => {
  const catalog = readJson('tasks.json')
  const used = new Set(catalog.flatMap((t) => [t.id, ...t.goals.map((g) => g.id)]))
  const state = snapshot()
  const event = { status: 'done', stamp: '2026-12-28 01:00:00' }
  for (const t of storyTasks) {
    assert.equal(Object.hasOwn(t, 'custom'), false)
    assert.match(t.id, /^manual-[a-f0-9-]+$/)
    assert.ok(!used.has(t.id))
    used.add(t.id)
    assert.equal(mergeLog(state, { [t.id]: event }), false)
    state.pins.push(t.id)
    const entry = state.manual[t.id] = { status: 'active' }
    assert.ok(t.goals.length)
    for (const g of t.goals) {
      assert.ok(g.id.startsWith(t.id + '-') && !used.has(g.id))
      used.add(g.id)
      assert.match(g.name, cn)
      assert.ok(Number.isSafeInteger(g.n) && g.n > 0)
      assert.equal(typeof g.optional, 'boolean')
      assert.deepEqual(g.points, [])
      setProgress(entry, g, 1)
      assert.equal(goalProgress(state, t.id, g), 1)
    }
  }
  assert.deepEqual(readProgress(state), state)
  assert.deepEqual(state.log, {})
})

test('1.4.0.0 特别任务以港口通话及 Jaeger 信任度为条件，覆盖三项试炼和邀请', () => {
  const special = storyTasks.filter((t) => t.category !== 'story')
  assert.deepEqual(special.map((t) => t.en), ['The Guiding Hand'])
  const [hand] = special
  assert.equal(hand.category, 'special')
  assert.equal(hand.trader, 'Jaeger')
  assert.equal(hand.wikiLink, 'https://store.steampowered.com/news/app/3932890/view/759583093144161401')
  assert.deepEqual(hand.needs, [task('Tour').id])
  assert.match(hand.requirements.join(' '), /港口.*对讲机.*守军.*Jaeger.*2 级/)
  for (const name of ['Failed Retreat', 'Trails', 'The Mark', 'Blind Ones', 'Master of The Dark', "In Beast's Skin", 'Invitation']) {
    assert.ok(hand.goals.some((g) => g.name.startsWith(name)))
  }
  assert.doesNotMatch(JSON.stringify(storyTasks), /UNTAR Control|PvP Season/)
})

test('手提箱、碎片及门票结局的单选记录随格式 1 备份恢复，切换时保留其他记录', () => {
  const branches = storyTasks.filter((t) => t.choices)
  assert.deepEqual(Object.fromEntries(branches.map((t) => [t.en, t.choices.map((c) => c.id)])), {
    'Falling Skies': ['keep', 'prapor'],
    'Blue Fire': ['keep', 'sell'],
    'The Ticket': ['savior', 'debtor', 'survivor', 'fallen'],
  })
  const state = snapshot()
  state.map = 'shoreline'
  for (const t of branches) {
    const entry = state.manual[t.id] = { note: '保留笔记', status: 'active' }
    setProgress(entry, t.goals[0], 1)
    state.pins.push(t.id)
    for (const choice of t.choices) {
      assert.match(choice.label, cn)
      assert.match(choice.description, cn)
      entry.choice = choice.id
      const payload = JSON.parse(JSON.stringify(formatBackupPayload(state)))
      assert.equal(payload.format, 1)
      const restored = validateBackupPayload(payload, { mapKeys: maps })
      assert.deepEqual(restored, state)
      assert.equal(statusOf(restored, t.id), 'active')
      delete restored.manual[t.id].choice
      assert.equal(readProgress(restored).manual[t.id].choice, undefined)
      assert.equal(entry.choice, choice.id)
    }
  }
})

test('没有分支的旧档和新版未知分支都保留，非法值不进入存档', () => {
  const old = { manual: { 'manual-1234': { note: '旧记录', ticks: { a: 1 } } } }
  assert.deepEqual(readProgress(old), old)
  const state = { ...snapshot(), ...old }
  assert.deepEqual(validateBackupPayload({ format: 1, state }), state)
  const id = task('The Ticket').id
  state.manual[id] = { choice: 'future-path' }
  assert.deepEqual(readProgress(state), state)
  for (const value of [null, 1, [], {}, false, '', 'a'.repeat(65), 'abc def', '<html>']) {
    state.manual[id].choice = value
    assert.throws(() => readProgress(state))
    assert.throws(() => validateBackupPayload({ format: 1, state }), /备份无效/)
  }
})
