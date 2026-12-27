import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeRaid, raidTrack, shotPlacement } from '../web/raid.js'
import { createMapSession } from '../web/map-session.js'
import { recentShots } from '../src/raid-shots.mjs'
import { overlayStatus } from '../src/overlay-data.mjs'
import { geometry, localStamp } from '../web/core.js'
import { getMapFloors } from '../web/map-canvas.js'
import maps from '../web/maps.json' with { type: 'json' }

test('两窗只接收新鲜 PvE 战局、已知地图和本局内的截图，轨迹按时间去重并保留最近十点', () => {
  const now = Date.now()
  const stamp = localStamp(new Date(now - 30000))
  const data = { mode: 'pve', raid: { key: 'Sandbox_high', stamp } }
  const raid = activeRaid(data, now)
  assert.equal(raid.map, 'ground-zero')
  assert.equal(activeRaid({ ...data, mode: 'regular' }, now), null)
  assert.equal(activeRaid({ ...data, raid: { key: 'Unknown', stamp } }, now), null)
  assert.equal(activeRaid(data, now + 3600000), null)
  assert.equal(activeRaid(data, now - 120000), null)
  const point = (x, time) => ({ x, y: 28, z: 100, time })
  const shots = Array.from({ length: 12 }, (_, i) => point(70 + i, now - 12000 + 1000 * i))
  const mix = { ...data, shots: [point(0, now - 30001), ...shots.toReversed(), point(81.1, now),
    point(83, now + 61000), point(8500, now + 1)] }
  const valid = ([x]) => x < 1000
  const result = raidTrack(mix, raid, valid)
  assert.equal(result.endpoint.x, 81.1)
  assert.deepEqual(result.trail.map((p) => p.at[0]), shots.slice(2).map((p) => p.x))
  assert.equal(raidTrack(mix, raid, valid, now - 1500).trail.length, 1)
  assert.equal(raidTrack({ shot: shots[0] }, raid, valid).endpoint.x, 70)
  assert.equal(raidTrack({ shot: point(0, now - 30001) }, raid, valid).endpoint, undefined)
  assert.equal(raidTrack({ shot: point(0, raid.start) }, raid, valid).endpoint, undefined)
  assert.equal(raidTrack({ shot: point(0, raid.start + 1) }, raid, valid).endpoint.x, 0)
  const map = maps[raid.map]
  const options = { map, floors: getMapFloors(map), region: geometry(raid.map, map), autoFloor: true }
  const placed = shotPlacement({ ...result.endpoint, q: [0, 0, 0, 1] }, options)
  assert.equal(placed.floor, 1)
  assert.equal(placed.xyz, 'X 81.1   Y 28   Z 100')
  assert.ok(Number.isFinite(placed.heading.bearing))
  assert.equal(shotPlacement(result.endpoint, { ...options, autoFloor: false }).floor, -1)
})

test('清除位置后的原地连拍仍保留为新轨迹起点，小窗轨迹与主窗清除时间无关', () => {
  const now = Date.now()
  const session = createMapSession({ getMap: () => 'ground-zero', setMap() {}, inMap: () => true })
  const data = { mode: 'pve', raid: { key: 'Sandbox', stamp: localStamp(new Date(now - 20000)) } }
  const replay = (xs) => {
    const shots = xs.map((x, i) => ({ x, y: 28, z: 100, time: now - 9000 + i * 1000 }))
    const result = { ...data, ...recentShots(shots, 'ground-zero') }
    const { shot } = session.observe(result, true)
    if (shot) session.place({ at: [shot.x, shot.z], automatic: true })
    return result
  }
  const xs = () => session.trail.map((p) => p.at[0])
  session.clear(replay([70]).shot.time)
  replay([70, 70.1])
  assert.deepEqual(xs(), [70.1])
  const result = replay([70, 70.1, 72])
  assert.deepEqual(xs(), [70.1, 72])
  const overlay = overlayStatus({ seq: 1, data: result }).data
  const track = raidTrack(overlay, activeRaid(overlay), () => true)
  assert.deepEqual(track.trail.map((point) => point.at[0]), [70, 72])
  assert.deepEqual(Object.keys(overlay.shots[0]).sort(), ['time', 'x', 'y', 'z'])
  replay([70, 70.1, 72, 73])
  assert.deepEqual(xs(), [70.1, 72, 73])
  session.clear(result.shot.time)
  replay([70, 70.1, 72, 73, 73.2, 74])
  assert.deepEqual(xs(), [73.2, 74])
})

test('主窗重选战局地图后恢复定位，手动清除、粘贴和失效战局分别保留用户意图', () => {
  const now = Date.now()
  let map = 'customs'
  const session = createMapSession({
    getMap: () => map,
    setMap: (next) => {
      map = next
      session.resetMap()
    },
    inMap: ([x]) => x < 1000,
  })
  const data = { mode: 'pve', raid: { key: 'Sandbox', stamp: localStamp(new Date(now - 20000)) } }
  const shot = { x: 12, y: 13, z: 14, time: now - 100, q: [0, 0, 0, 1] }
  const observe = (point, logPath = 'A') => {
    const result = session.observe({ ...data, shot: point, logPath }, true)
    if (result.shot) session.place({ at: [point.x, point.z], automatic: true })
    return result.shot
  }
  assert.deepEqual(observe(shot), shot)
  assert.equal(map, 'ground-zero')
  assert.ok(!observe(shot))
  session.resetMap()
  assert.deepEqual(observe(shot), shot)
  assert.ok(observe({ ...shot, q: [0, 0.7, 0, 0.7] }))
  session.clear(shot.time)
  assert.ok(!observe(shot))
  assert.equal(session.position, null)
  assert.deepEqual(session.trail, [])
  assert.ok(observe(shot, 'B'))
  const manual = { at: [23, 24], xyz: 'X 23', automatic: false }
  session.place(manual)
  assert.deepEqual(session.trail.map((p) => p.at), [manual.at])
  assert.ok(!observe(shot, 'B'))
  session.observe({ mode: 'regular' }, true)
  assert.deepEqual(session.position, manual)
  assert.ok(observe({ ...shot, time: now }))
  session.observe({ mode: 'regular' }, true)
  assert.equal(session.position, null)
  assert.deepEqual(session.trail, [])
})
