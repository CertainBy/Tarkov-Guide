import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, mkdtempSync, mkdirSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  geometry,
  mergeLog,
  statusOf,
  localStamp,
  parseShot,
  parseShotDetail,
  headingFromQuaternion,
  bearingLabel,
  matchFloor,
  mapKey,
} from '../web/core.js'
import { parseSession, monitor, screenshot } from '../server.mjs'
import { locations } from '../web/landmarks.js'
import maps from '../web/maps.json' with { type: 'json' }
import tasks from '../web/tasks.json' with { type: 'json' }

const id = tasks[0].id
const time = (sec) => '2026-01-01 08:00:0' + sec + '.001'
const note = (sec, type) =>
  time(sec) +
  '|push-notifications|Got notification | ChatMessageReceived\r\n' +
  JSON.stringify({ message: { type, templateId: id + ' description' } }, null, 2) +
  '\r\n'
test('PvE only, including profile switches, split events and failed tasks', () => {
  const app = ['Pve', 'Regular', 'Pve']
    .map((m, i) => time(2 * i + 1) + '|application|Session mode: ' + m + '\n')
    .join('')
  const mixed =
    note(0, 10) +
    note(2, 10) +
    note(4, 12) +
    note(6, 11) +
    note(7, 12) +
    note(8, 5) +
    note(9, 10).slice(0, -10)
  assert.deepEqual(
    parseSession(app, mixed).events.map((e) => e.status),
    ['active', 'failed', 'done'],
  )
  assert.equal(parseSession('', mixed).events.length, 0)
})
test('manual correction wins over old events and is superseded by newer ones', () => {
  const state = { log: {}, manual: {}, since: time(1) }
  const sync = (t, status) => mergeLog(state, { [id]: { stamp: time(t), status } })
  assert.equal(sync(0, 'done'), false)
  assert.equal(sync(2, 'active'), true)
  state.manual[id] = { status: 'failed', at: time(4), note: '测试' }
  assert.equal(sync(2, 'active'), false)
  sync(3, 'active')
  assert.equal(statusOf(state, id), 'failed')
  sync(5, 'done')
  assert.equal(statusOf(state, id), 'done')
  assert.equal(state.manual[id].note, '测试')
})
const name = '2026-09-04[18-33]_7.86, 38.06, -27.57_-0.03307, -0.13322, 0.00384, -0.99053_21.87 (0).png'
test('screenshot filename only. World axes are X, Z', () => {
  assert.deepEqual(screenshot(name), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
    q: [-0.03307, -0.13322, 0.00384, -0.99053],
  })
  assert.deepEqual(parseShot(name), [7.86, 38.06, -27.57])
  assert.deepEqual(parseShotDetail(name), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
    q: [-0.03307, -0.13322, 0.00384, -0.99053],
  })
  assert.deepEqual(parseShot('-10,01, 20,00, -95,05'), [-10.01, 20, -95.05])
  assert.deepEqual(parseShotDetail('-10,01, 20,00, -95,05'), { x: -10.01, y: 20, z: -95.05 })
  assert.equal(screenshot('steam_127.png'), null)
  assert.equal(mapKey('Sandbox_high'), 'ground-zero')
  const geo = geometry('ground-zero', maps['ground-zero'])
  assert.deepEqual(geo.point([249, -124]), [0, geo.h])
  assert.deepEqual(geo.point([-99, 364]), [geo.w, 0])
})
test('quaternion heading maps accurately across rotated maps, pitch angles, and compass bearing', () => {
  const close = (a, b) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) < 0.5, `${a} vs ${b}`)
  // Helper: Unity Euler Y (yaw deg) then X (pitch deg): q = qY * qX
  const qYawPitch = (yawDeg, pitchDeg = 0) => {
    const hy = (yawDeg * Math.PI) / 360,
      hp = (pitchDeg * Math.PI) / 360
    const sy = Math.sin(hy),
      cy = Math.cos(hy),
      sp = Math.sin(hp),
      cp = Math.cos(hp)
    return [sp * cy, sy * cp, -sp * sy, cy * cp]
  }
  const customs = geometry('customs', maps.customs)
  // Customs: North is -Z (yaw=180 -> screen UP 0deg, bearing 0deg), East is -X (yaw=270 -> screen RIGHT 90deg, bearing 90deg)
  let h = headingFromQuaternion(customs, qYawPitch(180))
  close(h.screenDeg, 0)
  close(h.bearing, 0)
  h = headingFromQuaternion(customs, qYawPitch(270))
  close(h.screenDeg, 90)
  close(h.bearing, 90)
  h = headingFromQuaternion(customs, qYawPitch(0))
  close(h.screenDeg, 180)
  close(h.bearing, 180)
  h = headingFromQuaternion(customs, qYawPitch(90))
  close(h.screenDeg, 270)
  close(h.bearing, 270)
  // Looking 60deg up preserves exact yaw
  h = headingFromQuaternion(customs, qYawPitch(225, 60))
  close(h.screenDeg, 45)
  close(h.bearing, 45)
  // Looking straight down (90deg pitch) still resolves yaw via right-vector fallback
  h = headingFromQuaternion(customs, qYawPitch(270, 90))
  close(h.screenDeg, 90)
  // Ground Zero (rotated -90deg so North is screen LEFT 270deg, East is screen UP 0deg)
  const gz = geometry('ground-zero', maps['ground-zero'])
  h = headingFromQuaternion(gz, qYawPitch(180))
  close(h.screenDeg, 270)
  close(h.bearing, 0)
  h = headingFromQuaternion(gz, qYawPitch(270))
  close(h.screenDeg, 0)
  close(h.bearing, 90)
  // Factory (rotation=90: +X is North = screen UP 0deg, -Z is East = screen RIGHT 90deg)
  const fac = geometry('factory', maps.factory)
  h = headingFromQuaternion(fac, qYawPitch(90))
  close(h.screenDeg, 0)
  close(h.bearing, 0)
  h = headingFromQuaternion(fac, qYawPitch(180))
  close(h.screenDeg, 90)
  close(h.bearing, 90)
  // The Lab (rotation=270: +Z is screen RIGHT 90deg)
  const lab = geometry('the-lab', maps['the-lab'])
  h = headingFromQuaternion(lab, qYawPitch(0))
  close(h.screenDeg, 90)
  // Reserve compass offset (m.north = 195.209 -> geo.north = +15.209; yaw=180 faces screen UP 0deg -> bearing 344.791deg)
  const res = geometry('reserve', maps.reserve)
  assert.ok(Math.abs(res.north - 15.209) < 0.001)
  h = headingFromQuaternion(res, qYawPitch(180))
  close(h.screenDeg, 0)
  close(h.bearing, 344.791)
  // The Labyrinth (rotation=270, north=180 -> geo.north = -90; yaw=180 faces screen LEFT 270deg -> bearing 0deg)
  const labry = geometry('the-labyrinth', maps['the-labyrinth'])
  assert.equal(labry.north, -90)
  h = headingFromQuaternion(labry, qYawPitch(180))
  close(h.screenDeg, 270)
  close(h.bearing, 0)
  // Invariant across ALL 13 maps: Unity yaw = m.north always yields True North (0deg) and +90 yields East (90deg)
  for (const [k, m] of Object.entries(maps)) {
    const geo = geometry(k, m)
    close(headingFromQuaternion(geo, qYawPitch(m.north)).bearing, 0)
    close(headingFromQuaternion(geo, qYawPitch(m.north + 90)).bearing, 90)
  }
  // Invalid / zero quaternion & malformed trailing dot
  assert.equal(headingFromQuaternion(customs, [0, 0, 0, 0]), null)
  assert.equal(headingFromQuaternion(customs, null), null)
  assert.deepEqual(parseShotDetail('2026-12-19[21-07-54]_7.86, 38.06, -27.57_0, 0, 0, 1.invalid'), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
  })
  // Compass bearing text
  assert.equal(bearingLabel(0).text, '北 0°')
  assert.equal(bearingLabel(42.4).text, '东北 42°')
  assert.equal(bearingLabel(359.7).text, '北 0°')
  assert.equal(bearingLabel(225).text, '西南 225°')
})
test('matchFloor uses left-closed right-open [lo, hi) bounds and snaps tiny Icebreaker gaps', () => {
  const fl = (k) => [maps[k].ground, ...maps[k].layers].filter(Boolean)
  assert.equal(matchFloor(maps.interchange, fl('interchange'), 0, 28, 0), 1)
  assert.equal(matchFloor(maps.interchange, fl('interchange'), 0, 34, 0), 2)
  assert.equal(matchFloor(maps.interchange, fl('interchange'), 300, 28, 0), 0)
  assert.equal(matchFloor(maps.factory, fl('factory'), 21, 3, 39), 1)
  assert.equal(matchFloor(maps.factory, fl('factory'), 21, 6, 39), 2)
  assert.equal(matchFloor(maps['ground-zero'], fl('ground-zero'), 80, 28, 100), 1)
  assert.equal(matchFloor(maps['ground-zero'], fl('ground-zero'), 80, 32.3, 100), 2)
  assert.equal(matchFloor(maps['ground-zero'], fl('ground-zero'), 80, 15, 100), 3)
  assert.ok(matchFloor(maps.icebreaker, fl('icebreaker'), 0, 22.15, 0) >= 0)
  assert.equal(matchFloor(maps.woods, fl('woods'), 0, 10, 0), -1)
})
test('rescan, partial file recovery and previous raid screenshot expiry', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'eft-guide-fixture-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'log_test')
  mkdirSync(log)
  const app = join(log, 'file application_000.log')
  const notes = join(log, 'file push-notifications_000.log')
  const shot = join(dir, name)
  const first = time(1) + '|application|Session mode: Pve\n' + time(2) + '|application|Location: Sandbox\n'
  writeFileSync(app, first)
  writeFileSync(notes, note(3, 10) + note(4, 12).slice(0, -7))
  writeFileSync(shot, '')
  const scan = monitor({ logs: dir, shots: [dir] })
  assert.equal(scan().tasks[id].status, 'active')
  assert.equal(scan().shot.z, -27.57)
  writeFileSync(notes, note(3, 10) + note(4, 12))
  assert.equal(scan().tasks[id].status, 'done')
  utimesSync(shot, new Date(0), new Date(0))
  assert.equal(scan().shot, null)
  writeFileSync(app, first + localStamp() + '|application|Session mode: Regular\n')
  assert.equal(scan().mode, 'regular')
})
test('each map has valid landmarks and bundled floors', () => {
  assert.equal(Object.keys(locations).length, 13)
  for (const [key, labels] of Object.entries(locations)) {
    const m = maps[key],
      geo = geometry(key, m)
    for (const name of m.ground ? [key + '.svg'] : m.layers.map((f) => f + '.webp'))
      assert.ok(existsSync('web/maps/' + name), name)
    assert.ok(labels.length)
    for (const p of labels) {
      const [x, y] = geo.point(p)
      assert.ok(x >= 0 && x <= geo.w && y >= 0 && y <= geo.h, key + ' ' + p[2])
    }
  }
})
test('every objective is countable and has valid references', () => {
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length)
  for (const t of tasks)
    for (const g of t.goals) {
      assert.ok(g.n > 0 && Number.isFinite(g.n))
      assert.ok(g.name)
      for (const [k, x, z] of g.points) assert.ok(maps[k] && Number.isFinite(x) && Number.isFinite(z))
    }
})

import { stockRows, setQuantity, setProgress } from '../web/supplies.js'
import items from '../web/items.json' with { type: 'json' }

function fixture(...names) {
  const selected = tasks.filter((t) => names.includes(t.name))
  assert.equal(selected.length, names.length)
  const state = { log: Object.fromEntries(selected.map((t) => [t.id, { status: 'active' }])), manual: {} }
  return { state, get: () => stockRows(tasks, state) }
}
test('every item has a local name, including alternative items', () => {
  const ids = new Set()
  for (const t of tasks)
    for (const g of t.goals)
      if (g.supply) {
        assert.ok(!ids.has(g.id))
        ids.add(g.id)
        for (const id of g.supply.ids) assert.ok(items[id].name && items[id].en)
      }
})
test('find and give do not double demand and alternative items share a total', () => {
  const { get } = fixture('短缺', '新手上路')
  const rows = get()
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => r.total === 3))
  assert.equal(rows.find((r) => r.ids.length > 1).ids.length, 52)
})
test('hand-in and placement are separate, task progress and stock stay aligned', () => {
  const { get, state } = fixture('卫生标准')
  const [give, plant] = get()
  assert.deepEqual(
    [give.group, give.total, give.flags, plant.group, plant.total, plant.flags],
    ['give', 2, ['战局中找到'], 'plant', 1, []],
  )
  setQuantity(state, give, 'held', 1)
  assert.equal(get()[0].missing, 1)
  assert.equal(get()[1].missing, 1)
  const { task, goal } = give.sources[0]
  setProgress(state.manual[task.id], goal, 1)
  assert.deepEqual([get()[0].done, get()[0].held, get()[0].missing], [1, 0, 1])
  setQuantity(state, get()[0], 'held', 99)
  assert.equal(get()[0].held, 1)
  assert.equal(get()[0].missing, 0)
  state.manual[task.id].status = 'done'
  assert.equal(get().length, 0)
})
test('grouped items can be assigned to one objective without spending them twice', () => {
  const { get, state } = fixture('收视灵药')
  const [r] = get()
  assert.equal(r.total, 4)
  setQuantity(state, r.sources[3], 'held', 1)
  setQuantity(state, get()[0], 'done', 2)
  assert.equal(get()[0].sources[3].done, 1)
  assert.equal(get()[0].held, 0)
  assert.equal(get()[0].missing, 2)
  setQuantity(state, get()[0], 'held', 1)
  assert.equal(get()[0].missing, 1)
  setQuantity(state, get()[0], 'done', 8)
  assert.deepEqual([get()[0].held, get()[0].missing, get()[0].done], [0, 0, 4])
})
test('active tasks only, reservations do not cross conditions or tasks', () => {
  const make = (id, flags) => ({
    id,
    goals: [{ id: 'goal' + id, n: 2, supply: { ids: ['demo'], group: 'give', flags } }],
  })
  const sample = [make('A', []), make('B', []), make('C', ['战局中找到']), make('D', [])]
  const state = {
    manual: {},
    pins: ['D'],
    log: { A: { status: 'active' }, B: { status: 'active' }, C: { status: 'active' } },
  }
  const rows = () => stockRows(sample, state)
  assert.deepEqual(
    rows().map((r) => r.total),
    [4, 2],
  )
  setQuantity(state, rows()[0], 'held', 3)
  state.log.A.status = 'done'
  assert.deepEqual(
    rows().map((r) => r.missing),
    [1, 2],
  )
  state.log.B.status = 'failed'
  assert.equal(rows().length, 1)
})
