import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localStamp } from '../web/core.js'
import { monitor } from '../src/guide-monitor.mjs'
import { createScreenshotCleanup } from '../src/screenshot-cleanup.mjs'
import { createStatusStream } from '../src/status-stream.mjs'
import { shotName } from './shot-name.mjs'

function fixture(t) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'raid-cleanup-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = join(root, 'log_session')
  const month = join(root, '2026-12')
  mkdirSync(session)
  mkdirSync(month)
  const start = Date.now() - 5000
  const log = (...events) => writeFileSync(join(session, 'eft application_000.log'),
    events.map((text, i) => localStamp(new Date(text === 'CompleteSelectedProfile' ? Date.now() + 100 : start + i)) +
      '|test|Info|application|' + text + '\n').join(''))
  const initial = ['Session mode: Pve', 'Location: Sandbox', 'GameStarted:1']
  const ended = [...initial, 'CompleteSelectedProfile']
  const shot = (i, folder = root) => join(folder, shotName('14.5, 3.2, -10.97_0, 0, 0, 1_21.87 (' + i + ').png'))
  const scan = monitor({ logs: root, shots: [root] })
  const moved = []
  let clock = start
  const cleanup = createScreenshotCleanup({ now: () => clock, trashItem: async (path) => { moved.push(path) } })
  const observe = async () => {
    clock = Date.now() + 500
    const data = scan(null, cleanup.since())
    await cleanup.observe(data, data.cleanupFiles)
    return data
  }
  return { root, month, log, initial, ended, shot, scan, moved, cleanup, observe, start }
}

test('默认关闭，不凭进图、取消加载、切模式或 GC 清理', async (t) => {
  const { cleanup, log, initial, ended, shot, observe, moved } = fixture(t)
  writeFileSync(shot(1), 'sample')
  log(...ended)
  assert.equal((await observe()).cleanupFiles, undefined)
  cleanup.setEnabled(true)
  for (const events of [initial, [...initial, 'GC mode switched to Enabled'],
    [...initial.slice(0, 2), 'CompleteSelectedProfile'], [...initial, 'Session mode: Regular', 'CompleteSelectedProfile'],
    [...initial, 'Location: Woods', 'CompleteSelectedProfile']]) {
    log(...events)
    assert.equal((await observe()).cleanupFiles, undefined)
  }
  log(...ended)
  await observe()
  assert.deepEqual(moved, [])
})

test('离局前关闭、错过离局、截图晚于离局时间或扫描目录不符时保留文件', async (t) => {
  const { root, start, shot, log, ended, scan } = fixture(t)
  let clock = start, moved = 0
  const cleanup = createScreenshotCleanup({ enabled: true, now: () => clock, trashItem: () => moved++ })
  writeFileSync(shot(1), 'sample')
  log(...ended)
  const data = scan(null, start)
  const files = data.cleanupFiles
  assert.equal(files.length, 1)
  clock = start + 3600000 + 100
  await cleanup.observe(data, files)
  clock = Date.now() + 500
  await cleanup.observe({ ...data, shotFolders: [{ path: join(root, 'other') }] }, files)
  await cleanup.observe({ ...data, raid: { ...data.raid, endedAt: localStamp(new Date(start + 50)) } }, files)
  cleanup.setEnabled(false)
  await cleanup.observe(data, files)
  cleanup.setEnabled(true)
  await cleanup.observe(data, files)
  assert.equal(moved, 0)
})

test('只回收本局新定位图，包含月目录、重复点和十张以外的图，保留普通图、硬链接和越界图', async (t) => {
  const { cleanup, root, month, shot, log, ended, observe, moved } = fixture(t)
  cleanup.setEnabled(true)
  const files = Array.from({ length: 12 }, (_, i) => shot(i, i % 2 ? root : month))
  for (const file of files) writeFileSync(file, 'sample')
  for (const file of ['photo.png', 'copy-' + shotName('14, 0, 1_0, 0, 0, 1_1.png'),
    shotName('14, 0, 1_0, 0, 0, 1_1.jpg'), shotName('14, 0, 1_0.png'),
    shotName('99999, 0, 1_0, 0, 0, 1_1.png')]) writeFileSync(join(root, file), 'sample')
  writeFileSync(shot(55), 'linked')
  linkSync(shot(55), join(root, 'linked.png'))
  log(...ended)
  const result = await observe()
  assert.ok(result.shots.length < files.length)
  await observe()
  assert.deepEqual(moved.sort(), files.sort())
})

test('回收失败只报告一次，路径替换、目录变更和关闭开关都会阻止后续操作', async (t) => {
  const { start, shot, log, ended, scan } = fixture(t)
  for (let i = 0; i < 3; i++) writeFileSync(shot(i), 'sample')
  log(...ended)
  const data = scan(null, start)
  const files = data.cleanupFiles
  let clock = start
  let calls = 0
  const cleanup = createScreenshotCleanup({ enabled: true, now: () => clock, trashItem: async () => {
    calls++
    throw Error('recycle bin unavailable')
  } })
  clock = Date.now() + 500
  files[0].ino = -1
  await cleanup.observe(data, files)
  await cleanup.observe(data, files)
  assert.deepEqual(data.cleanupStatus, { moved: 0, failed: 2 })
  assert.equal(calls, 2)
  for (const cancel of ['reset', 'disable']) {
    clock = start
    cleanup.reset()
    clock = Date.now() + 500
    const pending = cleanup.observe(data, files)
    if (cancel === 'reset') cleanup.reset()
    else cleanup.setEnabled(false)
    await pending
    assert.equal(calls, 2)
  }
})

test('旧扫描结果不能清理，主窗和小窗都收不到候选文件路径', async () => {
  const files = [{ path: 'private.png' }]
  const calls = []
  const stream = createStatusStream({
    scan: async () => ({ cleanupFiles: files }),
    cleanup: { reset() {}, observe: (_, items) => calls.push(items) },
    sendMain: check, sendOverlay: check,
  })
  function check(envelope) { assert.ok(!JSON.stringify(envelope).includes('private.png')) }
  const pending = stream.push()
  stream.invalidate()
  await pending
  assert.equal(calls.length, 0)
  await stream.push()
  assert.deepEqual(calls, [files])
  check(await stream.read())
  stream.close()
})
