import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitor } from '../src/guide-monitor.mjs'
import { FolderError, screenshotFolders } from '../src/screenshot-folders.mjs'
import { localStamp } from '../web/core.js'

function fixture(t, picker) {
  const root = mkdtempSync(join(tmpdir(), 'pve-folders-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const logs = join(root, 'Logs')
  const config = join(root, 'data', 'screenshots.txt')
  const game = join(root, '游戏截图')
  const custom = join(root, '我的截图 (PvE) & [20]')
  const session = join(logs, 'log_recent')
  for (const dir of [game, custom, session]) mkdirSync(dir, { recursive: true })
  const start = localStamp(new Date(Date.now() - 60000))
  writeFileSync(
    join(session, 'game application.log'),
    start +
      '|application|Session mode: Pve\n' +
      start +
      '|application|[Transit] Flag:None, Locations:Sandbox -> \n',
  )
  const options = { config, defaults: [game, game], picker }
  const directories = screenshotFolders(options)
  return { game, custom, config, options, scan: monitor({ logs, directories }), change: directories.change }
}

const folderError = (status) => (err) => err instanceof FolderError && err.status === status && !!err.message

test('输入路径后立即扫描，重启保留，重复的默认目录合并，恢复默认不删除图片', async (t) => {
  const { game, custom, config, options, scan, change } = fixture(t)
  const filename = join(custom, '2026-12-20[15-11]_19.6, 11.4, -34.3_0.png')
  writeFileSync(filename, 'untouched')
  assert.equal(scan().shot, null)
  assert.deepEqual(await change({ action: 'save', path: '"' + custom + '"' }), { cancelled: false })
  const data = scan()
  assert.equal(data.shot?.z, -34.3)
  assert.deepEqual(data.shotFolders.map((f) => f.path), [custom, game])
  assert.deepEqual(data.shotConfig, { custom, temporary: false, canPick: false })
  assert.equal(readFileSync(config, 'utf8'), custom)
  assert.equal(screenshotFolders(options).current().shotConfig.custom, custom)
  await change({ action: 'save', path: game })
  assert.equal(scan().shotFolders.length, 1)
  await change({ action: 'reset' })
  assert.equal(scan().shotConfig.custom, '')
  assert.equal(screenshotFolders(options).current().shotConfig.custom, '')
  assert.equal(readFileSync(filename, 'utf8'), 'untouched')
})

test('选择文件夹时保持日志轮询，取消不覆盖原设置，拒绝重复弹窗', async (t) => {
  const starts = []
  let choice = Promise.withResolvers()
  const { custom, game, scan, change } = fixture(t, (initial) => {
    starts.push(initial)
    return choice.promise
  })
  const first = change({ action: 'pick' })
  assert.deepEqual(starts, [game])
  assert.deepEqual(scan().shotConfig, { custom: '', temporary: false, canPick: true })
  await assert.rejects(change({ action: 'pick' }), folderError(409))
  choice.resolve(custom)
  assert.deepEqual(await first, { cancelled: false })
  assert.equal(scan().shotConfig.custom, custom)
  choice = Promise.withResolvers()
  const cancel = change({ action: 'pick' })
  assert.deepEqual(starts, [game, custom])
  choice.resolve('')
  assert.deepEqual(await cancel, { cancelled: true })
  assert.equal(scan().shotConfig.custom, custom)
})

test('拒绝非法路径、无效操作和未注入的选框，保留当前设置', async (t) => {
  const { game, custom, config, scan, change } = fixture(t)
  await change({ action: 'save', path: custom })
  for (const path of [
    '',
    '../',
    'dir',
    join(custom, 'missing'),
    config,
    custom + '\n' + game,
    game + '\r\n',
    game + '\0',
    '\\\\server\\shots',
    '//server/shots',
    null,
    {},
  ]) {
    await assert.rejects(change({ action: 'save', path }), folderError(400))
  }
  for (const action of ['unknown', 'pick']) await assert.rejects(change({ action }), folderError(400))
  assert.equal(scan().shotConfig.custom, custom)
  assert.equal(readFileSync(config, 'utf8'), custom)
})

test('EFT_SHOTS 会话内的更改和恢复不会覆盖常用截图目录', async (t) => {
  const { game, custom, options, config, change } = fixture(t)
  await change({ action: 'save', path: custom })
  const temporary = screenshotFolders({ ...options, override: game })
  assert.deepEqual(temporary.current().shots, [game])
  assert.equal(temporary.current().shotConfig.temporary, true)
  await temporary.change({ action: 'save', path: custom })
  assert.deepEqual(temporary.current().shots, [custom])
  await temporary.change({ action: 'reset' })
  assert.deepEqual(temporary.current().shots, [game])
  assert.equal(readFileSync(config, 'utf8'), custom)
})

test('系统选框失败可改用手工路径，保存失败保留当前和下次启动的目录', async (t) => {
  const { game, custom, config, options, change, scan } = fixture(t, async () => {
    throw new Error('Simulated unavailable picker')
  })
  await assert.rejects(change({ action: 'pick' }), folderError(503))
  await change({ action: 'save', path: custom })
  mkdirSync(config + '.part')
  await assert.rejects(change({ action: 'save', path: game }), {
    status: 500,
    message: '无法保存目录设置，请检查向导的数据目录写入权限。',
  })
  assert.equal(scan().shotConfig.custom, custom)
  assert.equal(screenshotFolders(options).current().shotConfig.custom, custom)
})

test('手工写入非法 UNC 路径或配置文件不可读时安全回退默认目录，不崩溃启动', (t) => {
  const { game, config, options } = fixture(t)
  mkdirSync(join(config, '..'), { recursive: true })
  writeFileSync(config, '\\\\malicious-server\\share\\shots\n', 'utf8')
  const fromUnc = screenshotFolders(options).current()
  assert.equal(fromUnc.shotConfig.custom, '')
  assert.deepEqual(fromUnc.shots, [game])

  const unreadableDirConfig = join(config, '..', 'unreadable-config')
  mkdirSync(unreadableDirConfig, { recursive: true })
  const fromDir = screenshotFolders({ ...options, config: unreadableDirConfig }).current()
  assert.equal(fromDir.shotConfig.custom, '')
  assert.deepEqual(fromDir.shots, [game])
})
