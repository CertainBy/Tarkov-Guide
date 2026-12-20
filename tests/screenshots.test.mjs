import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitor, parseSession, screenshot, SERVER_VERSION, portConflictAction } from '../server.mjs'
import { localStamp } from '../web/core.js'

const logLine = (stamp, text) => stamp + '|test|Info|application|' + text + '\r\n'

test('PvE 本地战局的 Transit Locations 区分两次中心区进图，忽略其他模式', () => {
  const lines = [
    'Session mode: Pve',
    'scene preset path:maps/sandbox_high_preset.bundle rcid:sandbox_high.scenespreset.asset',
    '[Transit] Flag:Common, Count:0, Locations:Sandbox_high -> ',
    'GameStarted:42.63(0) real:54.3(0)',
    'scene preset path:maps/sandbox_preset.bundle rcid:sandbox.scenespreset.asset',
    '[Transit] Flag:None, Count:0, Locations:Sandbox -> ',
    'GameStarted:30.56(0) real:40.36(0)',
    'Session mode: Regular',
    '[Transit] Flag:None, Count:0, Locations:Woods -> ',
    'GameStarted:20',
  ]
  const app = lines.map((text, i) => logLine('2026-12-20 15:10:0' + i + '.123', text)).join('')
  const { locations } = parseSession(app, '')
  assert.deepEqual(
    locations.map((r) => r.key),
    ['Sandbox_high', 'Sandbox'],
  )
})

test('场景预加载不切图，缺少定位行时仅在 GameStarted 后使用对应场景', () => {
  const seq = [
    'Session mode: Pve',
    'scene preset path:maps/woods_preset.bundle rcid:woods.scenespreset.asset',
    'Location: Woods',
    'GameStarted:1',
    'scene preset path:maps/rezerv_base_preset.bundle rcid:Rezerv_Base.scenespreset.asset',
    'GameStarted:2',
    'scene preset path:maps/city_preset.bundle rcid:city.scenespreset.asset',
  ]
  const { locations } = parseSession(
    seq.map((s, i) => logLine('2026-12-20 15:10:0' + i + '.101', s)).join(''),
    '',
  )
  assert.deepEqual(
    locations.map((r) => r.key.toLowerCase()),
    ['woods', 'rezervbase'],
  )
})

test('新 PvE 会话没有进入战局时，不向上一局地图套用新截图', (t) => {
  const { root, scan } = setup(t)
  const stamp = localStamp(new Date(Date.now() - 4000))
  const session = join(root, '..', '..', 'log_new')
  mkdirSync(session)
  writeFileSync(join(session, 'new application.log'), logLine(stamp, 'Session mode: Pve'))
  writeFileSync(join(root, '2026-12-20[15-16]_12.1, 14.0, -39.4_0.png'), '')
  assert.equal(scan().shot, null)
  writeFileSync(
    join(session, 'new application.log'),
    logLine(stamp, 'Session mode: Pve') +
      logLine(stamp, '[Transit] Flag:None, Count:0, Locations:Sandbox -> '),
  )
  assert.equal(scan().shot?.x, 12.1)
})

function setup(t) {
  const logs = mkdtempSync(join(tmpdir(), 'eft-shots-'))
  t.after(() => rmSync(logs, { recursive: true, force: true }))
  const root = join(logs, 'ShareX', 'Screenshots')
  const log = join(logs, 'log_repro')
  mkdirSync(log)
  mkdirSync(root, { recursive: true })
  const start = localStamp(new Date(Date.now() - 30000))
  writeFileSync(
    join(log, 'test application.log'),
    start + '|application|Session mode: Pve\n' + start + '|application|Location: Sandbox\n',
  )
  const game = join(logs, 'Escape from Tarkov', 'Screenshots')
  return { root, game, scan: monitor({ logs, shots: [root, game] }) }
}

test('find Tarkov coordinates in a ShareX year-month folder without confusing ordinary screenshots', (t) => {
  const { root, scan } = setup(t)
  const month = join(root, localStamp().slice(0, 7))
  mkdirSync(month)
  writeFileSync(join(month, 'EscapeFromTarkov_example.png'), '')
  assert.equal(scan().shot, null)
  writeFileSync(join(month, '2026-09-04[18-33]_7.86, 38.06, -27.57_0, 0, 0, 1_1.png'), '')
  assert.equal(scan().shot?.z, -27.57)
})

test('report ordinary filenames separately and detect the first in-game screenshot while running', (t) => {
  const { root, game, scan } = setup(t)
  const ordinary = 'EscapeFromTarkov_example.jpg'
  writeFileSync(join(root, ordinary), '')
  const status = scan()
  assert.deepEqual(status.shotFolders, [
    { path: root, state: 'plain' },
    { path: game, state: 'missing' },
  ])
  assert.ok(!JSON.stringify(status).includes(ordinary))
  assert.equal(status.shot, null)
  mkdirSync(game, { recursive: true })
  assert.equal(scan().shotFolders[1].state, 'empty')
  const file = join(game, '2026-12-20[14-00]_13.2, 0.1, -72.7_0, 0, 0, 1_1.png')
  writeFileSync(file, '')
  assert.equal(scan().shotFolders[1].state, 'coordinates')
  assert.equal(scan().shot?.x, 13.2)
  utimesSync(file, new Date(0), new Date(0))
  assert.equal(scan().shot, null, 'a coordinate filename from a past raid does not trigger a marker')
})

test('only use actual image filenames, ignoring directory names, links and unrelated subfolders', (t) => {
  const { root, scan } = setup(t)
  const file = '2026-09-04[18-33]_7.86, 38.06, -27.57_1.png'
  mkdirSync(join(root, file))
  mkdirSync(join(root, 'unrelated'))
  writeFileSync(join(root, 'unrelated', file), '')
  symlinkSync(join(root, 'unrelated'), join(root, '2026-12'), 'junction')
  writeFileSync(join(root, file + '.txt'), '')
  assert.equal(scan().shot, null)
})

test('support dated coordinate names with seconds, optional quaternion, scientific notation, and decimal commas', () => {
  assert.deepEqual(screenshot('2026-12-19_21-07-54_7.86, 38.06, -27.57_0.0, 0.0, 0.0, 1.0_.png'), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
    q: [0, 0, 0, 1],
  })
  assert.deepEqual(screenshot('2026-12-19[21-07-54]_7,86, 38,06, -27,57_0.png'), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
  })
  assert.deepEqual(
    screenshot('2026-12-19[21-07-54]_7,86, 38,06, -27,57_-1,2E-05, 0,707, 0,0, 0,707_12,3 (0).png'),
    {
      x: 7.86,
      y: 38.06,
      z: -27.57,
      q: [-1.2e-5, 0.707, 0, 0.707],
    },
  )
  assert.deepEqual(screenshot('2026-12-19[21-07-54]_7.86, 38.06, -27.57_0, 0, 0, 0_1.png'), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
  })
  assert.deepEqual(screenshot('2026-12-19[21-07-54]_7.86, 38.06, -27.57_0, 0, 0, 1.bad.png'), {
    x: 7.86,
    y: 38.06,
    z: -27.57,
  })
  assert.equal(screenshot('EscapeFromTarkov_1, 2, 3_abc.jpg'), null)
})

test('return up to 10 chronological screenshots from the active raid and ignore far-future timestamps', (t) => {
  const { root, scan } = setup(t)
  const base = Date.now() - 15000
  for (let i = 0; i < 12; i++) {
    const mm = String(i).padStart(2, '0')
    const file = join(root, `2026-12-20[14-${mm}]_${i}.5, 1.0, ${i * 2}.0_0, 0, 0, 1_1.png`)
    writeFileSync(file, '')
    const ts = new Date(base + i * 500)
    utimesSync(file, ts, ts)
  }
  const future = join(root, '2026-12-20[14-59]_99.0, 1.0, 99.0_0, 0, 0, 1_1.png')
  writeFileSync(future, '')
  const futureTs = new Date(Date.now() + 600000)
  utimesSync(future, futureTs, futureTs)
  const res = scan()
  assert.equal(res.shots.length, 10)
  assert.equal(res.shots[0].x, 2.5)
  assert.equal(res.shots.at(-1).x, 11.5)
  assert.deepEqual(res.shot, res.shots.at(-1))
})

test('EADDRINUSE differentiates stale older server from current running guide server', () => {
  assert.equal(portConflictAction({ logsFound: true }).action, 'stale')
  assert.equal(portConflictAction({ logsFound: true, serverVersion: SERVER_VERSION - 1 }).action, 'stale')
  assert.equal(portConflictAction({ logsFound: true, serverVersion: SERVER_VERSION }).action, 'reuse')
  assert.equal(portConflictAction({ hello: 'other-app' }).action, 'error')
  assert.equal(portConflictAction(null).action, 'error')
})
