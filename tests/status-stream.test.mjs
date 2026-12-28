import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStatusStream } from '../src/status-stream.mjs'
import { sanitizeOverlayContext } from '../src/overlay-data.mjs'
import tasks from '../web/tasks.json' with { type: 'json' }

test('小窗接收所有地图的有效目标点，前排固定任务不因其他地图点位太多而丢失', () => {
  const quests = tasks.flatMap((task) => task.goals.flatMap((goal) =>
    goal.points.map(([map, x, z]) => ({ map, at: [x, z], taskId: task.id, note: 'private' }))))
  assert.ok(quests.length > 200)
  const sent = sanitizeOverlayContext({ map: 'woods', quests })
  assert.deepEqual(sent.quests, quests.map(({ map, at }) => ({ map, at })))
  const linked = tasks.flatMap(t => t.goals.flatMap(g => g.points.map(([map, x, z, alt]) => ({
    map, at: [x, z], alt, taskId: t.id, goalId: g.id, title: t.name, info: g.name,
  }))))
  // JSON snapshots normalize the Customs Tigr objective's altitude from -0 to 0.
  assert.deepEqual(sanitizeOverlayContext({ quests: linked }).quests, JSON.parse(JSON.stringify(linked)))
})

test('主窗、轮询与小窗共享最新序号，后到的旧请求和已切换的目录不能发布', async () => {
  const main = [], overlay = [], requests = []
  const stream = createStatusStream({
    scan: () => {
      const req = Promise.withResolvers()
      requests.push(req)
      return req.promise
    },
    sendMain: (message) => main.push(message),
    sendOverlay: (message) => overlay.push(message),
  })
  const late = stream.push('shots')
  const poll = stream.push('poll')
  const shot = { x: 1, y: 2, z: 3, time: 4, q: [0, 0, 0, 1] }
  const raid = { key: 'Sandbox', stamp: '2026-12-26 19:30:00.000' }
  const data = {
    raid: { ...raid, path: 'private' }, mode: 'pve', shot: { ...shot, file: 'private' },
    shots: [{ ...shot, path: 'private' }], tasks: { secret: {} }, logPath: 'private',
  }
  requests[1].resolve(data)
  await poll
  requests[0].resolve({ mode: 'regular' })
  await late
  assert.deepEqual(main, [{ seq: 2, reason: 'poll', data }])
  assert.deepEqual(overlay, [{ seq: 2, data: { mode: 'pve', raid, shot, shots: [shot] } }])
  assert.deepEqual(await stream.overlayStatus(), overlay[0])
  const previous = stream.read()
  stream.invalidate()
  requests[2].resolve(data)
  assert.equal(await previous, null)
  const current = stream.read()
  const opening = stream.overlayStatus()
  requests[3].resolve({ mode: 'regular' })
  assert.equal((await current).data.mode, 'regular')
  assert.equal((await opening).data.mode, 'other')
  assert.equal(overlay.length, 2)
  assert.equal(main.length, 1)
  const pending = stream.push('logs')
  stream.close()
  requests[4].resolve(data)
  await pending
  assert.equal(overlay.length, 2)
  assert.equal(main.length, 1)
})
