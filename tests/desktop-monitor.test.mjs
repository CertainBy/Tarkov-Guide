import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once, EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopMonitor } from '../src/desktop-monitor.mjs'
import { logFolders, screenshotFolders } from '../src/screenshot-folders.mjs'
import { monitor } from '../src/guide-monitor.mjs'
import { localStamp } from '../web/core.js'
import { shotName } from './shot-name.mjs'

test('后台监听与扫描跨目录切换后仍与完整扫描一致，关闭会释放工作线程和待处理请求', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'guide-worker-'))
  const logs = join(root, 'Logs')
  const game = join(root, 'shots')
  const other = join(root, 'custom')
  const session = join(logs, 'log_test')
  for (const path of [session, game, other]) mkdirSync(path, { recursive: true })
  const stamp = localStamp(new Date(Date.now() - 30000))
  writeFileSync(join(session, 'test application.log'),
    stamp + '|application|Session mode: Pve\n' + stamp + '|application|Location: Sandbox\n')
  const logDirectories = logFolders({ override: logs })
  const directories = screenshotFolders({ override: game })
  const events = new EventEmitter()
  const worker = createDesktopMonitor({
    logDirectories, directories, onChange: (kind, paths) => events.emit(kind, paths),
  })
  t.after(async () => {
    await worker.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  const full = monitor({ logDirectories, directories })
  assert.deepEqual(await worker.scan(), full())
  assert.ok(worker.threaded())
  assert.ok(worker.activePaths().includes(game))
  const wait = once(events, 'shots', { signal: AbortSignal.timeout(3000) })
  const file = join(game, shotName('5, 1, 6_0.png'))
  writeFileSync(file, '')
  const [paths] = await wait
  assert.deepEqual(paths, [file])
  assert.deepEqual(await worker.scan({ kind: 'shots', paths }), full())
  await directories.change({ action: 'save', path: other })
  await worker.reconcile()
  assert.ok(!worker.activePaths().includes(game))
  assert.ok(worker.activePaths().includes(other))
  assert.deepEqual(await worker.scan(), full())
  const outstanding = worker.scan()
  await worker.close()
  assert.equal(await outstanding, null)
  assert.deepEqual(worker.activePaths(), [])
})
