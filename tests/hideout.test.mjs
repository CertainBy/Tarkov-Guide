import { test } from 'node:test'
import assert from 'node:assert/strict'
import reference from '../web/reference.json' with { type: 'json' }

const { stations, items, traders } = reference
const bench = '5d484fda654e7600681d9315'
const bolts = '57347c5b245977448d35f6e1'

test('工作台升级逐级保留数量、战局要求、前置和时间，各设施的引用均可解析', () => {
  const { levels } = stations[bench]
  assert.equal(levels[0].materials.find((m) => m.id === bolts).count, 2)
  assert.equal(levels[1].time, 3600)
  assert.ok(levels[1].requires.some((r) => stations[r.id].name === '照明' && r.level === 1))
  assert.ok(levels[2].materials.some((m) => m.fir && m.count === 2))
  for (const station of Object.values(stations)) {
    assert.ok(station.name && station.en && station.levels.length)
    for (const [i, stage] of station.levels.entries()) {
      assert.equal(stage.level, i + 1)
      assert.ok(stage.time >= 0)
      for (const m of stage.materials) assert.ok(items[m.id] && m.count > 0 && typeof m.fir === 'boolean')
      for (const s of stage.requires) assert.ok(stations[s.id]?.levels[s.level - 1])
      for (const s of stage.skills) assert.ok(s.name && s.level > 0)
      for (const t of stage.traders) assert.ok(traders[t.id] && t.level > 0)
    }
  }
})

import { HideoutPlan } from '../web/hideout.js'

test('旧存档没有升级计划，当前等级到目标之间的各级用量相加，任务留存不参与备料', () => {
  const old = { manual: { existing: { held: { bolts: 2 } } }, log: {} }
  const plan = new HideoutPlan(stations, old.hideout)
  assert.equal(plan.rows().length, 0)
  plan.setTarget(bench, 2)
  const row = plan.rows().find((r) => r.id === bolts)
  assert.deepEqual([row.total, row.missing, row.held], [12, 12, 0])
  assert.deepEqual(
    row.sources.map((r) => r.level),
    [1, 2],
  )
  plan.setCurrent(bench, 1)
  assert.equal(plan.rows().find((r) => r.id === bolts).total, 10)
  plan.setCurrent(bench, 2)
  assert.equal(plan.rows().length, 0)
  assert.equal(plan.target(bench), 0)
  assert.equal(old.manual.existing.held.bolts, 2)
})

test('同种材料分配到各级，完成或取消时仅清掉对应份数，战局中找到单独计数', () => {
  const other = '5d494a205b56502f18c98a06'
  const catalog = {
    [bench]: stations[bench],
    [other]: { levels: [{ level: 1, materials: [{ id: bolts, fir: true, count: 3 }] }] },
  }
  const plan = new HideoutPlan(catalog)
  plan.setTarget(bench, 2)
  plan.setTarget(other, 1)
  const rows = () => plan.rows().filter((r) => r.id === bolts)
  plan.setHeld(rows()[0], 5)
  assert.deepEqual(
    rows().map((r) => [r.missing, r.held]),
    [
      [7, 5],
      [3, 0],
    ],
  )
  assert.deepEqual(
    rows()[0].sources.map((s) => s.held),
    [2, 3],
  )
  plan.setHeld(rows()[1].sources[0], 20)
  plan.setHeld(rows()[0], 4)
  plan.setCurrent(bench, 1)
  assert.deepEqual(
    rows().map((r) => r.held),
    [2, 3],
  )
  plan.setCurrent(bench, 0)
  assert.deepEqual(
    rows()[0].sources.map((s) => s.held),
    [0, 2],
  )
  plan.setTarget(bench, 1)
  plan.setTarget(bench, 2)
  assert.deepEqual(
    rows().map((r) => r.held),
    [0, 3],
  )
  const loaded = new HideoutPlan(catalog, JSON.parse(JSON.stringify(plan.progress)))
  assert.deepEqual(loaded.rows(), plan.rows())
})

test('前置按当前等级判断，补齐全部前置不会修改实际等级，也不会重复规划', () => {
  const lighting = '5d494a205b56502f18c98a06'
  const plan = new HideoutPlan(stations)
  plan.setTarget(bench, 2)
  assert.deepEqual(
    plan.unmet(bench, 2).map((r) => r.id),
    [lighting, bench],
  )
  const extra = plan.prerequisites(bench)
  assert.equal(extra[lighting], 1)
  assert.equal(extra[bench], undefined)
  for (const [id, n] of Object.entries(extra)) plan.setTarget(id, n)
  assert.deepEqual(plan.prerequisites(bench), {})
  assert.equal(plan.unmet(bench, 2).length, 2)
  plan.setCurrent(bench, 1)
  plan.setCurrent(lighting, 1)
  assert.equal(plan.unmet(bench, 2).length, 0)
  for (const [id, station] of Object.entries(stations)) {
    plan.setTarget(id, station.levels.length)
    for (const [key, n] of Object.entries(plan.prerequisites(id))) plan.setTarget(key, n)
    assert.deepEqual(plan.prerequisites(id), {})
  }
})

test('拒绝非法备份中的等级和材料分配，合法存档可反复读入', () => {
  const plan = new HideoutPlan(stations)
  plan.setTarget(bench, 1)
  plan.setHeld(
    plan.rows().find((r) => r.id === bolts),
    1,
  )
  const copy = structuredClone(plan.progress)
  assert.deepEqual(new HideoutPlan(stations, copy).progress, copy)
  const key = Object.keys(copy.held)[0]
  for (const invalid of [
    null,
    [],
    { targets: 'bad' },
    { levels: { invalid: 1 } },
    { levels: { [bench]: 4 } },
    { targets: { [bench]: -1 } },
    { ...copy, held: { [key]: 3 } },
    { ...copy, held: { [key]: 0.5 } },
    { held: copy.held },
  ])
    assert.throws(() => new HideoutPlan(stations, invalid))
  plan.setTarget(bench, 10)
  assert.equal(plan.target(bench), 1)
  plan.setCurrent(bench, -2)
  assert.equal(plan.current(bench), 0)
})

import { restoreLocalPlan } from '../web/hideout.js'

test('需求更新只调整显示，可辨认的旧备料留在计划中，原存档保持原样', () => {
  const plan = new HideoutPlan(stations)
  plan.setTarget(bench, 2)
  plan.setHeld(
    plan.rows().find((r) => r.id === bolts),
    6,
  )
  const original = structuredClone(plan.progress)
  const updated = structuredClone(stations)
  updated[bench].levels[0].materials.find((m) => m.id === bolts).count = 1
  const preview = restoreLocalPlan(updated, original)
  assert.equal(preview.adjustments.length, 1)
  assert.equal(preview.plan.rows().find((r) => r.id === bolts).held, 5)
  assert.deepEqual(original, plan.progress)
  delete updated[bench]
  const removed = restoreLocalPlan(updated, original)
  assert.ok(removed.adjustments.length)
  assert.equal(removed.plan.rows().length, 0)
  assert.deepEqual(original, plan.progress)
  assert.equal(restoreLocalPlan(stations, {}).adjustments.length, 0)
})
