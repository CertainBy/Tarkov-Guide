import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_ANCHOR_RADIUS,
  DEFAULT_HEIGHT_TOLERANCE,
  collectTaskDetailGuides,
  deriveGuideImageUrl,
  guideImageFallbackUrl,
  guideImageUrl,
  isAllowedRemoteGuideUrl,
  isValidGuideImageSrc,
  matchGoalGuides,
  matchTaskGuide,
  normalizeTaskGuidesIndex,
} from '../web/task-guides.js'

const taskId = 'bp-depot'
const goalId = 'mark-tanker'
const map = 'customs'
const query = { taskId, goalId, map, point: [0, 0, 10] }
const guide = (id, fields = {}) => ({ id, taskId, images: [{ src: 'customs/tanker-01.webp' }], ...fields })
const index = (...entries) => normalizeTaskGuidesIndex({ format: 1, entries })
const anchored = guide('first', { goalId, map, anchor: [3, 4, 10] })
const generic = guide('goal', { goalId })
const old = guide('old', { map, goalId: 'old-id', anchor: [0, 0, 10] })
const fallback = guide('task')

test('goal-anchor > goal > task-anchor > task, independent of order and distance across tiers', () => {
  const entries = [anchored, generic, old, fallback]
  const types = ['goal-anchor', 'goal', 'task-anchor', 'task']
  for (const [i, matchType] of types.entries()) {
    for (const order of [entries.slice(i), entries.slice(i).reverse()]) {
      const data = index(...order)
      assert.deepEqual(matchTaskGuide(data, query), {
        entry: data.entries.find((e) => e.id === entries[i].id),
        tier: i + 1,
        matchType,
        distance: [5, null, 0, null][i],
      })
    }
  }
  assert.equal(matchTaskGuide(index(), query), null)
})

test('油料快车同一目标的四辆油罐车独立匹配，单点图不会变为通用图', () => {
  const data = index(anchored)
  for (const point of [[50, 0], [100, 0], [150, 0], null, [NaN, 0], [0, Infinity], [0]]) {
    assert.equal(matchTaskGuide(data, { ...query, point }), null)
  }
  assert.equal(matchTaskGuide(data, { ...query, map: 'woods' }), null)
  assert.equal(matchTaskGuide(index(old), { ...query, taskId: 'another' }), null)
  assert.equal(matchTaskGuide(index(generic), { ...query, goalId: 'another' }), null)
  for (const id of ['changed', undefined, '']) {
    assert.equal(matchTaskGuide(data, { ...query, goalId: id }).tier, 3)
  }
  assert.equal(matchTaskGuide(index(fallback), { ...query, goalId: undefined }).tier, 4)
})

test('both anchor tiers rank by horizontal distance, height difference, then index order', () => {
  const at = (id, anchor) => guide(id, { goalId, map, anchor })
  const far = at('far', [3, 4, 10])
  const near = at('near', [0, 1, 13])
  const same = at('same', [1, 0, 11])
  const tie = at('tie', [-1, 0, 9])
  const upper = at('upper', [0, 0, 16])
  for (const id of [goalId, 'changed']) {
    const pick = (...entries) => matchTaskGuide(index(...entries), { ...query, goalId: id }).entry.id
    assert.equal(pick(far, upper, near), 'near')
    assert.equal(pick(near, same, tie), 'same')
    assert.equal(pick(near, tie, same), 'tie')
  }
})

test('2D and 3D anchors use inclusive radius and height limits, including explicit zero', () => {
  assert.equal(DEFAULT_ANCHOR_RADIUS, 15)
  assert.equal(DEFAULT_HEIGHT_TOLERANCE, 5)
  const hit = (anchor, limits = {}, point = query.point) =>
    matchTaskGuide(index(guide('a', { map, anchor, ...limits })), { ...query, point })
  assert.equal(hit([9, 12, 15]).distance, 15)
  assert.equal(hit([9, 12.01]), null)
  assert.equal(hit([0, 0, 15.01]), null)
  assert.equal(hit([0, 0, 50], {}, [0, 0]).distance, 0)
  assert.equal(hit([0, 0], {}, [0, 0, 50]).distance, 0)
  assert.equal(hit([16, 0, 16], { radius: 16, heightTolerance: 6 }).distance, 16)
  assert.equal(hit([1, 0], { radius: 0 }), null)
  assert.equal(hit([0, 0, 11], { heightTolerance: 0 }), null)
  assert.ok(hit([0, 0, 10], { radius: 0, heightTolerance: 0 }))
})

test('generic tiers prefer a matching map and never use a different map', () => {
  for (const entry of [generic, fallback]) {
    const local = { ...entry, id: 'local', map }
    const other = { ...entry, id: 'other', map: 'woods' }
    for (const entries of [[other, entry, local], [local, entry, other]]) {
      assert.equal(matchTaskGuide(index(...entries), { ...query, point: null }).entry.id, 'local')
    }
    assert.equal(matchTaskGuide(index(other), query), null)
  }
})

test('only lower-case WebP paths in the guide root or one subdirectory are valid', () => {
  for (const src of ['a.webp', '0_1.webp', 'ground-zero/a_1-2.webp']) {
    assert.ok(isValidGuideImageSrc(src))
    assert.equal(guideImageUrl(src), 'task-guides/' + src)
  }
  for (const src of [null, ['a.webp'], '../a.webp', 'a/../b.webp', 'a/b/c.webp', 'a.png', 'A.webp',
    'a.WEBP', 'a.webp?v=2', '/a.webp', '_a.webp', 'a\\b.webp', 'https://x/a.webp', 'a.webp\n']) {
    assert.equal(isValidGuideImageSrc(src), false)
    assert.equal(guideImageUrl(src), '')
  }
})

test('damaged entries and unusable images are discarded without broadening matches', () => {
  for (const raw of [undefined, null, [], {}, { format: 1, entries: {} }, { format: 2, entries: [generic] }]) {
    assert.deepEqual(normalizeTaskGuidesIndex(raw), { format: 1, updatedAt: '', entries: [] })
  }
  const data = index(null, {}, guide(''), guide('x', { taskId: 3 }), guide('a', { anchor: [0, 0] }),
    ...[[0], [0, '0'], [0, 0, NaN], [0, 0, 0, 0], {}].map((anchor) => guide('broken', { map, anchor })),
    guide('neg', { radius: -1 }), guide('bad', { heightTolerance: Infinity }),
    guide('none', { images: [null, { src: '../a.webp' }] }),
    guide('ok', { images: [{ src: 'a.png' }, { src: 'A.webp' }, { src: 'a.webp', caption: '远景' }] }),
    guide('ok'))
  assert.deepEqual(data.entries.map((e) => e.id), ['ok'])
  assert.deepEqual(data.entries[0].images, [{ src: 'a.webp', caption: '远景' }])
})

test('matchGoalGuides collects one winner per point, in point order, without duplicate guides', () => {
  const data = index(anchored, generic, guide('last', { map, goalId, anchor: [150, 0] }))
  const points = [[map, 150, 0], [map, 0, 0, 10], [map, 3, 4], ['woods', 0, 0], [map, 150, 0]]
  const collect = (filter) => matchGoalGuides(data, { taskId, goalId, points, ...filter }).map((e) => e.id)
  assert.deepEqual(collect(), ['last', 'first', 'goal'])
  assert.deepEqual(collect({ map }), ['last', 'first'])
  assert.deepEqual(collect({ points: [] }), ['goal'])
  assert.deepEqual(collect({ map: 'factory' }), [])
})

const remote = 'https://static.wikia.nocookie.net/escapefromtarkov_gamepedia/images/a/ab/Photo.jpg/revision/latest?cb=2024'
test('remote guide URLs are limited to the exact secure image host', () => {
  assert.equal(isAllowedRemoteGuideUrl(remote), true)
  for (const url of [
    'http://static.wikia.nocookie.net/a', 'https://evil.example/a',
    'https://static.wikia.nocookie.net:443/a', 'https://u@static.wikia.nocookie.net/a',
    'https://static.wikia.nocookie.net/', 'https://static.wikia.nocookie.net/a\\b',
    'https://static.wikia.nocookie.net/a\n', 'https://static.wikia.nocookie.net/a\u0085',
  ]) assert.equal(isAllowedRemoteGuideUrl(url), false, url)
})

test('guide image URLs prefer local assets and derive Wiki thumbnail variants with fallbacks', () => {
  assert.equal(deriveGuideImageUrl({ src: 'customs/a.webp', url: remote }), 'task-guides/customs/a.webp')
  assert.equal(guideImageFallbackUrl({ src: 'customs/a.webp', url: remote }), '')
  assert.equal(deriveGuideImageUrl({ url: remote }), remote.replace('/revision/latest', '/revision/latest/scale-to-width-down/480'))
  assert.equal(deriveGuideImageUrl({ url: remote }, { variant: 'full' }), remote.replace('/revision/latest', '/revision/latest/scale-to-width-down/1280'))
  const scaled = remote.replace('/revision/latest', '/revision/latest/scale-to-width-down/200')
  assert.equal(deriveGuideImageUrl({ url: scaled }), scaled.replace('/200', '/480'))
  assert.equal(guideImageFallbackUrl({ url: scaled }), remote)
  assert.equal(deriveGuideImageUrl({ url: remote }, { onlineEnabled: false }), '')
  assert.equal(guideImageFallbackUrl({ url: remote }, { onlineEnabled: false }), '')
})

test('normalization preserves valid local and remote images and rejects non-Wiki URLs', () => {
  const data = index(guide('mixed', { images: [
    { src: 'customs/local.webp', url: remote, caption: 'local', width: 100, height: 50 },
    { url: remote, caption: 'online' }, { url: 'https://example.com/a.jpg' },
  ] }))
  assert.deepEqual(data.entries[0].images, [
    { src: 'customs/local.webp', url: remote, caption: 'local', width: 100, height: 50 },
    { url: remote, caption: 'online' },
  ])
})

test('offline matching keeps local guide images and drops remote-only entries', () => {
  const mixed = guide('mixed', { images: [{ src: 'a.webp', url: remote }] })
  const online = guide('online', { images: [{ url: remote }] })
  const data = index(mixed, online)
  assert.equal(matchTaskGuide(data, { ...query, onlineEnabled: false }).entry.id, 'mixed')
  assert.deepEqual(matchGoalGuides(data, { taskId, goalId, points: [], onlineEnabled: false }).map((e) => e.id), ['mixed'])
})

test('task detail guides assign goal entries once and leave Tier 4 in task level', () => {
  const secondGoal = 'plant-docs'
  const data = index(
    guide('g1', { goalId, images: [{ url: remote }] }),
    guide('g2', { goalId: secondGoal, images: [{ url: remote }] }),
    guide('tier4', { images: [{ url: remote }] }),
    guide('orphan', { goalId: 'other', images: [{ url: remote }] }),
  )
  const task = { id: taskId, goals: [{ id: goalId }, { id: secondGoal, points: [] }, { id: 'empty', points: [] }] }
  const collected = collectTaskDetailGuides(data, task)
  assert.deepEqual(collected.byGoalId.get(goalId).map((e) => e.id), ['g1'])
  assert.deepEqual(collected.byGoalId.get(secondGoal).map((e) => e.id), ['g2'])
  assert.deepEqual(collected.taskLevel.map((e) => e.id), ['tier4', 'orphan'])
  assert.equal(collected.hasAny, true)
  assert.equal(collectTaskDetailGuides(data, task, { onlineEnabled: false }).hasAny, false)
})

const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
const bundledGuides = normalizeTaskGuidesIndex(
  JSON.parse(readFileSync(join(webRoot, 'task-guides/index.json'), 'utf8')),
)
const bundledTasks = new Map(
  JSON.parse(readFileSync(join(webRoot, 'tasks.json'), 'utf8')).map((t) => [t.id, t]),
)

test('事倍功半只标记海关的船和地堡，各自显示对应的照片', () => {
  const task = bundledTasks.get('675c1cf4a757ddd00404f0a3')
  assert.deepEqual(task.maps, ['customs'])
  const goal = task.goals[0]
  assert.deepEqual(goal.points.map(([map, ...point]) => {
    const hit = matchTaskGuide(bundledGuides, { taskId: task.id, goalId: goal.id, map, point, onlineEnabled: false })
    return hit?.entry.images.map(i => i.src)
  }), [['customs/smuggler-s-boat-9e7d7934c3.webp'], ['customs/zb-1012-a2e1c42d8e.webp']])
})

test('bundled task-guides index has no intra-entry duplicate images or shadowed unanchored goals', () => {
  const unanchoredKey = new Map()
  for (const entry of bundledGuides.entries) {
    const seen = new Set()
    for (const image of entry.images) {
      assert.ok(image.src, `${entry.id} is missing an offline image`)
      const key = image.src
      if (entry.goalId === '68341b407559f4e6d50bc0d1') {
        assert.doesNotMatch(image.url || '', /KillaHelmet/, 'Armor plates should not show a helmet')
      }
      assert.equal(seen.has(key), false, `${entry.id} has duplicate image ${key}`)
      seen.add(key)
    }
    if (!entry.anchor && entry.goalId) {
      const key = `${entry.taskId}|${entry.goalId}|${entry.map}`
      assert.equal(unanchoredKey.has(key), false, `duplicate unanchored goal entry ${key}: ${unanchoredKey.get(key)} vs ${entry.id}`)
      unanchoredKey.set(key, entry.id)
    }
  }
})

test('bundled guide regressions: Bread Crumbs, Provocation, Abandoned Cargo, Small Business 3, and 1-to-1 goal bindings', () => {
  // Following the Bread Crumbs: 1F Human Lab separated from 2F Manager's Office secured tape
  const bcTask = bundledTasks.get('639670029113f06a7c3b2377')
  const bcDetail = collectTaskDetailGuides(bundledGuides, bcTask, { onlineEnabled: false })
  const humanEntries = bcDetail.byGoalId.get('63a7cfe104d3dc28a52a20fc') || []
  const tapeEntries = bcDetail.byGoalId.get('639ae49a5e3c9b787264d675') || []
  assert.deepEqual(
    humanEntries.flatMap((e) => e.images.map((i) => i.src)),
    ['the-lab/the-lab-showcase-16-e1251ebe0b.webp'],
  )
  assert.equal(tapeEntries.length, 1)
  assert.equal(tapeEntries[0].images.length, 10)
  assert.equal(tapeEntries[0].images[0].src, 'the-lab/managersofficeentrance-911d9baa84.webp')

  // Provocation: Saferoom couch photo belongs to Saferoom Exfil moonshine goal, not Kiba Arms
  const provTask = bundledTasks.get('63966ff54c3ef01b6f3ffad8')
  const provDetail = collectTaskDetailGuides(bundledGuides, provTask, { onlineEnabled: false })
  const kibaSrcs = (provDetail.byGoalId.get('639a77b97cb1a8023d49f683') || []).flatMap((e) => e.images.map((i) => i.src))
  const safeSrcs = (provDetail.byGoalId.get('639a78046402c537c15d012f') || []).flatMap((e) => e.images.map((i) => i.src))
  assert.equal(kibaSrcs.includes('interchange/provocationcouch-d5e28dab88.webp'), false)
  assert.equal(safeSrcs.includes('interchange/provocationcouch-d5e28dab88.webp'), true)

  // Abandoned Cargo: c1 (Boiler east) -> showers cargo; c2 (Big Red) -> Big Red cargo; c7 (WH17 1F) -> WH17 entrance + 1F cargo
  const ac1 = matchTaskGuide(bundledGuides, {
    taskId: '675c03d1f7da9792a405549a', goalId: '6a574fe188bf38e4f6c954f6',
    map: 'customs', point: [147.94, -67.8, 1.9], onlineEnabled: false,
  })
  const ac2 = matchTaskGuide(bundledGuides, {
    taskId: '675c03d1f7da9792a405549a', goalId: '6a574ff13e5804d879146872',
    map: 'customs', point: [-184.33, -132.6, 1.6], onlineEnabled: false,
  })
  const ac7 = matchTaskGuide(bundledGuides, {
    taskId: '675c03d1f7da9792a405549a', goalId: '6a57500b923ac62ea96d47aa',
    map: 'customs', point: [65.1, -47.69, 1.9], onlineEnabled: false,
  })
  assert.deepEqual(ac1?.entry.images.map((i) => i.src), ['customs/abandoned-cargo-2-95ff2aea28.webp'])
  assert.deepEqual(ac2?.entry.images.map((i) => i.src), ['customs/abandoned-cargo-1-c27c673f39.webp'])
  assert.deepEqual(ac7?.entry.images.map((i) => i.src), [
    'customs/warehouse17-05c62e0d4a.webp',
    'customs/abandoned-cargo-7-9405704d29.webp',
  ])

  // Small Business - Part 3: titles align with actual Checkpoint/Sawmill vs Abandoned Village photos & pins
  const sbCheckpoint = matchTaskGuide(bundledGuides, {
    taskId: '66631493312343839d032d22', goalId: '666733e7430c8972d6a5f438',
    map: 'woods', point: [195.98, -7.24, 1], onlineEnabled: false,
  })
  const sbVillage = matchTaskGuide(bundledGuides, {
    taskId: '66631493312343839d032d22', goalId: '666733e565831d5bafa18bbb',
    map: 'woods', point: [-88.7, -717.61, 12.6], onlineEnabled: false,
  })
  assert.match(sbCheckpoint?.entry.title || '', /检查站/)
  assert.match(sbVillage?.entry.title || '', /废弃村庄/)

  // 1-to-1 mixed-task goal bindings appear inline under goals instead of taskLevel
  for (const [tid, gid] of [
    ['5fd9fad9c1ce6b1a3b486d00', '5fd9fad9c1ce6b1a3b486d03'],
    ['5a27ba1c86f77461ea5a3c56', '5a2806f886f774513d3e69f5'],
    ['67a09673972c11a3f507731d', '6a57565d0c4e021f681b32f0'],
    ['59674eb386f774539f14813a', '59674fe586f7744f4e358aa2'],
    ['66ab970848ddbe9d4a0c49a8', '66ab970848ddbe9d4a0c49ab'],
    ['669fa3a3ad7f1eac2607ed48', '66a0f391676953651bd8b796'],
    ['63966fccac6f8f3c677b9d89', '6399b45d98e4ed53fa4632db'],
  ]) {
    const detail = collectTaskDetailGuides(bundledGuides, bundledTasks.get(tid), { onlineEnabled: false })
    assert.ok((detail.byGoalId.get(gid) || []).length >= 1, `expected inline guide for ${tid}/${gid}`)
  }
})
