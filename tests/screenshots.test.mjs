import { shotName } from './shot-name.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitor, parseSession, screenshot, scanScreenshots } from '../src/guide-monitor.mjs'
import { localStamp } from '../web/core.js'
import { activeRaid, raidTrack } from '../web/raid.js'
import { overlayStatus } from '../src/overlay-data.mjs'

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
  writeFileSync(join(root, shotName('12.1, 14.0, -39.4_0.png')), '')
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
  const root = join(logs, 'CustomShots', 'Screenshots')
  const log = join(logs, 'log_repro')
  mkdirSync(log)
  mkdirSync(root, { recursive: true })
  const start = localStamp(new Date(Date.now() - 30000))
  writeFileSync(
    join(log, 'test application.log'),
    start + '|application|Session mode: Pve\n' + start + '|application|Location: Sandbox\n',
  )
  const game = join(logs, 'Escape from Tarkov', 'Screenshots')
  return { root, game, logs, scan: monitor({ logs, shots: [root, game] }) }
}

test('文件修改时间需严格晚于战局起点，同一分钟内稍后落盘的截图仍可用', (t) => {
  const { root } = setup(t)
  const start = Math.floor(Date.now() / 60000) * 60000
  const file = join(root, shotName('1, 2, 3_0.png', start))
  writeFileSync(file, '')
  utimesSync(file, new Date(start), new Date(start))
  assert.equal(scanScreenshots([root], start).shot, null)
  utimesSync(file, new Date(start + 1000), new Date(start + 1000))
  assert.equal(scanScreenshots([root], start).shot.x, 1)
})

test('同名等长日志改写且保留 mtime 时仍能更新当前战局', (t) => {
  const { logs, scan } = setup(t)
  const file = join(logs, 'log_repro', 'test application.log')
  const time = new Date(Date.now() - 15000)
  const write = (map) => {
    const stamp = localStamp(time)
    writeFileSync(file, logLine(stamp, 'Session mode: Pve') + logLine(stamp, 'Location: ' + map))
    utimesSync(file, time, time)
  }
  write('Sandbox')
  assert.equal(scan().raid.key, 'Sandbox')
  write('bigmap ')
  assert.equal(scan({ kind: 'logs', paths: [file] }).raid.key, 'bigmap')
})

test('只处理报告的截图变动，缺名轮询补齐漏报；改写、删除、战局切换与完整扫描等价', (t) => {
  const { root, logs, game, scan } = setup(t)
  const month = join(root, '2026-01')
  mkdirSync(month)
  const paths = [root, game]
  const full = () => monitor({ logs, shots: paths })()
  const start = Date.now() - 15000
  const shot = (i) => join(i % 2 ? root : month, shotName(i + ', 28, 50_0, 0, 0, 1_1.png', start))
  function put(i, stamp = start + i * 100) {
    const file = shot(i)
    writeFileSync(file, '')
    const date = new Date(stamp)
    utimesSync(file, date, date)
    return file
  }
  const change = (...paths) => scan({ kind: 'shots', paths })
  assert.equal(scan().shot, null)
  const missed = put(1)
  assert.deepEqual(change(put(2)).shots.map((p) => p.x), [2])
  assert.deepEqual(scan(), full())
  assert.deepEqual(change(put(3), put(4), missed), full())
  for (let i = 5; i < 18; i++) assert.deepEqual(change(put(i)), full())
  assert.deepEqual(change(put(2, start + 8000)), full())
  unlinkSync(shot(2))
  assert.deepEqual(change(shot(2)), full())
  assert.deepEqual(change(put(17, start - 60000)), full())
  const next = localStamp(new Date(start + 10000))
  writeFileSync(join(logs, 'log_repro', 'test application.log'),
    logLine(next, 'Session mode: Pve') + logLine(next, 'Location: Woods'))
  assert.deepEqual(change(put(22, start + 12000)), full())
  rmSync(month, { recursive: true })
  assert.deepEqual(scan({ kind: 'shots', paths: null }), full())
  assert.ok(!JSON.stringify(scan().shots).includes(root))
})

test('find Tarkov coordinates in a year-month screenshot folder without confusing ordinary screenshots', (t) => {
  const { root, scan } = setup(t)
  const month = join(root, localStamp().slice(0, 7))
  mkdirSync(month)
  writeFileSync(join(month, 'EscapeFromTarkov_example.png'), '')
  assert.equal(scan().shot, null)
  writeFileSync(join(month, shotName('7.86, 38.06, -27.57_0, 0, 0, 1_1.png')), '')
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
  const file = join(game, shotName('13.2, 0.1, -72.7_0, 0, 0, 1_1.png'))
  writeFileSync(file, '')
  assert.equal(scan().shotFolders[1].state, 'coordinates')
  assert.equal(scan().shot?.x, 13.2)
  utimesSync(file, new Date(0), new Date(0))
  assert.equal(scan().shot, null, 'a coordinate filename from a past raid does not trigger a marker')
})

test('only use actual image filenames, ignoring directory names, links and unrelated subfolders', (t) => {
  const { root, scan } = setup(t)
  const file = shotName('7.86, 38.06, -27.57_1.png')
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

test('重新保存的旧截图、无效日期和未来文件名不能进入本局，按分钟或秒的完整区间判断', (t) => {
  const { root } = setup(t)
  const start = new Date(2026, 11, 31, 23, 59, 40, 500).getTime()
  const end = start + 45000
  const names = [
    '2020-02-10[16-30]', '2026-12-31[23-58]', '2026-12-31[23-59-39]',
    '2027-01-01[00-01]', '2026-12-32[00-00]', '2026-12-31[24-00]',
    '2026-12-31[23-59]', '2026.12.31_23-59-40', '2027-01-01[00-00-00]',
  ]
  names.forEach((name, i) => {
    const file = join(root, name + '_' + i + ', 1, 2_0.png')
    writeFileSync(file, '')
    const time = new Date(start + 25000 + i * 1000)
    utimesSync(file, time, time)
  })
  const result = scanScreenshots([root], start, end)
  assert.deepEqual(result.shots.map((p) => p.x), [6, 7, 8])
  assert.equal(result.shotFolders[0].state, 'coordinates')
})

test('原地连拍和越界文件不挤掉最近十个有效点，两窗保留最新高度与朝向', (t) => {
  const { root, scan } = setup(t)
  const base = Date.now() - 20000
  const raw = []
  const add = (x, y, q) => {
    const time = base + raw.length * 500
    const file = join(root, shotName(`${x}, ${y}, 10_${q.join(', ')}_${raw.length}.png`, time))
    writeFileSync(file, '')
    const ts = new Date(time)
    utimesSync(file, ts, ts)
    raw.push({ x, y, z: 10, q, time })
    return file
  }
  for (let i = 1; i <= 11; i++) add(i, 10, [0, 0, 0, 1])
  scan()
  const changed = Array.from({ length: 11 }, (_, i) => add(11.1, i + 20, [0, 1, 0, 0]))
  changed.push(add(8500, 10, [0, 0, 0, 1]))
  const data = scan({ kind: 'shots', paths: changed })
  assert.deepEqual(data, scan())
  const raid = activeRaid(data)
  const overlay = (source) => overlayStatus({ seq: 1, data: source }).data
  for (const source of [data, overlay(data), overlay({ ...data, shots: raw, shot: raw.at(-1) })]) {
    assert.equal(source.shots.length, 10)
    const { endpoint, trail } = raidTrack(source, raid, ([x]) => x < 1000)
    assert.deepEqual(trail.map((point) => point.at[0]), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    assert.equal(endpoint.x, 11.1)
    assert.equal(endpoint.y, 30)
    assert.deepEqual(endpoint.q, [0, 1, 0, 0])
    assert.equal(raidTrack(source, raid, ([x]) => x < 1000, base + 10000).endpoint.y, 30)
  }
})

test('return up to 10 chronological screenshots from the active raid and ignore far-future timestamps', (t) => {
  const { root, scan } = setup(t)
  const base = Date.now() - 15000
  for (let i = 0; i < 12; i++) {
    const file = join(root, shotName(`${i}.5, 1.0, ${i * 2}.0_0, 0, 0, 1_1.png`, base + i * 500))
    writeFileSync(file, '')
    const ts = new Date(base + i * 500)
    utimesSync(file, ts, ts)
  }
  const future = join(root, shotName('99.0, 1.0, 99.0_0, 0, 0, 1_1.png'))
  writeFileSync(future, '')
  const futureTs = new Date(Date.now() + 600000)
  utimesSync(future, futureTs, futureTs)
  const res = scan()
  assert.equal(res.shots.length, 10)
  assert.equal(res.shots[0].x, 2.5)
  assert.equal(res.shots.at(-1).x, 11.5)
  assert.deepEqual(res.shot, res.shots.at(-1))
})
