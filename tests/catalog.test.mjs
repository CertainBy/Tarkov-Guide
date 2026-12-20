import { test } from 'node:test'
import assert from 'node:assert/strict'
import reference from '../web/reference.json' with { type: 'json' }
import { searchIndex } from '../web/catalog.js'

const { items, ammo, armor } = reference
const gpu = '57347ca924597744596b4e71'
const m995 = '59e690b686f7746c9f75e848'

test('允许中英文全名、缩写、口径符号和多关键词，优先完全匹配', () => {
  const find = searchIndex(items, ammo, armor)
  for (const term of ['gpu', 'ＧＰＵ', '显卡', '显示卡', 'Graphics card', 'gRaPhIcS   CARD', gpu])
    assert.equal(find(term)[0], gpu)
  for (const term of ['M995 5.56×45', '5.56x45 M995', '556 NATO M995'])
    assert.deepEqual(find(term, Object.keys(ammo)), [m995])
  assert.deepEqual(find('M995', Object.keys(armor)), [])
  assert.equal(find('   ').length, Object.keys(items).length)
})

import { equipmentList } from '../web/catalog.js'

test('按口径、单丸伤害、穿透和弹丸数筛选，缺属性不作零参与筛选或排名', () => {
  const sample = {
    a: { caliber: '12/70', damage: 39, pen: 3, count: 8 },
    b: { caliber: '12/70', damage: 20, pen: 15, count: 8 },
    c: { caliber: '12/70', damage: 40, pen: 0, count: 1 },
    d: { caliber: '12/70', damage: 42, pen: null, count: 8 },
    e: { caliber: '12/70', damage: null, pen: 17, count: 8 },
    f: { caliber: '20/70', damage: 47, pen: 19, count: 8 },
  }
  const result = equipmentList(sample, { caliber: '12/70', damage: '20', pen: '0', count: '8', sort: 'pen' })
  assert.deepEqual(result, ['b', 'a'])
  assert.deepEqual(equipmentList(sample, { damage: '40', pen: '0', caliber: '12/70' }), ['c'])
  assert.deepEqual(equipmentList(sample, { sort: 'damage' }).at(-1), 'e')
  const plates = equipmentList(armor, { kind: '插板', rating: '6', zone: '前插板', material: '陶瓷' })
  assert.ok(plates.includes('64afc71497cf3a403c01ff38'))
  assert.ok(
    plates.every(
      (id) => armor[id].kind === '插板' && armor[id].rating === 6 && armor[id].zones.includes('前插板'),
    ),
  )
})

import { itemUses } from '../web/catalog.js'
import tasks from '../web/tasks.json' with { type: 'json' }
import { HideoutPlan } from '../web/hideout.js'

test('估价关联任务与升级用途，任选组显示组缺口，已上交不减少藏身处材料', () => {
  const ledx = '5c0530ee86f774697952d952'
  const clinic = '5c0be5fc86f774467a116593',
    first = '657315ddab5a49b71f098853'
  const state = { manual: {}, log: { [clinic]: { status: 'active' }, [first]: { status: 'active' } } }
  const plan = new HideoutPlan(reference.stations)
  const find = () => itemUses(tasks, state, plan).get(ledx)
  const station = find().upgrades[0]
  plan.setTarget(station.station, station.level)
  const active = find().quests.filter((u) => u.active)
  assert.equal(active.length, 2)
  assert.equal(active.find((u) => u.task.id === first).goal.supply.ids.length, 52)
  const goal = active.find((u) => u.task.id === clinic).goal
  state.manual[clinic] = { ticks: { [goal.id]: goal.n } }
  const result = find()
  assert.equal(result.quests.find((u) => u.task.id === clinic).missing, 0)
  assert.ok(result.upgrades[0].planned && result.upgrades[0].missing > 0)
})

test('短缩写有完整命中时排除单词内部的误匹配，例如 GPU 与 Magpul', () => {
  const result = searchIndex(items, ammo, armor)('GPU')
  assert.ok(result.includes(gpu))
  assert.ok(result.every((key) => !/Magpul/i.test(items[key].name)))
})
