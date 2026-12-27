import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { storyTasks } from '../web/story-tasks.js'
import { goalProgress, mapKeys, mergeLog, setProgress, statusOf } from '../web/core.js'
import { formatBackupPayload, readProgress, validateBackupPayload } from '../src/progress.mjs'

const readJson = (name) => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'))
const maps = readJson('maps.json')
const logMaps = new Set(Object.values(mapKeys))
const task = (en) => storyTasks.find((entry) => entry.en === en)
const stories = storyTasks.filter((entry) => entry.category === 'story')
const cn = /\p{Script=Han}/u
const snapshot = () => ({ pins: [], manual: {}, log: {}, layers: {}, custom: [] })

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
