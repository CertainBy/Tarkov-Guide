import { test } from 'node:test'
import assert from 'node:assert/strict'
import reference from '../web/reference.json' with { type: 'json' }

const { items, ammo, armor } = reference
const m995 = '59e690b686f7746c9f75e848'
const vest = '545cdb794bdc2d3a198b456a'
const plate = '64afc71497cf3a403c01ff38'

test('弹药保留分弹丸数据，跳过无弹道属性的弹药包和手雷', () => {
  const rounds = Object.values(ammo)
  assert.ok(rounds.length >= 190)
  assert.equal(ammo[m995].caliber, '5.56×45 NATO')
  assert.equal(ammo['5737292724597765e5728562'], undefined)
  assert.equal(ammo['5448be9a4bdc2dfd2f8b456a'], undefined)
  const buck = Object.entries(ammo).find(([id]) => items[id].en === '12/70 7mm buckshot')[1]
  assert.equal(buck.count, 8)
  assert.equal(buck.damage, 39)
  assert.ok(rounds.every((r) => r.caliber && Number.isInteger(r.count) && r.count > 0 && r.pen >= 0))
})

test('6B43 的总属性、固定内衬和兼容插板彼此独立，空载板具不显示虚构的固定等级', () => {
  assert.equal(armor[vest].rating, 6)
  assert.ok(armor[vest].parts.some((p) => p.rating === 3 && p.zones.includes('胸部')))
  assert.ok(armor[vest].slots.find((s) => s.name === '前插板').plates.includes(plate))
  assert.equal(armor[plate].kind, '插板')
  assert.deepEqual(armor[plate].zones, ['前插板', '后插板'])
  assert.equal(armor[plate].material, '陶瓷')
  assert.equal(armor['5645bc214bdc2d363b8b4571'].kind, '头盔与头部防护')
  assert.equal(armor['5648a69d4bdc2ded0b8b457b'], undefined)
  const carrier = armor['628cd624459354321c4b7fa2']
  assert.equal(carrier.kind, '装甲胸挂')
  assert.ok(carrier.slots.length && !carrier.parts.length)
  for (const [id, piece] of Object.entries(armor)) {
    assert.ok(items[id] && piece.rating > 0 && piece.durability > 0 && piece.material)
    for (const slot of piece.slots) assert.ok(slot.plates.every((key) => armor[key]?.kind === '插板'))
    for (const part of piece.parts)
      assert.ok(part.rating && part.durability && part.zones.length && part.material)
  }
})

test('离线缩略图覆盖常用备料和装备，任务物品沿用原有图包', async () => {
  const load = async (name) => (await import('../web/' + name + '.json', { with: { type: 'json' } })).default
  const thumbnails = { ...(await load('previews')), ...(await load('reference-previews')) }
  for (const id of [
    plate,
    m995,
    '57347c5b245977448d35f6e1',
    '6a60f36fb3d057447a095aee',
    '6a898d53c891636d94044435',
  ]) {
    assert.equal(Buffer.from(thumbnails[id], 'base64').toString('ascii', 8, 12), 'WEBP')
  }
})
