import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { dataPaths, migrateLegacyDataDir, resolveDataDir } from '../src/data-dir.mjs'
import { createStateStore, formatBackupPayload, sanitizeState, validateBackupPayload } from '../src/state-store.mjs'
import {
  clampOverlayOpacity, clampWindowBounds, createWindowStateStore, DEFAULT_WINDOW_PREFS, normalizeAccelerator,
} from '../src/window-state.mjs'
import { checkForUpdate, compareSemver, parseSemver } from '../src/updater.mjs'
import {
  CSP_HEADER, isAllowedExternalUrl, isAllowedRemoteGuideUrl, isTrustedIpcSender, isTrustedRendererUrl, isTrustedWindowUrl, MIME_TYPES, resolveAssetPath, resolveIconRequest, resolveRendererRole,
  resolveTaskGuidePaths, resolveTaskGuideRequest, taskGuideResponse,
} from '../src/protocol-assets.mjs'
import maps from '../web/maps.json' with { type: 'json' }
import { sanitizeOverlayContext } from '../src/overlay-data.mjs'
import { detailBounds, fitOverlay, resizeOverlay } from '../src/overlay-geometry.mjs'

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pve-desktop-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

test('指定的数据目录优先并自动创建，五种存档各自独立', (t) => {
  const root = tempDir(t)
  const dir = join(root, '我的向导', '测试档')
  const result = resolveDataDir({ envOverride: '  ' + dir + '  ' })
  assert.deepEqual(result, { dir, source: 'override' })
  assert.deepEqual(readdirSync(dir), [])
  assert.deepEqual(dataPaths(dir), {
    dir,
    state: join(dir, 'state.json'),
    screenshots: join(dir, 'screenshots.txt'),
    logs: join(dir, 'logs.txt'),
    prices: join(dir, 'prices.json'),
    tasks: join(dir, 'tasks.json'),
    window: join(dir, 'window.json'),
    icons: join(dir, 'icons'),
    taskGuides: join(dir, 'task-guides'),
  })
})

test('开发和便携模式在正确的目录探测写入，探测结束不留临时文件', (t) => {
  const root = tempDir(t)
  const devRoot = join(root, 'dev')
  const execDir = join(root, 'exe')
  const portableDir = join(root, 'portable')
  const options = { devRoot, execDir, envOverride: '  ' }
  for (const [folder, mode] of [
    [devRoot, { isPackaged: false, portableDir }],
    [execDir, { isPackaged: true }],
    [portableDir, { isPackaged: true, portableDir }],
  ]) {
    const dir = join(folder, 'data')
    assert.deepEqual(resolveDataDir({ ...options, ...mode }), { dir, source: 'portable' })
    assert.deepEqual(readdirSync(dir), [])
  }
})

test('只读程序目录回退到 AppData，显式指定的无效目录报错', (t) => {
  const root = tempDir(t)
  const appDataDir = join(root, 'AppData')
  const dir = join(appDataDir, 'Tarkov-Guide')
  const opts = { appDataDir, isPackaged: true, execDir: root }
  let probed
  const probeWrite = (path) => {
    probed = path
    return false
  }
  assert.deepEqual(resolveDataDir({ ...opts, probeWrite }), { dir, source: 'appdata' })
  assert.equal(probed, join(root, 'data'))
  assert.deepEqual(readdirSync(dir), [])
  writeFileSync(probed, '保留')
  assert.deepEqual(resolveDataDir(opts), { dir, source: 'appdata' })
  assert.throws(() => resolveDataDir({ ...opts, envOverride: probed }))
  assert.equal(readFileSync(probed, 'utf8'), '保留')
})

const emptyLoad = { state: null, corruptBackup: null, readError: null }

test('进度快照隔离调用方修改，连续输入只合并写入最后一次', async (t) => {
  const file = join(tempDir(t), 'data', 'state.json')
  const store = createStateStore(file, { debounceMs: 15 })
  assert.deepEqual(store.load(), emptyLoad)
  assert.equal(store.getLatest(), null)
  const writes = t.mock.method(fs, 'writeFile')
  const first = store.save({ manual: {} })
  const note = { manual: { abc: { note: '刚刚输入' } } }
  const latest = store.save(note)
  note.manual.abc.note = '外部修改'
  store.getLatest().manual.abc.note = '副本修改'
  assert.equal(store.getLatest().manual.abc.note, '刚刚输入')
  assert.equal(existsSync(file), false)
  await Promise.all([first, latest])
  assert.equal(writes.mock.callCount(), 1)
  assert.match(writes.mock.calls[0].arguments[0], /\.part\.\d+$/)
  assert.equal(readJson(file).manual.abc.note, '刚刚输入')
  const reopened = createStateStore(file)
  const loaded = reopened.load()
  assert.deepEqual(loaded, { ...emptyLoad, state: readJson(file) })
  loaded.state.manual.abc.note = '重载后修改'
  assert.equal(reopened.getLatest().manual.abc.note, '刚刚输入')
})

test('flush、立即保存与同步退出均取消防抖并兑现保存承诺', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const store = createStateStore(file, { debounceMs: 60000 })
  const pending = store.save({ step: 1 })
  await store.flush()
  await pending
  assert.deepEqual(readJson(file), { step: 1 })
  const obsolete = store.save({ step: 2 })
  await store.saveImmediate({ step: 3 })
  await obsolete
  assert.deepEqual(readJson(file), { step: 3 })
  const final = store.save({ step: 4 })
  store.flushSync()
  assert.deepEqual(readJson(file), { step: 4 })
  await final
  store.flushSync()
  await store.flush()
  assert.deepEqual(readdirSync(dir), ['state.json'])
})

test('异步临时文件写完尚未提交时 flushSync 先提交新一代，旧写入只能清理临时文件', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  writeFileSync(file, '{"step":0}')
  const store = createStateStore(file)
  store.load()
  const staged = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const write = fs.writeFile
  t.mock.method(fs, 'writeFile', async (temp, text) => {
    await write(temp, text)
    staged.resolve(temp)
    await resume.promise
  })
  const old = store.saveImmediate({ step: 1 })
  const temp = await staged.promise
  try {
    assert.deepEqual(readJson(temp), { step: 1 })
    assert.deepEqual(readJson(file), { step: 0 })
    const pending = store.save({ step: 2 })
    store.flushSync()
    assert.deepEqual(readJson(file), { step: 2 })
    await pending
  } finally {
    resume.resolve()
    await assert.rejects(old, /抢先提交/)
  }
  assert.deepEqual(readJson(file), { step: 2 })
  assert.deepEqual(store.getLatest(), { step: 2 })
  assert.deepEqual(readdirSync(dir), ['state.json'])
})

test('排队中的旧事务替换被较新的 save 抢先时显式拒绝，不得覆盖新进度', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const store = createStateStore(file, { debounceMs: 5 })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const write = fs.writeFile
  let blocked = false
  t.mock.method(fs, 'writeFile', async (temp, text) => {
    await write(temp, text)
    if (!blocked) {
      blocked = true
      entered.resolve()
      await release.promise
    }
  })
  const first = store.save({ step: 1 })
  const flushing = store.flush()
  await entered.promise
  // Queue a saveImmediate behind active autosave write, then issue a newer save({ step: 3 }) before it executes.
  const staleTx = store.saveImmediate({ step: 2 })
  const staleCheck = assert.rejects(staleTx, /抢先提交/)
  const newerSave = store.save({ step: 3 })
  release.resolve()
  await Promise.all([first, flushing, staleCheck, newerSave])
  await store.flush()
  assert.deepEqual(readJson(file), { step: 3 })
  assert.deepEqual(store.getLatest(), { step: 3 })
})

test('flush 期间的新一代进度同样落盘，旧写入不会提前暴露', async (t) => {
  const file = join(tempDir(t), 'state.json')
  const store = createStateStore(file, { debounceMs: 60000 })
  const write = fs.writeFile
  let newer
  t.mock.method(fs, 'writeFile', async (temp, text) => {
    await write(temp, text)
    if (!newer) newer = store.save({ step: 2 })
    else assert.equal(existsSync(file), false)
  })
  const older = store.save({ step: 1 })
  await store.flush()
  assert.deepEqual(readJson(file), { step: 2 })
  await Promise.all([older, newer])
})

test('临时写入失败不破坏原档：autosave 保留待写重试，事务替换失败自动回滚不污染退出落盘', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const store = createStateStore(file, { debounceMs: 5 })
  await store.saveImmediate({ step: 1 })
  const write = fs.writeFile
  t.mock.method(fs, 'writeFile', async (temp) => {
    await write(temp, '{')
    throw Error('磁盘空间不足')
  }, { times: 1 })
  // Transactional saveImmediate fails without mutating latest/dirty or overwriting original on flushSync
  await assert.rejects(store.saveImmediate({ step: 99 }), /磁盘空间不足/)
  assert.deepEqual(readJson(file), { step: 1 })
  assert.deepEqual(store.getLatest(), { step: 1 })
  assert.deepEqual(readdirSync(dir), ['state.json'])
  store.flushSync()
  assert.deepEqual(readJson(file), { step: 1 })

  // Autosave failure keeps pending snapshot in memory so retry/flush succeeds once disk recovers
  t.mock.method(fs, 'writeFile', async (temp) => {
    await write(temp, '{')
    throw Error('临时写入受阻')
  }, { times: 1 })
  await assert.rejects(store.save({ step: 2 }), /临时写入受阻/)
  assert.deepEqual(readJson(file), { step: 1 })
  assert.deepEqual(store.getLatest(), { step: 2 })
  assert.deepEqual(readdirSync(dir), ['state.json'])
  await store.flush()
  assert.deepEqual(readJson(file), { step: 2 })
})

test('语法损坏或根节点类型不符的存档按时间隔离，同秒重名保留所有原文', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 2, 3, 4, 5) })
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const store = createStateStore(file)
  const invalid = ['{', '[]', 'null', '"not an object"', '123']
  for (const [i, value] of invalid.entries()) {
    writeFileSync(file, value)
    const corruptBackup = 'state.json.corrupt-20260102-030405' + (i ? '-' + i : '')
    assert.deepEqual(store.load(), { ...emptyLoad, corruptBackup })
    assert.equal(readFileSync(join(dir, corruptBackup), 'utf8'), value)
    assert.equal(existsSync(file), false)
  }
  assert.equal(readdirSync(dir).length, invalid.length)
})

test('读取错误不隔离、不自动覆盖，用户确认恢复后重新启用保存', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  mkdirSync(file)
  const store = createStateStore(file)
  const result = store.load()
  assert.ok(result.readError)
  assert.deepEqual(result, { ...emptyLoad, readError: result.readError })
  store.flushSync()
  assert.deepEqual(readdirSync(dir), ['state.json'])
  rmdirSync(file)
  writeFileSync(file, '{"step":1}')
  await assert.rejects(store.save({ step: 2 }))
  await store.flush()
  assert.deepEqual(readJson(file), { step: 1 })
  await store.saveImmediate({ step: 3 })
  const restored = store.save({ step: 4 })
  await store.flush()
  await restored
  assert.deepEqual(readJson(file), { step: 4 })
})

const custom = {
  id: 'manual-ab12-34',
  name: '自建任务',
  custom: true,
  maps: ['ground-zero'],
  goals: [{ id: 'g0', name: '寻找钥匙', n: 1, points: [] }],
}
const progress = {
  custom: [custom],
  pins: [custom.id],
  manual: {
    [custom.id]: { status: 'active', at: '2026-01-03 12:34:56', note: '钥匙', ticks: { g0: 1 } },
    abc: { ticks: { g1: 0 } },
  },
  log: { '657315ddab5a49b71f098853': { status: 'done' } },
  layers: { exits: true },
  since: '2026-01-02',
  map: 'ground-zero',
  follow: false,
  locate: { heading: false, trail: true, autoFloor: true },
}

function legacyProgress() {
  const state = structuredClone(progress)
  state.hideout = { levels: { unknown: -1 } }
  state.learned = ['legacy']
  state.manual[custom.id].held = { g0: -1 }
  state.manual.abc.held = 'bad'
  return state
}

test('载入进度时兼容缺省字段，先隔离结构损坏的原文再清理旧字段', (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const store = createStateStore(file)
  for (const patch of [
    { custom: null }, { pins: null }, { layers: [] }, { log: [] }, { manual: null },
    { custom: [{ ...custom, goals: [null] }] }, { manual: { abc: { ticks: { g0: -1 } } } },
    { log: { abc: { status: 'unknown' } } },
  ]) {
    const raw = JSON.stringify({ ...legacyProgress(), ...patch }, null, 2)
    writeFileSync(file, raw)
    const loaded = store.load()
    assert.match(loaded.corruptBackup ?? '', /^state\.json\.corrupt-/)
    assert.equal(loaded.state, null)
    assert.equal(store.getLatest(), null)
    assert.equal(readFileSync(join(dir, loaded.corruptBackup), 'utf8'), raw)
  }
  const partial = { manual: { abc: { note: '保留' } } }
  writeFileSync(file, JSON.stringify(partial))
  assert.deepEqual(store.load(), { ...emptyLoad, state: partial })
})

test('清理旧字段幂等，只修改副本并保留任务进度和地图偏好', () => {
  const original = legacyProgress()
  const clean = sanitizeState(original)
  assert.deepEqual(clean, progress)
  assert.deepEqual(sanitizeState(clean), clean)
  clean.manual.abc.ticks.g1 = 2
  assert.deepEqual(original, legacyProgress())
  for (const value of [null, 1, []]) assert.equal(sanitizeState(value), value)
  assert.deepEqual(sanitizeState({ manual: { a: null, b: { held: 0 } } }), { manual: { a: null, b: {} } })
})

test('存档和备份统一大写任务编号及前置引用，冲突的手动笔记不能静默覆盖', async (t) => {
  const file = join(tempDir(t), 'state.json')
  const id = '657315ddab5a49b71f098853'
  const upper = id.toUpperCase()
  const original = structuredClone(progress)
  original.manual[upper] = { note: '原始记录' }
  original.log = { [upper]: { status: 'done' } }
  original.pins.push(upper, id)
  original.custom[0].needs = [upper]
  const expected = structuredClone(progress)
  expected.manual[id] = { note: '原始记录' }
  expected.pins.push(id)
  expected.custom[0].needs = [id]
  writeFileSync(file, JSON.stringify(original))
  const store = createStateStore(file)
  assert.deepEqual(store.load().state, expected)
  assert.deepEqual(validateBackupPayload(formatBackupPayload(original), { mapKeys: maps }), expected)
  await store.saveImmediate(original)
  assert.deepEqual(JSON.parse(readFileSync(file)), expected)
  assert.deepEqual(original.custom[0].needs, [upper])
  original.manual[id] = { note: '另一份记录' }
  await assert.rejects(store.saveImmediate(original))
  assert.deepEqual(createStateStore(file).load().state, expected)
})

test('旧版混用大小写的重复日志按时间合并，顺序与缺失时间不影响存档及备份恢复', async (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'state.json')
  const id = '657315ddab5a49b71f098853'
  const upper = id.toUpperCase()
  const active = { status: 'active', stamp: '2026-01-02 08:10:11.007' }
  const done = { status: 'done', stamp: '2026-01-02 08:10:12.001' }
  const expected = { ...progress, log: { [id]: done } }
  for (const log of [
    { [upper]: active, [id]: done },
    { [id]: active, [upper]: done },
    { [upper]: done, [id]: active },
    { [id]: done, [upper]: { status: 'idle' } },
    { [id]: { status: 'idle' }, [upper]: done },
  ]) {
    const state = { ...progress, log }
    writeFileSync(file, JSON.stringify(state))
    const store = createStateStore(file)
    const loaded = store.load()
    assert.equal(loaded.corruptBackup, null)
    assert.deepEqual(loaded.state, expected)
    assert.deepEqual(validateBackupPayload({ format: 1, state }, { mapKeys: maps }), expected)
    await store.saveImmediate(state)
    assert.deepEqual(JSON.parse(readFileSync(file)), expected)
    assert.equal(Object.keys(state.log).length, 2)
  }
})

test('损坏的自动保存和立即保存不会替换上次进度，部分旧档补齐后可用 format 1 往返', async (t) => {
  const file = join(tempDir(t), 'state.json')
  const partial = { manual: { abc: { note: '保留这段笔记' } } }
  writeFileSync(file, JSON.stringify(partial))
  const store = createStateStore(file, { debounceMs: 1 })
  const state = { ...progress, ...store.load().state }
  await store.save(state)
  const before = readFileSync(file)
  await assert.rejects(store.save({ ...state, pins: null }))
  await assert.rejects(store.saveImmediate({ ...state, custom: null }))
  store.flushSync()
  assert.deepEqual(store.getLatest(), state)
  assert.deepEqual(readFileSync(file), before)
  const payload = formatBackupPayload(store.getLatest())
  const imported = validateBackupPayload(JSON.parse(JSON.stringify(payload)), { mapKeys: maps })
  await store.saveImmediate(imported)
  assert.deepEqual(createStateStore(file).load().state, state)
})

test('加载旧存档时清理并写回，即使只有一个值为空的旧字段也要清理，干净存档不写回', (t) => {
  const file = join(tempDir(t), 'state.json')
  const store = createStateStore(file)
  for (const state of [legacyProgress(), { hideout: null }, { learned: false }, { manual: { abc: { held: null } } }]) {
    writeFileSync(file, JSON.stringify(state))
    const expected = sanitizeState(state)
    assert.deepEqual(store.load(), { ...emptyLoad, state: expected })
    assert.deepEqual(readJson(file), expected)
  }
  const cleanText = JSON.stringify(progress, null, 2)
  writeFileSync(file, cleanText)
  assert.deepEqual(store.load().state, progress)
  assert.equal(readFileSync(file, 'utf8'), cleanText)
})

test('旧存档无法写回时仍可读取清理后的进度，不会误隔离原件', (t) => {
  const file = join(tempDir(t), 'state.json')
  writeFileSync(file, JSON.stringify(legacyProgress()))
  mkdirSync(file + '.part')
  assert.deepEqual(createStateStore(file).load(), { ...emptyLoad, state: progress })
  assert.deepEqual(readJson(file), legacyProgress())
})

test('自动保存、立即保存与退出同步写入均清理旧字段，内存快照和磁盘一致', async (t) => {
  const file = join(tempDir(t), 'state.json')
  const store = createStateStore(file, { debounceMs: 5 })
  for (const mode of ['save', 'saveImmediate', 'flushSync']) {
    const state = { ...legacyProgress(), mode }
    const expected = { ...progress, mode }
    if (mode === 'flushSync') {
      const pending = store.save(state)
      assert.deepEqual(store.load().state, expected)
      store.flushSync()
      await pending
    } else await store[mode](state)
    assert.deepEqual(store.getLatest(), expected)
    assert.deepEqual(readJson(file), expected)
  }
})

test('首次迁移仅复制已知文件，最后清理并写入进度，旧目录原样保留', (t) => {
  const appDataDir = tempDir(t)
  const from = join(appDataDir, 'TarkovPvEGuide')
  const to = join(appDataDir, 'Tarkov-Guide')
  mkdirSync(from)
  const original = {
    'window.json': '{"alwaysOnTop":true}',
    'screenshots.txt': '截图目录',
    'prices.json': '{"price":1}',
    'tasks.json': '{"tasks":[]}',
    'state.json': JSON.stringify(legacyProgress(), null, 2),
    'other.txt': '保留',
  }
  for (const [name, content] of Object.entries(original)) writeFileSync(join(from, name), content)
  const files = ['window.json', 'screenshots.txt', 'prices.json', 'tasks.json', 'state.json']
  const result = migrateLegacyDataDir({ targetDir: to, appDataDir, source: 'appdata' })
  assert.deepEqual(result, { migrated: true, from, to, files })
  assert.deepEqual(readdirSync(to).sort(), files.toSorted())
  assert.deepEqual(readJson(join(to, 'state.json')), progress)
  assert.deepEqual(readdirSync(from).sort(), Object.keys(original).sort())
  for (const [name, content] of Object.entries(original)) {
    assert.equal(readFileSync(join(from, name), 'utf8'), content)
    if (name !== 'state.json' && files.includes(name)) assert.equal(readFileSync(join(to, name), 'utf8'), content)
  }
})

test('跳过指定目录、已有进度、同目录、无效来源和无可迁移文件的目录', (t) => {
  const root = tempDir(t)
  const targetDir = join(root, 'data')
  const legacyDir = join(root, 'old')
  const migrate = (options) => migrateLegacyDataDir({ legacyDir, targetDir, ...options })
  assert.equal(migrate().migrated, false)
  mkdirSync(legacyDir)
  mkdirSync(join(legacyDir, 'tasks.json'))
  const windowFile = join(legacyDir, 'window.json')
  assert.equal(migrate().migrated, false)
  writeFileSync(windowFile, '{}')
  assert.equal(migrate({ legacyDir: windowFile }).migrated, false)
  assert.equal(migrate({ targetDir: legacyDir }).migrated, false)
  assert.equal(migrate({ source: 'override' }).migrated, false)
  assert.equal(existsSync(targetDir), false)
  mkdirSync(targetDir)
  writeFileSync(join(targetDir, 'state.json'), '原进度')
  assert.equal(migrate().migrated, false)
  assert.deepEqual(readdirSync(targetDir), ['state.json'])
  assert.equal(readFileSync(join(targetDir, 'state.json'), 'utf8'), '原进度')
})

test('迁移中断后可续传，不覆盖已存在的文件', (t) => {
  const root = tempDir(t)
  const targetDir = join(root, 'data')
  const legacyDir = join(root, 'old')
  const options = { legacyDir, targetDir, source: 'portable' }
  mkdirSync(legacyDir)
  mkdirSync(targetDir)
  writeFileSync(join(legacyDir, 'window.json'), '{}')
  writeFileSync(join(legacyDir, 'tasks.json'), '[]')
  writeFileSync(join(legacyDir, 'state.json'), JSON.stringify(legacyProgress()))
  const blocked = join(targetDir, 'tasks.json.part')
  mkdirSync(blocked)
  assert.throws(() => migrateLegacyDataDir(options))
  assert.equal(existsSync(join(targetDir, 'state.json')), false)
  assert.deepEqual(readJson(join(targetDir, 'window.json')), {})
  writeFileSync(join(targetDir, 'window.json'), '新设置')
  rmdirSync(blocked)
  assert.deepEqual(migrateLegacyDataDir(options).files, ['tasks.json', 'state.json'])
  assert.equal(readFileSync(join(targetDir, 'window.json'), 'utf8'), '新设置')
  assert.deepEqual(readJson(join(targetDir, 'state.json')), progress)
})

test('语法或结构损坏的旧存档逐字节复制，仅在新目录隔离', (t) => {
  for (const bytes of [
    Buffer.from([0x7b, 0xff]), Buffer.from(' [1] '), Buffer.from('null'),
    Buffer.from(' { "hideout": {}, "custom": null } '),
  ]) {
    const legacyDir = tempDir(t)
    const targetDir = tempDir(t)
    const sourceFile = join(legacyDir, 'state.json')
    const file = join(targetDir, 'state.json')
    writeFileSync(sourceFile, bytes)
    assert.deepEqual(migrateLegacyDataDir({ legacyDir, targetDir }).files, ['state.json'])
    assert.deepEqual(readFileSync(file), bytes)
    const { corruptBackup } = createStateStore(file).load()
    assert.match(corruptBackup, /^state[.]json[.]corrupt-/)
    assert.deepEqual(readFileSync(join(targetDir, corruptBackup)), bytes)
    assert.deepEqual(readFileSync(sourceFile), bytes)
  }
})

test('第 1 版备份导入导出清理旧字段，接受三种地图索引，仅导入有效布尔定位偏好', () => {
  const legacy = legacyProgress()
  const payload = formatBackupPayload(legacy)
  assert.deepEqual(payload, { format: 1, state: progress })
  assert.notEqual(payload.state.manual, legacy.manual)
  for (const mapKeys of [maps, Object.keys(maps), new Set(Object.keys(maps))]) {
    const state = validateBackupPayload({ format: 1, state: legacy }, { mapKeys })
    assert.deepEqual(state, progress)
    state.custom[0].goals[0].name = '不影响原件'
    assert.deepEqual(legacy, legacyProgress())
    assert.deepEqual(validateBackupPayload(payload, { mapKeys }), progress)
  }
  legacy.locate = { ...legacy.locate, autoFloor: 1, unknown: true }
  assert.deepEqual(validateBackupPayload({ format: 1, state: legacy }, { mapKeys: maps }).locate,
    { heading: false, trail: true })
})

test('第 1 版备份拒绝损坏结构、非法任务编号和状态、未知地图与无效进度', () => {
  const options = { mapKeys: maps }
  const invalid = (payload) => assert.throws(() => validateBackupPayload(payload, options), { message: '备份无效' })
  for (const data of [null, {}, { format: 2, state: progress }, { format: 1, state: [] }]) invalid(data)
  for (const patch of [
    { pins: {} }, { pins: ['bad-pin-id!'] }, { manual: [] }, { layers: null }, { layers: { exits: 'yes' } },
    { log: 'x' }, { custom: null }, { since: 1234567890 }, { since: 'not-a-date' },
    { map: 'nonexistent-map' }, { follow: 'yes' },
    { manual: { 'bad-id': {} } }, { log: { abc: { status: 'finished' } } },
    { log: { '657315ddab5a49b71f098853': { status: 'done', stamp: 12345 } } },
    { manual: { [custom.id]: { status: 'other' } } },
    { manual: { [custom.id]: { status: 'active', at: 12345 } } },
    { manual: { [custom.id]: { status: 'active', note: 999 } } },
    { manual: { [custom.id]: { status: 'active', ticks: { g0: -1 } } } },
    { manual: { [custom.id]: { status: 'active', ticks: { g0: '<img onerror=1>' } } } },
    { manual: { [custom.id]: { ticks: [] } } },
    { manual: { [custom.id]: { ticks: { g0: 1.5 } } } },
  ]) invalid(formatBackupPayload({ ...progress, ...patch }))
  for (const patch of [
    { id: 'abc' }, { custom: false }, { custom: 'true' }, { name: 42 }, { maps: ['constructor'] }, { maps: 'woods' },
    { needs: '657315ddab5a49b71f098853' }, { needs: ['bad!id'] },
    { goals: [{ n: 2, points: [] }] }, { goals: [{ n: 1, points: [[0]] }] }, { goals: [null] },
  ]) invalid(formatBackupPayload({ ...progress, custom: [{ ...custom, ...patch }] }))
})

const primary = { workArea: { x: 0, y: 40, width: 1920, height: 1040 } }
const secondary = { workArea: { x: -1600, y: -100, width: 1600, height: 900 } }

test('副屏负坐标保留，跨屏选最大交集，移除副屏后回到主屏工作区中心', () => {
  const saved = { x: -1500, y: -50, width: 800, height: 600 }
  assert.deepEqual(clampWindowBounds(saved, [primary, secondary], primary), saved)
  const crossing = { ...saved, x: -510, y: 60 }
  assert.deepEqual(clampWindowBounds(crossing, [primary, secondary], primary), { ...crossing, x: -800 })
  assert.deepEqual(clampWindowBounds(saved, [primary], primary), { ...saved, x: 560, y: 260 })
  assert.deepEqual(clampWindowBounds(null, [primary]), { x: 280, y: 130, width: 1360, height: 860 })
})

test('工作区限制尺寸和标题栏，至少重合 120×80，正确处理八像素标题栏容差', () => {
  const restore = (x, y) => clampWindowBounds({ x, y, width: 800, height: 600 }, [primary])
  assert.deepEqual(restore(1800, 1000), { x: 1120, y: 480, width: 800, height: 600 })
  const centered = { x: 560, y: 260, width: 800, height: 600 }
  assert.deepEqual(restore(1801, 1000), centered)
  assert.deepEqual(restore(1800, 1001), centered)
  assert.deepEqual(restore(0, 31), centered)
  assert.deepEqual(restore(0, 32), { ...centered, x: 0, y: 40 })
  const oversized = { x: 50, y: 60, width: 4000, height: 2500 }
  assert.deepEqual(clampWindowBounds(oversized, [primary]), primary.workArea)
  assert.deepEqual(clampWindowBounds({}, [], null, { width: 900, height: 640 }), {
    x: 0, y: 0, width: 900, height: 640,
  })
})

test('全局快捷键按固定顺序归一化，只有功能键可单独使用', () => {
  for (const [input, expected] of [
    [' option + m ', 'Alt+M'], ['Shift+Control+g', 'Ctrl+Shift+G'],
    ['win+shift+option+CmdOrCtrl+0', 'Ctrl+Alt+Shift+Super+0'],
    ['Meta+PageDown', 'Super+PageDown'], ['CommandOrControl+left', 'Ctrl+Left'],
    ['f1', 'F1'], ['F9', 'F9'], ['Alt+f24', 'Alt+F24'], ['F24', 'F24'],
  ]) assert.equal(normalizeAccelerator(input), expected)
  for (const key of ['Space', 'Home', 'Tab', 'Insert', 'End', 'PageUp', 'Up', 'Right', 'Down', 'Delete',
    ..."`-=[]\\;',./"]) assert.equal(normalizeAccelerator('Alt+' + key), 'Alt+' + key)
  for (const value of [null, 1, '', 'M', 'Space', '5', 'F0', 'F25', 'Alt', 'Alt+', 'Alt++M',
    'Ctrl+Control+G', 'Alt+G+H', 'Alt+Escape', 'Foo+F1', 'Alt+鼠标'])
    assert.equal(normalizeAccelerator(value), null)
})

test('窗口偏好仅写入已知有效字段，重启保留，损坏后使用默认设置', (t) => {
  const dir = tempDir(t)
  const file = join(dir, 'window.json')
  const store = createWindowStateStore(file)
  assert.deepEqual(store.load(), DEFAULT_WINDOW_PREFS)
  const bounds = { x: -800, y: 80, width: 720, height: 690 }
  const next = store.update({ bounds, maximized: true, alwaysOnTop: true, hotkey: 'option+f9', unknown: true })
  next.bounds.x = 0
  const result = store.update({ closeToTray: true, hotkeyEnabled: false, hotkey: 'G', maximized: 'no' })
  assert.deepEqual(result, {
    ...DEFAULT_WINDOW_PREFS, bounds, maximized: true, alwaysOnTop: true, closeToTray: true,
    hotkeyEnabled: false, hotkey: 'Alt+F9',
  })
  assert.deepEqual(createWindowStateStore(file).load(), result)
  assert.deepEqual(readJson(file), result)
  assert.deepEqual(readdirSync(dir), ['window.json'])
  for (const invalid of ['{', 'null', '{"bounds":{"width":-1},"hotkey":"Z","maximized":"1"}']) {
    writeFileSync(file, invalid)
    assert.deepEqual(store.load(), DEFAULT_WINDOW_PREFS)
  }
})

test('overlay preferences preserve legacy settings, clamp dimensions and opacity, and normalize hotkeys', (t) => {
  const file = join(tempDir(t), 'window.json')
  writeFileSync(file, JSON.stringify({ bounds: { width: 900, height: 700 }, hotkey: 'Alt+M' }))
  const store = createWindowStateStore(file)
  const loaded = store.load()
  assert.deepEqual(loaded.overlayBounds, { width: 460, height: 380 })
  assert.equal(loaded.overlayOpacity, 0.9)
  const changed = store.update({
    overlayBounds: { x: -120, y: 80, width: 100, height: 200 }, overlayOpacity: 0.876,
    overlayClickThrough: true, overlayFollowRaid: false, overlayHotkeyEnabled: false,
    overlayHotkey: 'option+n', overlayLockHotkey: 'control+shift+l',
  })
  assert.deepEqual(changed.overlayBounds, { x: -120, y: 80, width: 260, height: 220 })
  assert.equal(changed.overlayOpacity, 0.88)
  assert.equal(changed.overlayClickThrough, true)
  assert.equal(Object.hasOwn(changed, 'overlayFollowRaid'), false)
  assert.equal(changed.overlayHotkeyEnabled, false)
  assert.equal(changed.overlayHotkey, 'Alt+N')
  assert.equal(changed.overlayLockHotkey, 'Ctrl+Shift+L')
  assert.equal(clampOverlayOpacity(-3), 0.5)
  assert.equal(clampOverlayOpacity(2), 1)
  assert.equal(clampOverlayOpacity(Infinity), 0.9)
  assert.deepEqual(createWindowStateStore(file).load(), changed)
})

test('旧窗口设置默认自动刷新任务日志与报价、关闭任务目录自动更新，各偏好只接受布尔值', (t) => {
  const file = join(tempDir(t), 'window.json')
  const store = createWindowStateStore(file)
  const defaults = { taskLogAutoRefresh: true, taskCatalogAutoUpdate: false, priceAutoRefresh: true }
  const changed = { taskLogAutoRefresh: false, taskCatalogAutoUpdate: true, priceAutoRefresh: false }
  for (const invalid of [{}, { taskLogAutoRefresh: 0, taskCatalogAutoUpdate: 'true', priceAutoRefresh: 'false' }]) {
    writeFileSync(file, JSON.stringify({ alwaysOnTop: true, ...invalid }))
    assert.deepEqual(store.load(), { ...DEFAULT_WINDOW_PREFS, alwaysOnTop: true, ...defaults })
  }
  store.update({ taskLogAutoRefresh: false })
  store.update({ taskCatalogAutoUpdate: true })
  store.update({ priceAutoRefresh: false })
  const expected = { ...DEFAULT_WINDOW_PREFS, alwaysOnTop: true, ...changed }
  assert.deepEqual(store.update({ taskLogAutoRefresh: 'true', taskCatalogAutoUpdate: null }), expected)
  assert.deepEqual(store.update({ priceAutoRefresh: 1 }), expected)
  assert.deepEqual(createWindowStateStore(file).load(), expected)
})

test('语义版本识别 v 前缀和预发布，忽略构建元数据并拒绝歧义版本', () => {
  assert.deepEqual(parseSemver('v1.10.3-rc.12+build.004'), {
    major: 1, minor: 10, patch: 3, prerelease: ['rc', '12'],
  })
  assert.deepEqual(parseSemver('0.0.0'), { major: 0, minor: 0, patch: 0, prerelease: [] })
  for (const invalid of [null, 100, '', 'v1.2', 'release-1.2.3', '1.2.3.4', '1.2.03', '01.2.3',
    'v1.0.0-beta.01', '1.0.0-x..y', '1.0.0-a_b', '1.0.0+', '1.0.0-']) {
    assert.equal(parseSemver(invalid), null)
  }
  const ordered = [
    '0.99.99', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta',
    '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.9.0', 'v1.10.0',
  ]
  for (let i = 1; i < ordered.length; i++) {
    assert.equal(compareSemver(ordered[i - 1], ordered[i]), -1)
    assert.equal(compareSemver(parseSemver(ordered[i]), parseSemver(ordered[i - 1])), 1)
  }
  assert.equal(compareSemver('v1.2.3+20261221', '1.2.3+10'), 0)
  assert.equal(compareSemver('1.0.0-9007199254740992', '1.0.0-9007199254740993'), -1)
})

test('悬浮地图只接收坐标、有效目录编号和有长度限制的纯文本', () => {
  const point = { map: 'woods', at: [1, 2] }
  const linked = { ...point, taskId: 'a'.repeat(24), goalId: 'b'.repeat(24), alt: 3.2 }
  assert.deepEqual(sanitizeOverlayContext({ quests: [{
    ...linked, url: 'https://example.org', note: 'private', images: ['x'], walkthrough: {},
  }] }).quests, [linked])
  const quests = [
    { ...point, title: '甲'.repeat(129), info: '乙'.repeat(513), taskId: 1, note: 'private', action: 'url' },
    { ...point, title: { name: 'private' }, info: ['private'] },
    { ...point, at: [1, Infinity] },
  ]
  assert.deepEqual(sanitizeOverlayContext({ quests }).quests, [
    { ...point, title: '甲'.repeat(128), info: '乙'.repeat(512) }, point,
  ])
  assert.equal(sanitizeOverlayContext({ quests: [{ ...point, info: 'x'.repeat(250000) }] }), null)
})

test('悬浮窗在负坐标工作区的四边和四角拖动时固定对边，限制最小尺寸', () => {
  const area = { x: -1600, y: -200, width: 1600, height: 900 }
  const host = { x: -820, y: 50, width: 460, height: 380 }
  for (const edge of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']) {
    const resized = resizeOverlay(host, edge, 50, 40, area)
    assert.equal(resized.x, host.x + (edge.includes('w') ? 50 : 0))
    assert.equal(resized.y, host.y + (edge.includes('n') ? 40 : 0))
    assert.equal(resized.x + resized.width, host.x + host.width + (edge.includes('e') ? 50 : 0))
    assert.equal(resized.y + resized.height, host.y + host.height + (edge.includes('s') ? 40 : 0))
  }
  assert.deepEqual(resizeOverlay(host, 'nw', 900, 900, area), { x: -620, y: 210, width: 260, height: 220 })
  assert.deepEqual(resizeOverlay(host, 'se', 900, 900, area), { ...host, width: 820, height: 650 })
  assert.deepEqual(fitOverlay({ ...host, x: 100, y: -800 }, area), { ...host, x: -460, y: -200 })
})

test('详情窗优先左右换边，空间不足时上下停靠，始终留在当前工作区', () => {
  const area = { x: -1200, y: 100, width: 1200, height: 900 }
  const host = { x: -1200, y: 100, width: 400, height: 380 }
  const right = detailBounds(host, area, 0)
  assert.equal(right.x, -792)
  assert.equal(right.y, 100)
  const rich = detailBounds(host, area, 0, { gallery: {}, walkthrough: {} })
  assert.equal(rich.x, right.x)
  assert.ok(rich.width > right.width && rich.height > right.height)
  assert.ok(rich.x + rich.width <= 0 && rich.y + rich.height <= area.y + area.height)
  const left = detailBounds({ ...host, x: -400, y: 620 }, area, 380)
  assert.equal(left.x + left.width, -408)
  assert.equal(left.y + left.height, 1000)
  const wide = { ...host, width: 1200 }
  assert.equal(detailBounds(wide, area, 30).y, 488)
  const above = detailBounds({ ...wide, y: 620 }, area, 30)
  assert.equal(above.y + above.height, 612)
  for (const bounds of [area, { ...area, width: 940 }, { ...area, height: 760 }]) {
    const panel = detailBounds(bounds, area, 800)
    assert.ok(panel.x >= area.x && panel.x + panel.width <= 0 && panel.y >= 100 && panel.y + panel.height <= 1000)
    if (bounds.width < 1200) assert.ok(panel.x >= bounds.x + bounds.width)
    if (bounds.height < 900) assert.ok(panel.y >= bounds.y + bounds.height)
  }
})

test('renderer roles and IPC trust require the expected main frame and role-specific URL', () => {
  assert.equal(resolveRendererRole('app://guide/'), 'main')
  assert.equal(resolveRendererRole('app://guide/index.html?x=1'), 'main')
  assert.equal(resolveRendererRole('app://guide/overlay.html#map'), 'overlay')
  const detail = { url: 'app://guide/overlay-detail.html' }
  assert.equal(resolveRendererRole(detail.url), 'overlay-detail')
  assert.equal(resolveRendererRole(detail.url + '?url=https://example.com'), null)
  for (const role of ['overlay', 'main']) {
    assert.equal(isTrustedIpcSender({ senderFrame: detail, expectedFrame: detail, role }), false)
  }
  for (const url of ['app://guide/app.js', 'app://guide/other.html', 'https://guide/']) assert.equal(resolveRendererRole(url), null)
  assert.equal(isTrustedWindowUrl('app://guide/index.html', 'main'), true)
  assert.equal(isTrustedWindowUrl('app://guide/overlay.html', 'main'), false)
  assert.equal(isTrustedWindowUrl('app://guide/overlay.html', 'overlay'), true)
  const frame = { url: 'app://guide/overlay.html' }
  assert.equal(isTrustedIpcSender({ senderFrame: frame, expectedFrame: frame, role: 'overlay' }), true)
  assert.equal(isTrustedIpcSender({ senderFrame: frame, expectedFrame: { url: frame.url }, role: 'overlay' }), false)
  assert.equal(isTrustedIpcSender({ senderFrame: frame, expectedFrame: frame, role: 'main' }), false)
  assert.equal(isTrustedIpcSender({ senderFrame: null, expectedFrame: frame, role: 'overlay' }), false)
})

const releaseUrl = 'https://github.com/CertainBy/Tarkov-Guide/releases/tag/v0.2.0'
const currentVersion = 'v0.1.0'
const release = (tag_name, html_url = releaseUrl) => async () => Response.json({ tag_name, html_url })

test('手动检查 GitHub 最新版本，区分可更新、已是最新、暂无正式发布', async () => {
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/CertainBy/Tarkov-Guide/releases/latest')
    assert.equal(options.headers['User-Agent'], 'Tarkov-Guide')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json({ tag_name: 'v0.2.0', html_url: releaseUrl })
  }
  const available = { status: 'update-available', version: '0.2.0', url: releaseUrl, error: '' }
  assert.deepEqual(await checkForUpdate({ currentVersion, request }), available)
  for (const v of ['0.2.0', 'v0.3.0-beta.1']) {
    assert.deepEqual(await checkForUpdate({ currentVersion: v, request }), { ...available, status: 'up-to-date' })
  }
  const missing = await checkForUpdate({ currentVersion, request: async () => new Response(null, { status: 404 }) })
  assert.deepEqual(missing, { status: 'no-release', version: '', url: '', error: '' })
  const repo = 'example/guide'
  const url = 'https://github.com/example/guide/releases/tag/v1.0.0'
  assert.deepEqual(await checkForUpdate({ currentVersion, repo, request: release('v1.0.0', url) }), {
    ...available, version: '1.0.0', url,
  })
})

test('网络异常、无效响应和伪造的发布地址都不展示下载链接', async () => {
  const invalidLinks = [
    null, '', 'http://github.com/CertainBy/Tarkov-Guide/releases/tag/v1.0.0',
    'https://github.com.evil.invalid/CertainBy/Tarkov-Guide/releases/tag/x',
    'https://fake@github.com/CertainBy/Tarkov-Guide/releases/tag/x',
    'https://github.com:8888/CertainBy/Tarkov-Guide/releases/tag/x',
    'https://github.com/CertainBy/Tarkov-Guide/releases/../issues/2',
    'https://github.com/CertainBy/Tarkov-Guide/releases-other/x',
    'https://github.com/Other/Tarkov-Guide/releases/tag/x',
  ]
  for (const request of [
    async () => { throw Error('offline') },
    async () => new Response(null, { status: 429 }),
    async () => new Response('{'),
    release('latest'),
    ...invalidLinks.map((url) => release('v1.0.0', url)),
  ]) {
    const result = await checkForUpdate({ currentVersion, request })
    assert.match(result.error, /[\u4e00-\u9fff]/)
    assert.deepEqual(result, { status: 'error', version: '', url: '', error: result.error })
  }
})

test('app 同源页面、ES 模块、地图与许可文件解析到 web 根目录，返回正确 MIME 和 CSP', () => {
  const root = resolve('web')
  assert.deepEqual(resolveAssetPath('app://guide/', root), {
    filePath: join(root, 'index.html'), mimeType: 'text/html; charset=utf-8',
  })
  for (const [file, mimeType] of [
    ['app.js', 'text/javascript; charset=utf-8'],
    ['reference-view.js', 'text/javascript; charset=utf-8'],
    ['reference-previews.json', 'application/json; charset=utf-8'],
    ['style.css', 'text/css; charset=utf-8'],
    ['maps/ground-zero.svg', 'image/svg+xml'],
    ['maps/deck01.webp', 'image/webp'],
    ['tarkov-dev.txt', 'text/plain; charset=utf-8'],
  ]) {
    const url = 'app://guide/' + file + '?v=1#top'
    assert.equal(isTrustedRendererUrl(url), true)
    assert.deepEqual(resolveAssetPath(url, root), { filePath: join(root, file), mimeType })
  }
  assert.equal(MIME_TYPES['.js'], 'text/javascript; charset=utf-8')
  assert.match(CSP_HEADER, /default-src 'self'/)
  assert.match(CSP_HEADER, /img-src 'self' blob: data:/)
  assert.match(CSP_HEADER, /frame-ancestors 'none'/)
  assert.doesNotMatch(CSP_HEADER, /unsafe-eval/)
})

test('物品图标仅接受同源、单层、精确 ID 的 WEBP 路径，CSP 不增加外部来源', () => {
  const id = '57347ca924597744596b4e71'
  const path = '/icons/' + id + '.webp'
  assert.deepEqual(resolveIconRequest('app://guide' + path), { id, mimeType: 'image/webp' })
  assert.equal(resolveAssetPath('app://guide' + path, resolve('web')), null)
  for (const origin of ['https://guide', 'app://other', 'app://user@guide', 'app://guide:80', 'file://guide']) {
    assert.equal(resolveIconRequest(origin + path), null)
  }
  for (const name of [id + '.png', id + '.webp/extra', id.toUpperCase() + '.webp', id.slice(1) + '.webp',
    'z' + id + '.webp', '../icons/' + id + '.webp', '%2e%2e/icons/' + id + '.webp', '..%2f' + id + '.webp',
    '..%5c' + id + '.webp', 'x\\' + id + '.webp', id + '.webp%00']) {
    assert.equal(resolveIconRequest('app://guide/icons/' + name), null, name)
  }
  assert.equal(CSP_HEADER,
    "default-src 'self'; img-src 'self' blob: data: https://static.wikia.nocookie.net; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  for (const url of [
    'https://static.wikia.nocookie.net/escapefromtarkov/images/a/ab/Scene.jpg',
  ]) assert.equal(isAllowedRemoteGuideUrl(url), true)
  for (const url of [null, 'http://static.wikia.nocookie.net/a.jpg', 'https://evil.example/a.jpg',
    'https://user:pass@static.wikia.nocookie.net/a.jpg', 'https://static.wikia.nocookie.net/',
    'https://static.wikia.nocookie.net:443/a.jpg', 'https://static.wikia.nocookie.net:444/a.jpg',
    'https://static.wikia.nocookie.net/a\\b.jpg', 'https://static.wikia.nocookie.net/a.jpg\n',
    'https://static.wikia.nocookie.net/a.jpg\u0085']) assert.equal(isAllowedRemoteGuideUrl(url), false)
})

test('onlineTaskGuides defaults to disabled and persists boolean updates', (t) => {
  const file = join(tempDir(t), 'window.json')
  const store = createWindowStateStore(file)
  assert.equal(store.load().onlineTaskGuides, false)
  assert.equal(store.update({ onlineTaskGuides: true }).onlineTaskGuides, true)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).onlineTaskGuides, true)
  assert.equal(createWindowStateStore(file).load().onlineTaskGuides, true)
})

test('攻略协议只解析同源索引和零到一层子目录中的小写 WebP 路径', () => {
  const base = 'app://guide/task-guides/'
  const dataTaskGuidesDir = resolve('data/task-guides')
  const webTaskGuidesDir = resolve('web/task-guides')
  const roots = { dataTaskGuidesDir, webTaskGuidesDir }
  assert.deepEqual(resolveTaskGuideRequest(base + 'index.json'), {
    kind: 'index', relativePath: 'index.json', mimeType: 'application/json; charset=utf-8',
  })
  for (const relativePath of ['0.webp', 'ground-zero/door_1-02.webp']) {
    const url = base + relativePath
    const req = { kind: 'image', relativePath, mimeType: 'image/webp' }
    assert.deepEqual(resolveTaskGuideRequest(url), req)
    assert.deepEqual(resolveTaskGuidePaths(url, roots), {
      ...req, overridePath: join(dataTaskGuidesDir, relativePath), bundlePath: join(webTaskGuidesDir, relativePath),
    })
    assert.equal(resolveTaskGuidePaths(url, { webTaskGuidesDir }).overridePath, null)
    assert.equal(resolveTaskGuidePaths(url, { dataTaskGuidesDir }).bundlePath, null)
    assert.equal(resolveAssetPath(url, resolve('web')), null)
  }
  for (const url of [
    null, 'app://guide/a.webp', 'app://guide/../task-guides/index.json',
    ...['https://guide', 'app://other', 'app://u@guide', 'app://guide:90', 'app://guide@other',
      'file://guide'].map((origin) => origin + '/task-guides/a.webp'),
    ...['', 'other.json', 'dir/index.json', '/a.webp', 'a/b/c.webp', '.webp', 'A.webp', 'a.WEBP',
      'a.png', '_dir/a.webp', 'x/-a.webp', './a.webp', 'x/../a.webp', '../index.json', 'a\\b.webp',
      '%2E./a.webp', 'x%2fa.webp', 'x%5ca.webp', 'a.webp%00', '%61.webp', 'c:/a.webp',
      'x//a.webp', 'x%252fa.webp', 'a.webp/extra'].map((path) => base + path),
  ]) {
    assert.equal(resolveTaskGuideRequest(url), null, String(url))
    assert.equal(resolveTaskGuidePaths(url, roots), null, String(url))
  }
})

test('攻略按文件优先读取本地覆写，仅在路径不存在时回退内置，404 仍保留安全响应头', async (t) => {
  const root = tempDir(t)
  const dataTaskGuidesDir = join(root, 'data')
  const webTaskGuidesDir = join(root, 'web')
  const paths = resolveTaskGuidePaths('app://guide/task-guides/index.json', { dataTaskGuidesDir, webTaskGuidesDir })
  async function check(status, body) {
    const res = await taskGuideResponse(paths)
    assert.equal(res.status, status)
    assert.equal(await res.text(), body)
    assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8')
    assert.equal(res.headers.get('Content-Security-Policy'), CSP_HEADER)
    assert.equal(res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin')
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(res.headers.get('Cache-Control'), 'no-cache')
  }
  await check(404, '')
  mkdirSync(webTaskGuidesDir)
  writeFileSync(paths.bundlePath, '内置')
  await check(200, '内置')
  writeFileSync(dataTaskGuidesDir, '非目录')
  await check(200, '内置')
  rmSync(dataTaskGuidesDir)
  mkdirSync(dataTaskGuidesDir)
  writeFileSync(paths.overridePath, '本地')
  await check(200, '本地')
  rmSync(paths.overridePath)
  mkdirSync(paths.overridePath)
  await check(404, '')
})

test('拒绝伪造来源、路径穿越、编码分隔符以及非白名单静态资源', () => {
  const root = resolve('web')
  for (const invalid of [
    null, 'app:', 'not a url', 'file:///guide/app.js', 'https://guide/app.js', 'app://other/app.js',
    'app://guide.example/app.js', 'app://guide:1234/app.js', 'app://user:pw@guide/app.js',
    'app://guide@other/app.js', 'app://guide/../app.js', 'app://guide/maps/../app.js',
    'app://guide/maps/%2e%2e/app.js', 'app://guide/%2E./app.js', 'app://guide/..%2fapp.js',
    'app://guide/maps%5c..%5capp.js', 'app://guide/maps\\..\\app.js', 'app://guide/app.js%00',
  ]) {
    assert.equal(resolveAssetPath(invalid, root), null, String(invalid))
    assert.equal(isTrustedRendererUrl(invalid), false, String(invalid))
  }
  for (const path of ['/app.js', 'maps/nested/deck01.webp', 'data/state.json', 'main.mjs',
    'preload.cjs', '.env', 'app.min.js', 'C:/app.js', 'app.JS', 'icon.ico']) {
    assert.equal(resolveAssetPath('app://guide/' + path, root), null, path)
  }
  assert.equal(isTrustedRendererUrl('app://guide/'), true)
  assert.equal(isTrustedRendererUrl('app://guide/index.html#panel'), true)
})

test('外部链接仅允许无凭据且主机名非空的 HTTPS 地址', () => {
  for (const url of [releaseUrl, 'https://tarkov.dev/items', 'https://example.org:8443/a?x=1#ref']) {
    assert.equal(isAllowedExternalUrl(url), true)
  }
  for (const url of [undefined, {}, 'https://', 'https:///path', 'https://user:pass@example.com',
    'https://user@example.com', 'app://guide/', 'file:///C:/data', 'http://example.org',
    'javascript:alert(0)', 'data:text/plain,hello', '//example.org', 'https://example.org\n.test']) {
    assert.equal(isAllowedExternalUrl(url), false, String(url))
  }
})
