import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildTaskCatalog, taskFeed } from '../src/task-feed.mjs'
import { catalogPreview, previewDetail } from '../src/task-preview.mjs'

const taskId = 'a'.repeat(24)
const goalId = 'b'.repeat(24)
const itemId = 'c'.repeat(24)
const mapKeys = ['factory', 'ground-zero', 'the-lab', 'woods']
const day = 86400000

test('随包 PvE 目录保留狗牌变体、掷弹兵商人等级及无地图任务的不同范围', () => {
  const items = JSON.parse(readFileSync(new URL('../web/items.json', import.meta.url)))
  const tasks = JSON.parse(readFileSync(new URL('../web/tasks.json', import.meta.url)))
  const task = name => tasks.find(t => t.en === name)
  const usec = '6ab60a4d5c0779ba1e0aabad'
  assert.equal(items[usec].en, 'Dogtag USEC')
  for (const name of ['The Punisher - Part 6', 'Trophies']) {
    const matching = task(name).goals.filter(g => g.supply?.ids.includes(usec))
    assert.equal(matching.length, 1)
    assert.match(matching[0].name, /USEC/)
    assert.equal(matching[0].n, 10)
  }
  assert.equal(task('Grenadier').mapScope, 'general')
  assert.ok(task('Grenadier').requirements.includes('商人等级 · Prapor ≥ 2'))
  assert.equal(task('A Bitter Victory').mapScope, 'unknown')
  assert.ok(tasks.every(t => Array.isArray(t.requirements) && (t.maps.length
    ? t.mapScope === 'specific' : ['general', 'unknown'].includes(t.mapScope))))
})

test('小本生意 3 的森林目标与地标一致，上游修订后不再交换坐标', () => {
  const id = '66631493312343839d032d22'
  const village = '666733e565831d5bafa18bbb'
  const mill = '666733e7430c8972d6a5f438'
  const raw = sources()
  const checkpoint = { x: 195.98, z: -7.24, y: 1.03 }
  const backyard = { x: -88.7, z: -717.61, y: 12.55 }
  const objective = (id, position) => ({ id, description: id, type: 'plantItem', zones: [{ map: 'forest', position }] })
  const task = raw.tasks.data.tasks[taskId]
  raw.tasks.data.tasks = { [id]: task }
  Object.assign(raw.tasks_zh.data, { [village]: '河边村庄', [mill]: '锯木厂' })
  const bundled = JSON.parse(readFileSync(new URL('../web/tasks.json', import.meta.url))).find(t => t.id === id)
  const points = t => [village, mill].map(id => t.goals.find(g => g.id === id).points[0])
  const expected = [['woods', -88.7, -717.61, 12.6], ['woods', 195.98, -7.24, 1]]
  assert.deepEqual(points(bundled), expected)
  const build = () => points(buildTaskCatalog(raw, { mapKeys }).tasks[0])
  task.objectives = [objective(mill, backyard), objective(village, checkpoint)]
  assert.deepEqual(build(), expected)
  task.objectives = [objective(village, backyard), objective(mill, checkpoint)]
  assert.deepEqual(build(), expected)
  task.objectives = [objective(village, { ...checkpoint, x: 197 }), objective(mill, backyard)]
  assert.equal(build()[0][1], 197)
})

function sources() {
  const task = {
    name: 'taskName', normalizedName: 'first-task', trader: 'tr', minPlayerLevel: 0, map: 'night',
    taskRequirements: [],
    objectives: [{
      id: goalId, type: 'giveItem', description: 'goal', count: 0, items: [], item: itemId,
      zones: [{ map: 'high', position: { x: 1.125, z: -3.625, y: 4.25 } }],
    }],
  }
  return {
    tasks: { data: { tasks: { [taskId]: task } } },
    tasks_zh: { data: { taskName: '新任务', goal: '上交物品' } },
    tasks_en: { data: { taskName: 'First task', goal: 'Give item' } },
    traders: { data: { tr: { name: 'nickname' } } },
    traders_en: { data: { nickname: 'Therapist' } },
    items_zh: { data: { [itemId + ' Name']: '绷带', [itemId + ' ShortName']: '绷' } },
    items_en: { data: { [itemId + ' Name']: 'Bandage', [itemId + ' ShortName']: 'B' } },
    maps: { data: { maps: {
      night: { normalizedName: 'night-factory' },
      high: { normalizedName: 'ground-zero-21' },
      tutorial: { normalizedName: 'ground-zero-tutorial' },
      dark: { normalizedName: 'the-lab-dark' },
      forest: { normalizedName: 'woods' },
      extra: { normalizedName: 'new-map' },
    } } },
  }
}

test('转换 PvE 数据保留等级零、完成前置和已知地图，坐标按偶数舍入后在每个目标内去重', () => {
  const raw = sources()
  const task = raw.tasks.data.tasks[taskId]
  const [first] = task.objectives
  first.zones.push(
    { map: 'tutorial', position: { x: 1.119, z: -3.621, y: 4.21 } },
    { map: 'dark', position: { x: 1.375, z: -1.375, y: -4.75 } },
    { map: 'extra', position: { x: 1, z: 2, y: 3 } },
  )
  first.maps = ['extra', 'forest', 'forest', 'unknown']
  task.objectives.push({ id: itemId, type: 'visit', count: null, description: 'unknown', zones: [first.zones[0]] })
  task.taskRequirements = [
    { task: goalId, status: ['complete'] }, { task: 'active', status: ['active'] },
    { task: 'mixed', status: ['complete', 'failed'] }, { task: 'invalid', status: 'complete' }, {},
  ]
  const before = structuredClone(raw)
  const catalog = buildTaskCatalog(raw, { mapKeys: new Set(mapKeys) })
  assert.deepEqual(raw, before)
  assert.deepEqual(catalog, {
    tasks: [{
      id: taskId, name: '新任务', en: 'First task', trader: 'Therapist', level: 0,
      maps: mapKeys, mapScope: 'specific', needs: [goalId],
      requirements: [
        '前置任务 · 「' + goalId + '」已完成', '前置状态 · 「active」进行中', '前置状态 · 「mixed」已完成或已失败',
      ],
      goals: [{
        id: goalId, name: '上交物品', n: 1, optional: false,
        points: [['ground-zero', 1.12, -3.62, 4.2], ['the-lab', 1.38, -1.38, -4.8]],
        supply: { group: 'give', ids: [itemId], flags: [] },
      }, {
        id: itemId, name: '请核对游戏内目标 · visit', n: 1, optional: false,
        points: [['ground-zero', 1.12, -3.62, 4.2]],
      }],
    }],
    items: { [itemId]: { name: '绷带', en: 'Bandage', short: '绷' } },
  })
})

test('任务链接与钥匙按地图转换，稳定去重并收录仅由钥匙引用的物品，重启后可离线使用', async (t) => {
  const { raw, options } = fixture(t)
  const task = raw.tasks.data.tasks[taskId]
  const key = '1'.repeat(24)
  const other = '2'.repeat(24)
  task.wikiLink = 'https://example.org/wiki/Key?lang=zh#room'
  task.neededKeys = [
    { map: 'night', keys: [other, 'invalid', key, null, other, [key]] },
    { map: 'dark', keys: [key] }, { map: 'high', keys: [other] },
    { map: 'tutorial', keys: [key] }, { map: 'extra', keys: [itemId] },
    null, { keys: [] }, { keys: 'bad' }, { keys: ['z'.repeat(24)] },
  ]
  raw.items_zh.data[key + ' Name'] = '正门钥匙'
  raw.tasks_zh.data[key + ' Name'] = '备用译名'
  raw.items_en.data[key + ' Name'] = 'Front key'
  raw.tasks_zh.data[other + ' Name'] = '后门钥匙'
  raw.tasks_zh.data[other + ' ShortName'] = '后门'
  raw.tasks_en.data[other + ' Name'] = 'Back key'
  const { items, tasks: [result] } = await taskFeed(options).update()
  assert.equal(result.wikiLink, task.wikiLink)
  assert.deepEqual(result.neededKeys, [
    { map: 'factory', keys: [other, key] }, { map: 'the-lab', keys: [key] },
    { map: 'ground-zero', keys: [other] }, { map: 'ground-zero', keys: [key] }, { map: '', keys: [itemId] },
  ])
  assert.deepEqual(items[key], { name: '正门钥匙', en: 'Front key', short: '' })
  assert.deepEqual(items[other], { name: '后门钥匙', en: 'Back key', short: '后门' })
  assert.deepEqual(taskFeed(options).current().tasks[0], result)
  task.neededKeys = [{ keys: ['bad'] }]
  for (const link of ['http://example.org', 'https://user@host', 'https://', 'https://a\\b', 'https://a/\n', null]) {
    task.wikiLink = link
    const [clean] = buildTaskCatalog(raw, { mapKeys }).tasks
    assert.equal('wikiLink' in clean, false)
    assert.equal('neededKeys' in clean, false)
  }
})

test('目录转换统一任务编号及其前置任务的大小写', () => {
  const raw = sources()
  const task = raw.tasks.data.tasks[taskId]
  raw.tasks.data.tasks = { [taskId.toUpperCase()]: task }
  task.taskRequirements = [{ task: goalId.toUpperCase(), status: ['complete'] }]
  const [result] = buildTaskCatalog(raw, { mapKeys }).tasks
  assert.equal(result.id, taskId)
  assert.deepEqual(result.needs, [goalId])
})

test('只将单一完成关系用于跳转，其余状态、等级、声望、对话和未命名全局变量均保留', () => {
  const raw = sources()
  const tasks = raw.tasks.data.tasks
  const task = tasks[taskId]
  const previous = '1'.repeat(24)
  tasks[previous] = { ...task, name: 'before', objectives: [] }
  raw.tasks_zh.data.before = '第一步'
  Object.assign(task, {
    taskRequirements: [{ task: previous, status: ['active', 'complete'] }, { task: goalId, status: ['failed'] }],
    traderRequirements: [
      { trader: 'tr', requirementType: 'level', compareMethod: '>=', value: 2 },
      { trader: 'tr', requirementType: 'reputation', compareMethod: '<=', value: -1 },
    ],
    otherRequirements: [
      { type: 'dialogue', traders: ['tr'] },
      { type: 'globalVariable', variableId: itemId, compareMethod: '>=', value: 3 },
    ],
    factionName: 'USEC', availableDelaySecondsMin: 1800, availableDelaySecondsMax: 2100, category: 'special',
  })
  const [result] = buildTaskCatalog(raw, { mapKeys }).tasks
  assert.deepEqual(result.needs, [])
  assert.deepEqual(result.statusNeeds, [
    { id: previous, states: ['active', 'complete'] }, { id: goalId, states: ['failed'] },
  ])
  assert.equal(result.category, 'special')
  assert.deepEqual(result.requirements, [
    '前置状态 · 「第一步」进行中或已完成', '前置状态 · 「' + goalId + '」已失败',
    '商人等级 · Therapist ≥ 2', '商人声望 · Therapist ≤ -1', '商人对话 · 与 Therapist 交谈',
    '全局变量 · ' + itemId + ' ≥ 3（具体含义请核对游戏）', '阵营 · USEC', '解锁等待 · 30 分钟 至 35 分钟',
  ])
})

test('地图范围区分通用射击目标、未知地点、竞技场和不支持的地图', () => {
  const raw = sources()
  const task = raw.tasks.data.tasks[taskId]
  const shot = { id: goalId, type: 'shoot', description: 'goal', maps: [], zones: [], targetNames: ['Any'] }
  function scope(map, goal) {
    task.map = map
    task.objectives = [{ ...shot, ...goal }]
    return buildTaskCatalog(raw, { mapKeys }).tasks[0].mapScope
  }
  raw.tasks_en.data.goal = 'Eliminate any target with hand grenades or grenade launchers'
  assert.equal(scope(null), 'general')
  assert.equal(scope(undefined), 'unknown')
  assert.equal(scope('extra'), 'unknown')
  assert.equal(scope(null, { maps: ['extra'] }), 'unknown')
  assert.equal(scope(null, { zones: [{ map: 'unknown' }] }), 'unknown')
  assert.equal(scope(null, { maps: undefined }), 'unknown')
  assert.equal(scope(null, { targetNames: ['Boss'] }), 'unknown')
  assert.equal(scope(null, { type: 'visit' }), 'unknown')
  assert.equal(scope(null, { type: 'findItem' }), 'general')
  assert.equal(scope(null, { maps: ['forest'] }), 'specific')
  raw.tasks_en.data.goal = 'Eliminate enemies in Arena'
  assert.equal(scope(null), 'unknown')
})

test('商人、对话、变量、非完成前置和地图覆盖率分别保护最近的缓存', async (t) => {
  const { raw, options } = fixture(t)
  const task = raw.tasks.data.tasks[taskId]
  const feed = taskFeed(options)
  task.minPlayerLevel = 6
  task.objectives[0].count = 5
  task.objectives[0].foundInRaid = true
  task.traderRequirements = [{ trader: 'tr', requirementType: 'level', compareMethod: '>=', value: 3 }]
  task.otherRequirements = [
    { type: 'dialogue', traders: ['tr'] },
    { type: 'globalVariable', compareMethod: '>=', variableId: goalId, value: 1 },
  ]
  task.taskRequirements = [{ task: goalId, status: ['active', 'failed'] }]
  const saved = await feed.update()
  const disk = readFileSync(options.cache)
  for (const patch of [
    { minPlayerLevel: undefined }, { objectives: [{ ...task.objectives[0], count: undefined }] },
    { objectives: [{ ...task.objectives[0], foundInRaid: undefined }] },
    { traderRequirements: [] }, { taskRequirements: [] },
    { otherRequirements: task.otherRequirements.slice(1) }, { otherRequirements: task.otherRequirements.slice(0, 1) },
    { map: null, objectives: [{ ...task.objectives[0], zones: [] }] },
  ]) {
    raw.tasks.data.tasks[taskId] = { ...task, ...patch }
    await assert.rejects(feed.update({ confirm: () => assert.fail('无效数据不应进入预览') }), /不完整/)
    assert.deepEqual(feed.current(), saved)
    assert.deepEqual(readFileSync(options.cache), disk)
  }
})

test('前置条件、Wiki 链接和钥匙覆盖率分别保护随包资料、已成功更新的缓存及其离线重启', async (t) => {
  const { raw, options } = fixture(t)
  const task = raw.tasks.data.tasks[taskId]
  task.wikiLink = 'https://example.org/wiki/Keys'
  task.neededKeys = [{ map: 'night', keys: [itemId] }]
  task.taskRequirements = [{ task: goalId, status: ['complete'] }]
  const feed = taskFeed(options)
  const good = await feed.update()
  const bytes = readFileSync(options.cache)
  for (const field of ['taskRequirements', 'wikiLink', 'neededKeys']) {
    const original = task[field]
    delete task[field]
    await assert.rejects(feed.update({ force: true }), /不完整/)
    assert.deepEqual(feed.current(), good)
    assert.deepEqual(readFileSync(options.cache), bytes)
    assert.deepEqual(taskFeed(options).current().tasks, good.tasks)
    task[field] = original
  }
  const bundled = buildTaskCatalog(raw, { mapKeys })
  const next = fixture(t, bundled)
  await assert.rejects(taskFeed(next.options).update(), /不完整/)
  assert.equal(existsSync(next.options.cache), false)
})

test('六种物资目标使用非空编号列表或对应的备用编号，保留标志顺序、译名回退和可选数量', () => {
  const raw = sources()
  const task = raw.tasks.data.tasks[taskId]
  task.map = 'extra'
  task.minPlayerLevel = -1
  task.trader = 'missing'
  raw.tasks_zh.data = { 'q Name': '任务物品', 'b Name': '未收录的任务译名' }
  raw.tasks_en.data['q Name'] = 'Quest item'
  raw.items_en.data['b Name'] = 'Box'
  raw.items_en.data['b ShortName'] = 'Box'
  task.objectives = [
    { type: 'giveItem', items: [itemId, 'b', itemId], item: 'ignore', count: 5 },
    { type: 'giveQuestItem', items: [], questItem: 'q', markerItem: 'ignore', optional: true, foundInRaid: true },
    { type: 'buildWeapon', item: itemId, foundInRaid: true, dogTagLevel: 7, minDurability: 2, maxDurability: 90, optional: true },
    { type: 'plantItem', items: [], item: 'b', maxDurability: 100 },
    { type: 'plantQuestItem', questItem: 'q' },
    { type: 'mark', items: [], markerItem: 'b', item: 'ignore', optional: true },
    { type: 'findItem', items: ['ignore'] },
  ].map((o, i) => ({ id: String(i).padStart(24, '0'), description: 'goal', ...o }))
  const { tasks: [result], items } = buildTaskCatalog(raw, { mapKeys })
  assert.equal(result.name, 'First task')
  assert.equal(result.level, 1)
  assert.equal(result.trader, '其他')
  assert.deepEqual(result.maps, [])
  assert.equal(result.goals[0].n, 5)
  assert.equal(result.goals[0].name, 'Give item')
  assert.equal(result.goals[1].optional, true)
  assert.deepEqual(result.goals.map((g) => g.supply), [
    { group: 'give', ids: ['b', itemId], flags: [] },
    { group: 'give', ids: ['q'], flags: ['战局中找到', '任务专用', '可选'] },
    { group: 'give', ids: [itemId], flags: ['战局中找到', '按要求改装', '狗牌 ≥ 7 级', '耐久 ≥ 2%', '耐久 ≤ 90%', '可选'] },
    { group: 'plant', ids: ['b'], flags: [] },
    { group: 'plant', ids: ['q'], flags: ['任务专用'] },
    { group: 'plant', ids: ['b'], flags: ['标记', '可选'] },
    undefined,
  ])
  assert.deepEqual(items, {
    [itemId]: { name: '绷带', en: 'Bandage', short: '绷' },
    q: { name: '任务物品', en: 'Quest item', short: '' },
    b: { name: 'Box', en: 'Box', short: 'Box' },
  })
})

function fixture(t, bundled = buildTaskCatalog(sources(), { mapKeys })) {
  const dir = mkdtempSync(join(tmpdir(), 'pve-tasks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundleTasks = join(dir, 'tasks.json')
  const bundleItems = join(dir, 'items.json')
  const cache = join(dir, 'data', 'tasks.json')
  if (bundled.tasks.length) bundled.tasks[0].name = '内置任务'
  writeFileSync(bundleTasks, JSON.stringify(bundled.tasks))
  writeFileSync(bundleItems, JSON.stringify(bundled.items))
  const raw = sources()
  const clock = { time: 1000 }
  const calls = []
  async function request(url, options) {
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    const key = url.split('/').at(-1)
    assert.equal(url, 'https://json.tarkov.dev/pve/' + key)
    calls.push(key)
    return Response.json(raw[key])
  }
  const options = { bundleTasks, bundleItems, cache, appVersion: '0.1.0', mapKeys, request, now: () => clock.time }
  return { options, bundled, raw, clock, calls }
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const bundleHash = ({ bundleTasks, bundleItems }) => createHash('sha256')
  .update(readFileSync(bundleTasks)).update('\0').update(readFileSync(bundleItems)).digest('hex')

test('启动离线读取，八个请求共用一次更新，目录快照与内部数据隔离，重启读取有效缓存', async (t) => {
  const { options, bundled, raw, calls, clock } = fixture(t)
  raw.tasks.data.tasks[taskId].objectives[0].zones[0].position.y = -0.01
  const feed = taskFeed(options)
  const initial = feed.current()
  assert.match(initial.version, /^PvE [0-9a-f]{10}$/)
  assert.deepEqual(initial, { ...bundled, version: initial.version, source: 'bundle', updatedAt: null, revision: 1 })
  initial.tasks.pop()
  initial.items[itemId].name = '修改'
  assert.deepEqual(feed.current().tasks, bundled.tasks)
  assert.deepEqual(feed.current().items, bundled.items)
  assert.equal(feed.shouldAutoUpdate(), true)
  assert.deepEqual(calls, [])
  const first = feed.update()
  assert.equal(feed.update({ force: true }), first)
  const snapshot = await first
  assert.equal(snapshot.tasks[0].goals[0].points[0][3], -0)
  assert.deepEqual(calls.sort(), Object.keys(raw).sort())
  const catalog = buildTaskCatalog(raw, { mapKeys })
  assert.notEqual(snapshot.version, initial.version)
  const expected = { ...catalog, version: snapshot.version, source: 'cache', updatedAt: clock.time, revision: 2 }
  assert.deepEqual(snapshot, expected)
  snapshot.tasks[0].goals[0].supply.ids.pop()
  snapshot.items[itemId].name = '修改'
  assert.deepEqual(feed.current(), expected)
  assert.deepEqual(readJson(options.cache), {
    format: 1, asOf: clock.time, appVersion: '0.1.0', bundleHash: bundleHash(options), ...catalog,
  })
  assert.equal(existsSync(options.cache + '.part'), false)
  const reopened = taskFeed({ ...options, appVersion: '0.2.0' })
  assert.deepEqual(reopened.current(), { ...expected, revision: 1 })
  assert.equal(reopened.shouldAutoUpdate(), false)
  clock.time += day - 1
  assert.equal(reopened.shouldAutoUpdate(), false)
  assert.equal(reopened.shouldAutoUpdate(day - 1), true)
  clock.time++
  assert.equal(reopened.shouldAutoUpdate(), true)
})

test('成功下载冷却 60 秒，强制更新跳过冷却，重置同步清除缓存和冷却', async (t) => {
  const { options, clock, calls, bundled } = fixture(t)
  const feed = taskFeed(options)
  const { version } = feed.current()
  const first = await feed.update()
  clock.time += 59999
  assert.deepEqual(await feed.update(), first)
  assert.equal(calls.length, 8)
  clock.time++
  assert.equal((await feed.update()).revision, 3)
  assert.equal((await feed.update({ force: true })).revision, 4)
  assert.equal(calls.length, 24)
  const reset = feed.reset()
  assert.deepEqual(reset, { ...bundled, version, source: 'bundle', updatedAt: null, revision: 5 })
  assert.equal(existsSync(options.cache), false)
  reset.tasks[0].name = '修改'
  assert.deepEqual(feed.current().tasks, bundled.tasks)
  assert.equal(feed.shouldAutoUpdate(), true)
  assert.equal((await feed.update()).revision, 6)
  assert.equal(calls.length, 32)
})

test('任一内置文件的原始内容变化都会使旧缓存失效，缓存时间或格式无效时退回内置目录', async (t) => {
  const { options, bundled } = fixture(t)
  const { version } = taskFeed(options).current()
  await taskFeed(options).update()
  const cached = readJson(options.cache)
  const fallback = () => assert.deepEqual(taskFeed(options).current(), {
    ...bundled, version, source: 'bundle', updatedAt: null, revision: 1,
  })
  for (const path of [options.bundleTasks, options.bundleItems]) {
    const original = readFileSync(path, 'utf8')
    writeFileSync(path, original + '\n')
    fallback()
    writeFileSync(path, original)
    assert.equal(taskFeed(options).current().source, 'cache')
  }
  for (const patch of [{ format: 2 }, { asOf: '1000' }, { asOf: null }, { bundleHash: 'old' }]) {
    writeFileSync(options.cache, JSON.stringify({ ...cached, ...patch }))
    fallback()
  }
  writeFileSync(options.cache, '{')
  fallback()
})

test('缓存逐项校验任务、跨任务目标编号、地图坐标和物品引用，拒绝不合法字段', async (t) => {
  const { options } = fixture(t)
  await taskFeed(options).update()
  const valid = readJson(options.cache)
  for (const invalidate of [
    (c) => c.tasks.push(c.tasks[0]),
    (c) => c.tasks.push({ ...c.tasks[0], id: 'd'.repeat(24) }),
    (c) => { c.tasks = {} },
    (_, task) => { task.id = 'short' },
    (_, task) => { task.name = ' ' },
    (_, task) => { task.trader = '' },
    (_, task) => { task.en = null },
    (_, task) => { task.level = -1 },
    (_, task) => { task.level = 1.5 },
    (_, task) => { task.goals = null },
    (_, task) => task.maps.push('unsupported'),
    (_, task) => { task.mapScope = 'general' },
    (_, task) => { task.mapScope = 'bad' },
    (_, task) => { task.requirements = [''] },
    (_, task) => { task.requirements = 'bad' },
    (_, task) => { task.category = 'bad' },
    (_, task, g) => { g.id = 'x'.repeat(24) },
    (_, task, g) => { g.name = '' },
    (_, task, g) => { g.n = 0 },
    (_, task, g) => { g.n = 1.5 },
    (_, task, g) => { g.optional = 0 },
    (_, task, g) => { g.points[0][0] = 'unknown' },
    (_, task, g) => { g.points[0][1] = null },
    (_, task, g) => g.points[0].pop(),
    (_, task, g) => { g.supply.ids = [] },
    (_, task, g) => g.supply.ids.push('missing'),
    (c, _, g) => {
      c.items['bad"id'] = { name: '恶意', en: 'Bad', short: '' }
      g.supply.ids.push('bad"id')
    },
    (c) => { c.items[itemId].name = ' ' },
    (c) => { c.items[itemId].en = '' },
    (_, task) => { task.needs = ['not-hex'] },
    (_, task) => { task.statusNeeds = [{ id: 'bad', states: ['failed'] }] },
    (_, task) => { task.statusNeeds = [{ id: goalId, states: [] }] },
    (_, task) => { task.wikiLink = 'https://user:pw@host/' },
    (_, task) => { task.wikiLink = null },
    (_, task) => { task.neededKeys = [] },
    (_, task) => { task.neededKeys = [{ map: 'unknown', keys: [itemId] }] },
    (_, task) => { task.neededKeys = [{ map: '', keys: [] }] },
    (_, task) => { task.neededKeys = [{ map: 'woods', keys: ['bad'] }] },
    (_, task) => { task.neededKeys = [{ map: 'woods', keys: ['9'.repeat(24)] }] },
  ]) {
    const cached = structuredClone(valid)
    invalidate(cached, cached.tasks[0], cached.tasks[0].goals[0])
    writeFileSync(options.cache, JSON.stringify(cached))
    assert.equal(taskFeed(options).current().source, 'bundle', String(invalidate))
  }
})

test('缓存要求内置任务数的 95% 和目标、物资、坐标、中文任务名各 90%，临界值有效', (t) => {
  const sample = buildTaskCatalog(sources(), { mapKeys })
  const id = (n) => n.toString(16).padStart(24, '0')
  const tasks = Array.from({ length: 20 }, (_, i) => {
    const task = structuredClone(sample.tasks[0])
    task.id = id(i)
    task.goals[0].id = id(i + 20)
    task.goals.push({ id: id(i + 40), name: '探索', n: 1, optional: false, points: [] })
    return task
  })
  const { options } = fixture(t, { tasks, items: sample.items })
  mkdirSync(dirname(options.cache))
  const cached = { format: 1, asOf: 1, appVersion: '', bundleHash: bundleHash(options), items: sample.items }
  function source(tasks) {
    writeFileSync(options.cache, JSON.stringify({ ...cached, tasks }))
    return taskFeed(options).current().source
  }
  assert.equal(source(tasks.slice(2)), 'bundle')
  const limit = structuredClone(tasks.slice(1))
  limit[0].goals.pop()
  limit[1].goals.pop()
  limit[2].goals[0].points = []
  delete limit[3].goals[0].supply
  limit[4].name = limit[4].en
  assert.equal(source(limit), 'cache')
  for (const reduce of [
    (task) => task.goals.pop(),
    (task) => { delete task.goals[0].supply },
    (task) => { task.goals[0].points = [] },
    (task) => { task.name = task.en },
  ]) {
    const partial = structuredClone(limit)
    reduce(partial.at(-1))
    assert.equal(source(partial), 'bundle', String(reduce))
  }
})

test('两种目标译文都丢失时保护上次任务目录，拒绝旧占位缓存并允许立即重试', async (t) => {
  const { raw, options, clock } = fixture(t)
  const feed = taskFeed(options)
  delete raw.tasks_zh.data.goal
  const saved = await feed.update()
  assert.equal(saved.tasks[0].goals[0].name, 'Give item')
  const disk = readFileSync(options.cache)
  delete raw.tasks_en.data.goal
  clock.time += 500
  await assert.rejects(feed.update({ force: true }), /不完整/)
  assert.deepEqual(feed.current(), saved)
  assert.deepEqual(readFileSync(options.cache), disk)
  assert.equal(taskFeed(options).current().tasks[0].goals[0].name, 'Give item')
  const damaged = JSON.parse(disk)
  damaged.tasks[0].goals[0].name = '请核对游戏内目标 · giveItem'
  writeFileSync(options.cache, JSON.stringify(damaged))
  assert.equal(taskFeed(options).current().source, 'bundle')
  raw.tasks_zh.data.goal = '完成上交'
  assert.equal((await feed.update()).tasks[0].goals[0].name, '完成上交')
  raw.tasks_zh.data.goal = ' '
  raw.tasks_en.data.goal = 'Hand over'
  assert.equal((await feed.update({ force: true })).tasks[0].goals[0].name, 'Hand over')
})

test('目标覆盖率同时保护已下载的新增目标，允许个别新目标缺少译文', async (t) => {
  const { raw, options } = fixture(t)
  const feed = taskFeed(options)
  const goals = raw.tasks.data.tasks[taskId].objectives
  for (let i = 0; i < 10; i++) {
    goals.push({ id: String(i).padStart(24, '0'), type: 'visit', description: 'extra' + i })
    if (i) raw.tasks_zh.data['extra' + i] = '额外目标 ' + i
  }
  assert.match((await feed.update()).tasks[0].goals[1].name, /请核对/)
  for (let i = 1; i < 10; i++) delete raw.tasks_zh.data['extra' + i]
  await assert.rejects(feed.update({ force: true }), /不完整/)
})

test('网络、转换、完整性检查或原子写入失败时保留上次缓存，失败后可立即重试', async (t) => {
  const { options, raw, clock } = fixture(t)
  let failure
  const feed = taskFeed({ ...options, request: (url, init) => failure && url.endsWith('/tasks')
    ? failure() : options.request(url, init) })
  const saved = await feed.update()
  const disk = readFileSync(options.cache, 'utf8')
  clock.time += 60000
  const task = raw.tasks.data.tasks[taskId]
  async function reject() {
    await assert.rejects(feed.update())
    assert.deepEqual(feed.current(), saved)
    assert.equal(readFileSync(options.cache, 'utf8'), disk)
  }
  for (failure of [
    () => { throw Error('offline') },
    () => new Response(null, { status: 503 }),
    () => new Response('{'),
    () => Response.json({ data: { tasks: {} } }),
    () => Response.json({ data: {} }),
  ]) await reject()
  failure = null
  task.objectives.push(task.objectives[0])
  await reject()
  task.objectives.pop()
  raw.tasks_zh.data.taskName = ''
  await reject()
  raw.tasks_zh.data.taskName = '再次更新'
  for (const emptyKey of ['traders', 'traders_en', 'items_zh', 'items_en', 'tasks_en']) {
    const prev = raw[emptyKey].data
    raw[emptyKey].data = {}
    await reject()
    raw[emptyKey].data = prev
  }
  mkdirSync(options.cache + '.part')
  await reject()
  rmdirSync(options.cache + '.part')
  assert.equal((await feed.update()).tasks[0].name, '再次更新')
  assert.equal(feed.current().revision, 3)
})

test('恢复内置目录使旧下载失效，旧请求完成时不能写盘或清除重置后的新请求', async (t) => {
  const { options, bundled } = fixture(t)
  const oldGate = Promise.withResolvers()
  const newGate = Promise.withResolvers()
  let gate = oldGate
  const feed = taskFeed({
    ...options,
    async request(url, init) {
      if (url.endsWith('/tasks')) await gate.promise
      return options.request(url, init)
    },
  })
  const { version } = feed.current()
  const old = feed.update()
  const restored = feed.reset()
  assert.deepEqual(restored, { ...bundled, version, source: 'bundle', updatedAt: null, revision: 2 })
  gate = newGate
  const next = feed.update()
  assert.notEqual(next, old)
  oldGate.resolve()
  await assert.rejects(old, { code: 'RESET_SUPERSEDED' })
  assert.deepEqual(feed.current(), restored)
  assert.equal(existsSync(options.cache), false)
  assert.equal(feed.update(), next)
  newGate.resolve()
  const result = await next
  assert.equal(result.revision, 3)
  assert.deepEqual(readJson(options.cache).tasks, result.tasks)
})

test('清理缓存失败时 reset 不破坏原缓存或正在进行的更新', async (t) => {
  const { options, clock } = fixture(t)
  const gate = Promise.withResolvers()
  let slow = false
  const feed = taskFeed({
    ...options,
    async request(url, init) {
      if (slow && url.endsWith('/tasks')) await gate.promise
      return options.request(url, init)
    },
  })
  const first = await feed.update()
  clock.time += 60000
  slow = true
  const inFlight = feed.update()
  // Replace cache file with a non-empty directory so unlinkSync fails with EPERM/EISDIR
  rmSync(options.cache)
  mkdirSync(options.cache)
  writeFileSync(join(options.cache, 'lock'), '1')
  assert.throws(() => feed.reset())
  assert.equal(feed.current().source, 'cache')
  assert.equal(feed.current().revision, first.revision)
  rmSync(options.cache, { recursive: true, force: true })
  gate.resolve()
  const finished = await inFlight
  assert.equal(finished.source, 'cache')
  assert.equal(finished.revision, first.revision + 1)
})

test('手动预览先校验并列出差异，取消保留缓存，确认只写入已预览的数据', async (t) => {
  const { raw, options, calls } = fixture(t)
  const feed = taskFeed(options)
  const saved = await feed.update()
  const disk = readFileSync(options.cache)
  raw.tasks.data.tasks[taskId].objectives[0].count = 3
  raw.items_zh.data[itemId + ' Name'] = '新绷带'
  let version
  const confirm = (preview) => {
    assert.deepEqual(feed.current(), saved)
    assert.deepEqual(readFileSync(options.cache), disk)
    assert.deepEqual(preview.tasks, { added: [], removed: [], changed: ['新任务（目标物资）'] })
    assert.deepEqual(preview.items.changed, ['新绷带'])
    assert.match(previewDetail(preview), /新任务（目标物资）/)
    assert.equal(preview.fromVersion, saved.version)
    assert.notEqual(preview.toVersion, saved.version)
    version = preview.toVersion
    return false
  }
  await assert.rejects(feed.update({ confirm }), { code: 'UPDATE_CANCELLED' })
  assert.deepEqual(feed.current(), saved)
  assert.deepEqual(readFileSync(options.cache), disk)
  const next = await feed.update({ confirm(preview) {
    confirm(preview)
    raw.tasks.data.tasks[taskId].objectives[0].count = 8
    return true
  } })
  assert.equal(calls.length, 24)
  assert.equal(next.version, version)
  assert.equal(next.tasks[0].goals[0].n, 3)
  assert.equal(taskFeed(options).current().version, version)
  const diff = catalogPreview(saved, { ...next, tasks: [{ ...next.tasks[0], id: itemId }], items: {} })
  assert.deepEqual(diff.tasks, { added: ['新任务'], removed: ['新任务'], changed: [] })
  assert.deepEqual(diff.items.removed, ['绷带'])
})

test('手动更新加入启动下载时仍须确认，等待确认时重置使旧请求失效', async (t) => {
  const { options, calls } = fixture(t)
  const feed = taskFeed(options)
  const auto = feed.update()
  assert.equal(feed.update({ confirm: () => false }), auto)
  await assert.rejects(auto, { code: 'UPDATE_CANCELLED' })
  assert.equal(calls.length, 8)
  assert.equal(existsSync(options.cache), false)
  const opened = Promise.withResolvers()
  const consent = Promise.withResolvers()
  const previewing = feed.update({ confirm() {
    opened.resolve()
    return consent.promise
  } })
  await opened.promise
  const reset = feed.reset()
  consent.resolve(true)
  await assert.rejects(previewing, { code: 'RESET_SUPERSEDED' })
  assert.deepEqual(feed.current(), reset)
  assert.equal(existsSync(options.cache), false)
  assert.equal((await feed.update()).source, 'cache')
})

test('同一旧版随包目录的格式 1 缓存仍可读取，版本从内容计算', async (t) => {
  const legacy = buildTaskCatalog(sources(), { mapKeys })
  delete legacy.tasks[0].requirements
  delete legacy.tasks[0].mapScope
  const { options } = fixture(t, legacy)
  mkdirSync(dirname(options.cache))
  writeFileSync(options.cache, JSON.stringify({ ...legacy, version: '旧标识', format: 1, asOf: 1, bundleHash: bundleHash(options) }))
  const current = taskFeed(options).current()
  assert.equal(current.source, 'cache')
  assert.match(current.version, /^PvE /)
  assert.deepEqual(current.tasks, legacy.tasks)
})
