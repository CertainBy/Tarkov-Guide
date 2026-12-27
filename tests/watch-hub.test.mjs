import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watchHub } from '../src/watch-hub.mjs'
import { logFolders, screenshotFolders } from '../src/screenshot-folders.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pve-watch-'))
  const shots = []
  const changes = new EventEmitter()
  let hub
  t.after(() => {
    hub?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  function start(options = {}) {
    hub = watchHub({
      directories: { current: () => ({ shots }) },
      onChange: (kind) => changes.emit(kind),
      shotMs: 20, logMs: 30,
      ...options,
    })
    hub.reconcile()
    return hub
  }
  async function expectChange(kind, action) {
    const changed = once(changes, kind, { signal: AbortSignal.timeout(5000) })
    action()
    await changed
  }
  return { root, shots, start, expectChange }
}

test('截图根目录和已有月份能捕获新截图，新月份创建后立即监听，切换目录移除旧监听', async (t) => {
  const { root, shots, start, expectChange } = fixture(t)
  const dir = join(root, '截图')
  const jan = join(dir, '2026-01')
  const feb = join(dir, '2026-02')
  mkdirSync(jan, { recursive: true })
  mkdirSync(join(dir, '2026-13'))
  mkdirSync(join(jan, '2025-12'))
  writeFileSync(join(dir, '2026-03'), '')
  shots.push(dir, dir)
  if (process.platform === 'win32') shots.push(dir.toUpperCase())
  const hub = start()
  hub.reconcile()
  assert.deepEqual(hub.activePaths(), [dir, jan])
  await expectChange('shots', () => writeFileSync(join(dir, 'shot.png'), ''))
  await expectChange('shots', () => writeFileSync(join(jan, 'shot.png'), ''))
  await expectChange('shots', () => mkdirSync(feb))
  assert.deepEqual(hub.activePaths(), [dir, jan, feb])
  await expectChange('shots', () => writeFileSync(join(feb, 'shot.png'), ''))
  shots.splice(0, shots.length, root)
  hub.reconcile()
  assert.deepEqual(hub.activePaths(), [root])
})

test('截图目录缺失时逐级跟随最近祖先，创建目录并写入首张截图仍会通知', async (t) => {
  const { root, shots, start, expectChange } = fixture(t)
  const parent = join(root, 'Documents')
  const dir = join(parent, 'Escape from Tarkov', 'Screenshots')
  shots.push(dir)
  const hub = start()
  assert.deepEqual(hub.activePaths(), [root])
  await expectChange('shots', () => mkdirSync(parent))
  assert.deepEqual(hub.activePaths(), [parent])
  await expectChange('shots', () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'first.png'), '')
  })
  assert.deepEqual(hub.activePaths(), [dir])
  await expectChange('shots', () => writeFileSync(join(dir, 'second.png'), ''))
})

test('日志根目录创建后监听最新两次游戏会话，新会话和日志写入都会通知', async (t) => {
  const { root, start, expectChange } = fixture(t)
  const logs = join(root, 'Logs')
  const sessions = [1, 2, 3].map((n) => join(logs, 'log_2026.12.0' + n))
  const hub = start({ logs, directories: undefined })
  assert.deepEqual(hub.activePaths(), [root])
  await expectChange('logs', () => {
    mkdirSync(logs)
    mkdirSync(join(logs, 'other'))
    writeFileSync(join(logs, 'log_latest'), '')
    mkdirSync(sessions[1])
    mkdirSync(sessions[0])
  })
  assert.deepEqual(hub.activePaths(), [logs, sessions[0], sessions[1]])
  await expectChange('logs', () => mkdirSync(sessions[2]))
  assert.deepEqual(hub.activePaths(), [logs, sessions[1], sessions[2]])
  await expectChange('logs', () => writeFileSync(join(sessions[2], 'client application.log'), ''))
})

test('打开失败或监听器异步报错后可重新连接，过期监听器不能移除新监听', async (t) => {
  const { root, shots, start, expectChange } = fixture(t)
  shots.push(root)
  const opened = []
  let calls = 0
  const hub = start({
    watch(path, callback) {
      if (++calls === 1) throw Object.assign(Error('gone'), { code: 'ENOENT' })
      const listener = watch(path, callback)
      opened.push(listener)
      return listener
    },
  })
  assert.deepEqual(hub.activePaths(), [])
  hub.reconcile()
  hub.reconcile()
  assert.equal(opened.length, 1)
  opened[0].emit('error', Object.assign(Error('denied'), { code: 'EPERM' }))
  assert.deepEqual(hub.activePaths(), [])
  hub.reconcile()
  assert.equal(opened.length, 2)
  opened[0].emit('error', Error('late'))
  assert.deepEqual(hub.activePaths(), [root])
  await expectChange('shots', () => writeFileSync(join(root, 'after.png'), ''))
})

// Drive filename variants and interleaved bursts independently of platform-specific fs.watch timing.
function controlledWatch(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listeners = new Map()
  const events = []
  const options = {
    watch(path, callback) {
      const watcher = new EventEmitter()
      watcher.close = () => listeners.delete(path)
      listeners.set(path, callback)
      return watcher
    },
    onChange: (kind) => events.push(kind),
    shotMs: 100, logMs: 250,
  }
  return { options, listeners, events }
}

test('共用祖先只响应已创建的匹配路径，支持多个缺失分支和无文件名事件', (t) => {
  const { root, shots, start } = fixture(t)
  const { options, listeners, events } = controlledWatch(t)
  const logs = join(root, 'Logs')
  const a = join(root, 'A')
  const b = join(root, 'B')
  shots.push(a, b)
  const hub = start({ ...options, logs })
  const fire = listeners.get(root)
  fire('rename', null)
  mkdirSync(logs)
  fire('rename', 'unrelated')
  fire('rename', 'B')
  t.mock.timers.tick(250)
  assert.deepEqual(events, [])
  fire('rename', Buffer.from('Logs'))
  assert.deepEqual(hub.activePaths(), [root, logs])
  t.mock.timers.tick(250)
  assert.deepEqual(events, ['logs'])
  mkdirSync(b)
  fire('rename', '')
  assert.deepEqual(hub.activePaths(), [root, b, logs])
  mkdirSync(a)
  fire('rename', null)
  assert.deepEqual(hub.activePaths(), [a, b, logs])
  t.mock.timers.tick(100)
  assert.deepEqual(events, ['logs', 'shots'])
})

test('合并同一批文件变动，文件名缺失或月份目录变动要求完整核查', (t) => {
  const { root, shots, start } = fixture(t)
  const { options, listeners } = controlledWatch(t)
  const month = join(root, '2026-05')
  mkdirSync(month)
  shots.push(root)
  const batches = []
  start({ ...options, onChange: (reason, paths) => batches.push({ reason, paths }) })
  listeners.get(root)('rename', 'one.png')
  listeners.get(root)('change', Buffer.from('one.png'))
  listeners.get(month)('rename', 'two.png')
  t.mock.timers.tick(100)
  assert.deepEqual(batches, [{ reason: 'shots', paths: [join(root, 'one.png'), join(month, 'two.png')] }])
  for (const name of [null, '2026-06', '../escape.png']) {
    listeners.get(root)('rename', name)
    listeners.get(root)('change', 'three.png')
    t.mock.timers.tick(100)
    assert.deepEqual(batches.at(-1), { reason: 'shots', paths: null })
  }
})

test('日志与截图独立防抖，共用路径优先截图，关闭后取消计时并忽略迟到事件', (t) => {
  const { root, shots, start } = fixture(t)
  const { options, listeners, events } = controlledWatch(t)
  const logs = join(root, 'Logs')
  mkdirSync(logs)
  shots.push(root)
  const hub = start({ ...options, logs })
  const logEvent = listeners.get(logs)
  const shotEvent = listeners.get(root)
  logEvent('change', null)
  shotEvent('change', Buffer.from('a.png'))
  t.mock.timers.tick(90)
  shotEvent('rename', '')
  t.mock.timers.tick(99)
  assert.deepEqual(events, [])
  t.mock.timers.tick(1)
  assert.deepEqual(events, ['shots'])
  t.mock.timers.tick(60)
  assert.deepEqual(events, ['shots', 'logs'])
  shots.push(logs)
  hub.reconcile()
  const child = join(logs, 'log_2026')
  mkdirSync(child)
  logEvent('rename', Buffer.from('log_2026'))
  assert.deepEqual(hub.activePaths(), [root, logs, child])
  t.mock.timers.tick(250)
  assert.deepEqual(events, ['shots', 'logs', 'shots'])
  shotEvent('change', null)
  listeners.get(child)('change', 'app.log')
  hub.close()
  hub.close()
  hub.reconcile()
  logEvent('rename', null)
  t.mock.timers.tick(500)
  assert.equal(listeners.size, 0)
  assert.deepEqual(hub.activePaths(), [])
  assert.deepEqual(events, ['shots', 'logs', 'shots'])
})

test('screenshotFolders 的缺失备用默认截图目录同样纳入祖先监听，创建后立即触发', async (t) => {
  const { root, expectChange } = fixture(t)
  const primary = join(root, 'PrimaryShots')
  const secondary = join(root, 'OneDrive', 'Screenshots')
  mkdirSync(primary, { recursive: true })
  const directories = screenshotFolders({ defaults: [primary, secondary] })
  assert.deepEqual(directories.current().shots, [primary])
  assert.deepEqual(directories.watchPaths(), [primary, secondary])
  const changes = new EventEmitter()
  const hub = watchHub({
    directories,
    onChange: (kind) => changes.emit(kind),
    shotMs: 20,
    logMs: 30,
  })
  t.after(() => hub.close())
  hub.reconcile()
  assert.deepEqual(hub.activePaths(), [root, primary].sort())
  const fired = once(changes, 'shots', { signal: AbortSignal.timeout(5000) })
  mkdirSync(secondary, { recursive: true })
  writeFileSync(join(secondary, 'first.png'), '')
  await fired
  assert.deepEqual(hub.activePaths(), [primary, secondary].sort())
  assert.deepEqual(directories.current().shots, [primary, secondary])
  void expectChange
})

test('logDirectories 切换日志目录后 reconcile 立即切换到新目录监听并移除旧监听', async (t) => {
  const { root } = fixture(t)
  const oldLogs = join(root, 'OldLogs')
  const newGame = join(root, 'SteamEFT')
  const newLogs = join(newGame, 'build', 'Logs')
  const session = join(newLogs, 'log_2026_12_25')
  mkdirSync(oldLogs, { recursive: true })
  mkdirSync(session, { recursive: true })
  const logDirs = logFolders({ config: join(root, 'data', 'logs.txt'), defaultLog: oldLogs })
  const changes = new EventEmitter()
  const hub = watchHub({
    logs: oldLogs,
    logDirectories: logDirs,
    onChange: (kind) => changes.emit(kind),
    shotMs: 20,
    logMs: 30,
  })
  t.after(() => hub.close())
  hub.reconcile()
  assert.deepEqual(hub.activePaths(), [oldLogs])

  await logDirs.change({ action: 'save', path: newGame })
  hub.reconcile()
  assert.deepEqual(hub.activePaths(), [newLogs, session].sort())
  const fired = once(changes, 'logs', { signal: AbortSignal.timeout(5000) })
  writeFileSync(join(session, 'game application.log'), 'Session mode: Pve\n')
  await fired
})
