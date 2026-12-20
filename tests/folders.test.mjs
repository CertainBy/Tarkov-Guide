import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { testGuide } from './guide-fixture.mjs'
import { screenshotFolders } from '../screenshot-folders.mjs'
import { localStamp } from '../web/core.js'

async function fixture(t, picker) {
  const { root, logs, game, config, options, origin: base, close } = await testGuide(picker)
  t.after(close)
  const custom = join(root, '我的截图 (PvE) & [20]')
  const session = join(logs, 'log_recent')
  for (const dir of [custom, session]) mkdirSync(dir)
  const start = localStamp(new Date(Date.now() - 60000))
  writeFileSync(
    join(session, 'game application.log'),
    start +
      '|application|Session mode: Pve\n' +
      start +
      '|application|[Transit] Flag:None, Locations:Sandbox -> \n',
  )
  const status = async () => (await fetch(base + '/api/status')).json()
  const post = (body, origin = base) =>
    fetch(base + '/api/screenshot-folder', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { base, game, custom, config, options, status, post }
}

test('输入路径后立即扫描，重启保留，重复的默认目录合并，恢复默认不删除图片', async (t) => {
  const { game, custom, config, options, status, post } = await fixture(t, null)
  const filename = join(custom, '2026-12-20[15-11]_19.6, 11.4, -34.3_0.png')
  writeFileSync(filename, 'untouched')
  assert.equal((await status()).shot, null)
  assert.equal((await post({ action: 'save', path: '"' + custom + '"' })).status, 200)
  const data = await status()
  assert.equal(data.shot?.z, -34.3)
  assert.deepEqual(
    data.shotFolders.map((f) => f.path),
    [custom, game],
  )
  assert.equal(data.shotConfig.custom, custom)
  assert.equal(readFileSync(config, 'utf8').trim(), custom)
  assert.equal(screenshotFolders(options).current().shotConfig.custom, custom)
  assert.equal((await post({ action: 'save', path: game })).status, 200)
  assert.equal((await status()).shotFolders.length, 1)
  assert.equal((await post({ action: 'reset' })).status, 200)
  assert.equal((await status()).shotConfig.custom, '')
  assert.equal(screenshotFolders(options).current().shotConfig.custom, '')
  assert.equal(readFileSync(filename, 'utf8'), 'untouched')
})

test('选择文件夹时保持日志轮询，取消不覆盖原设置，拒绝重复弹窗', async (t) => {
  let finish, entered
  const ready = new Promise((resolve) => {
    entered = resolve
  })
  const { custom, game, status, post } = await fixture(t, async (initial) => {
    entered(initial)
    return new Promise((resolve) => {
      finish = resolve
    })
  })
  const first = post({ action: 'pick' })
  assert.equal(await ready, game)
  assert.equal((await status()).shotConfig.custom, '')
  assert.equal((await post({ action: 'pick' })).status, 409)
  finish(custom)
  assert.equal((await first).status, 200)
  assert.equal((await status()).shotConfig.custom, custom)
  const wait = new Promise((resolve) => {
    entered = resolve
  })
  const cancel = post({ action: 'pick' })
  assert.equal(await wait, custom)
  finish('')
  assert.equal((await (await cancel).json()).cancelled, true)
  assert.equal((await status()).shotConfig.custom, custom)
})

test('拒绝非本机页面、非法路径和无效输入，保留当前设置', async (t) => {
  const { base, game, custom, config, status, post } = await fixture(t, null)
  await post({ action: 'save', path: custom })
  assert.equal((await post({ action: 'save', path: game }, 'https://example.invalid')).status, 403)
  assert.equal((await fetch(base + '/api/screenshot-folder', { method: 'POST', body: '{}' })).status, 403)
  assert.equal((await fetch(base + '/api/screenshot-folder')).status, 404)
  for (const path of [
    '',
    '../',
    'dir',
    join(custom, 'missing'),
    config,
    custom + '\n' + game,
    '\\\\server\\shots',
    null,
    {},
  ]) {
    const res = await post({ action: 'save', path })
    assert.equal(res.status, 400)
    assert.ok((await res.json()).error)
  }
  assert.equal((await post({ action: 'save', path: 'x'.repeat(20000) })).status, 413)
  assert.equal((await post({ action: 'unknown' })).status, 400)
  assert.equal((await status()).shotConfig.custom, custom)
  assert.equal(readFileSync(config, 'utf8').trim(), custom)
})

test('EFT_SHOTS 会话内的更改和恢复不会覆盖常用截图目录', async (t) => {
  const { game, custom, options, config, post } = await fixture(t, null)
  await post({ action: 'save', path: custom })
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
  const { game, custom, config, options, post, status } = await fixture(t, async () => {
    throw new Error('Simulated unavailable picker')
  })
  assert.equal((await post({ action: 'pick' })).status, 503)
  assert.equal((await post({ action: 'save', path: custom })).status, 200)
  mkdirSync(config + '.part')
  assert.equal((await post({ action: 'save', path: game })).status, 500)
  assert.equal((await status()).shotConfig.custom, custom)
  assert.equal(screenshotFolders(options).current().shotConfig.custom, custom)
})
