import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_ANCHOR_RADIUS,
  DEFAULT_HEIGHT_TOLERANCE,
  guideImageUrl,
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
