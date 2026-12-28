import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { validateTaskGuides } from '../scripts/validate-task-guides.mjs'
import { deriveGuideImageUrl } from '../web/task-guides.js'

const taskId = 'a'.repeat(24)
const goalId = 'b'.repeat(24)
const key = 'c'.repeat(24)
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const save = (path, value) => writeFileSync(path, JSON.stringify(value))

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), '攻略-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const dir = join(root, 'task-guides')
  const index = join(dir, 'index.json')
  const tasksPath = join(root, 'tasks.json')
  const itemsPath = join(root, 'items.json')
  const mapsPath = join(root, 'maps.json')
  const png = join(root, '截图.png')
  const noise = join(root, 'noise.png')
  const paths = { dir, tasksPath, itemsPath, mapsPath }
  save(tasksPath, [{
    id: taskId, goals: [{ id: goalId, points: [['woods', 0, 0, 0], ['factory', 150, 0, 1], ['factory', -10, 20, 3]] }],
    wikiLink: 'https://example.org/wiki/1', neededKeys: [{ map: 'factory', keys: [key] }],
  }])
  save(itemsPath, { [key]: { name: '钥匙', en: 'Key', short: '钥匙' } })
  save(mapsPath, { factory: {}, woods: {} })
  execFileSync('python', ['-c', `
import sys, random
from PIL import Image
image = Image.new('RGBA', (1920, 1080), (120, 55, 80, 180))
exif = Image.Exif()
exif[270] = 'private'
image.save(sys.argv[1], exif=exif)
Image.frombytes('RGB', (240, 135), random.Random(42).randbytes(240*135*3)).save(sys.argv[2])
`, png, noise])
  const cliArgs = ['--tasks', tasksPath, '--maps', mapsPath]
  const importer = ['scripts/import-task-guide.py', '--out-dir', dir, ...cliArgs, '--json']
  const args = ['--task-id', taskId, '--goal-id', goalId, '--id', 'door', '--title', '入口', '--summary', '开门',
    '--map', 'factory', '--anchor', '-10,20,3', '--input', png]
  const run = (...extra) => JSON.parse(execFileSync('python', [...importer, ...extra], { encoding: 'utf8' }))
  const cli = (...extra) => spawnSync(process.execPath, ['scripts/validate-task-guides.mjs', '--dir', dir,
    '--items', itemsPath, ...cliArgs, ...extra], { encoding: 'utf8' })
  return { root, paths, png, noise, index, args, importer, run, cli }
}

test('在随包索引中试算、追加和批量导入本地图，校验混合图片与路径归属', (t) => {
  const { root, paths: { dir }, index, png } = fixture(t)
  mkdirSync(dir)
  const original = read('web/task-guides/index.json')
  // Recreate a legacy remote-only entry in the temporary fixture. All shipped
  // images now have offline copies, including the fatigue icon.
  const legacy = original.entries.find(e => e.goalId && e.images[0]?.src === 'fatigue.webp')
  assert.ok(legacy?.images[0].url)
  delete legacy.images[0].src
  for (const entry of original.entries) {
    for (const image of entry.images) {
      if (!image.src) continue
      const target = join(dir, image.src)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(join('web/task-guides', image.src), target)
    }
  }
  const { taskId, goalId, images: [remoteFallback] } = legacy
  save(index, original)
  const cli = (...args) => spawnSync('python', ['scripts/import-task-guide.py', '--out-dir', dir, '--json', ...args],
    { encoding: 'utf8' })
  const cmd = ['--input', png, '--task-id', taskId, '--goal-id', goalId,
    '--id', 'offline-local', '--title', '实景', '--summary', '入口']
  const dry = cli(...cmd, '--dry-run')
  assert.equal(dry.status, 0, dry.stderr)
  assert.deepEqual(read(index), original)
  const result = cli(...cmd)
  assert.equal(result.status, 0, result.stderr)
  const mixed = read(index)
  const local = mixed.entries.at(-1).images[0]
  local.url = remoteFallback.url
  save(index, mixed)
  assert.equal(deriveGuideImageUrl(local, { onlineEnabled: false }), 'task-guides/offline-local-01.webp')
  const batch = join(root, 'batch.json')
  const entry = { taskId, goalId, title: '位置', summary: '门口', input: png }
  save(batch, [{ ...entry, id: 'local-one' }, { ...entry, id: 'local-two' }])
  const added = cli('--batch', batch)
  assert.equal(added.status, 0, added.stderr)
  const final = read(index)
  assert.deepEqual(final.entries.slice(0, original.entries.length), original.entries)
  assert.deepEqual(validateTaskGuides({ dir }).errors, [])
  const conflict = cli(...cmd, '--id', 'collision', '--slug', 'offline-local')
  assert.equal(conflict.status, 2)
  assert.match(conflict.stderr, /占用/)
  assert.deepEqual(read(index), final)
  const target = original.entries.find((e) => e.taskId === taskId && e.goalId === goalId && e.images[0].url)
  const urls = (data) => data.entries.flatMap((e) => e.images.map((image) => image.url).filter(Boolean))
  for (let i = 0; i < 2; i++) {
    const same = cli(...cmd, '--id', target.id)
    assert.equal(same.status, 0, same.stderr)
    const merged = read(index)
    assert.deepEqual(urls(merged), urls(final))
    const entry = merged.entries.find((e) => e.id === target.id)
    assert.ok(entry.images[0].src)
    assert.equal(entry.images.filter((image) => image.src).length, 1)
    assert.deepEqual(validateTaskGuides({ dir }).errors, [])
  }
  for (const invalid of [{}, { src: '../a.webp' }, { url: 'https://example.org/a.jpg' }]) {
    final.entries.at(-1).images[0] = invalid
    save(index, final)
    const rejected = cli(...cmd)
    assert.equal(rejected.status, 2)
    assert.match(rejected.stderr, /local-two.*images\[0\].*(src|url)/)
    assert.deepEqual(read(index), final)
  }
})

test('PNG 试算不写盘，导入保留比例并清除 EXIF，超限降质量，小图不放大，同 id 原位更新', (t) => {
  const { paths, noise, index, args, run, cli } = fixture(t)
  const inputs = [...args, '--input', noise, '--caption', '路线', '--caption', '门口',
    '--floor-hint', '二楼', '--tips', '带钥匙', '--quality', '100', '--max-kb', '29']
  const dry = run(...inputs, '--dry-run')
  assert.equal(dry.dryRun, true)
  assert.equal(existsSync(paths.dir), false)
  const report = run(...inputs)
  assert.deepEqual(report, { ...dry, dryRun: false })
  assert.ok(report.inputBytes > report.outputBytes)
  assert.ok(report.images[1].quality < 100 && report.images[1].quality >= 45)
  assert.ok(report.images[1].outputBytes <= 29 * 1024)
  const data = read(index)
  assert.equal(data.format, 1)
  assert.match(data.updatedAt, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(data.entries, [{
    id: 'door', taskId, goalId, title: '入口', summary: '开门', map: 'factory', anchor: [-10, 20, 3],
    floorHint: '二楼', tips: '带钥匙', images: [
      { src: 'factory/door-01.webp', width: 1280, height: 720, caption: '路线' },
      { src: 'factory/door-02.webp', width: 240, height: 135, caption: '门口' },
    ],
  }])
  execFileSync('python', ['-c', `
from PIL import Image
import sys
with Image.open(sys.argv[1]) as image:
    image.load()
    assert image.format == 'WEBP' and image.size == (1280,720)
    assert image.mode == 'RGBA' and not image.getexif()
`, join(paths.dir, 'factory/door-01.webp')])
  run(...inputs, '--title', '新入口', '--radius', '7', '--height-tolerance', '2')
  const { entries } = read(index)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].title, '新入口')
  assert.equal(entries[0].radius, 7)
  assert.equal(entries[0].heightTolerance, 2)
  assert.deepEqual(validateTaskGuides(paths), { ok: true, errors: [], entries: 1, images: 2, totalBytes: report.outputBytes })
  assert.equal(cli().status, 0)
  const old = join(paths.dir, 'factory/door-02.webp')
  const before = readFileSync(old)
  assert.deepEqual(run(...args, '--dry-run').obsolete, ['factory/door-02.webp'])
  assert.deepEqual(readFileSync(old), before)
  assert.equal(read(index).entries[0].images.length, 2)
  run(...args)
  assert.equal(existsSync(old), false)
  assert.equal(read(index).entries[0].images.length, 1)
  assert.deepEqual(validateTaskGuides(paths).errors, [])
})

test('混合图缩减时撤下第二张本地图，保留在线引用且不会移动其他条目的共享文件', (t) => {
  const { paths, index, args, run, noise } = fixture(t)
  const url = 'https://static.wikia.nocookie.net/escapefromtarkov_gamepedia/images/a/a1/Door.jpg'
  run(...args, '--input', noise, '--caption', '路线', '--caption', '转角')
  const data = read(index)
  const second = data.entries[0].images[1]
  const local = join(paths.dir, second.src)
  second.url = url
  save(index, data)
  run(...args)
  const reduced = read(index).entries[0]
  assert.equal(reduced.images.filter((image) => image.src).length, 1)
  assert.equal(reduced.images[1].url, url)
  assert.equal(reduced.images[1].caption, '转角')
  assert.equal(existsSync(local), false)
  assert.deepEqual(validateTaskGuides(paths).errors, [])
  run(...args, '--input', noise)
  data.entries.push({ ...data.entries[0], id: 'other', images: [second] })
  save(index, data)
  const bytes = readFileSync(local)
  run(...args)
  assert.equal(read(index).entries[0].images.filter((image) => image.src).length, 1)
  assert.deepEqual(readFileSync(local), bytes)
  assert.deepEqual(validateTaskGuides(paths).errors, [])
})

test('攻略换名只清理被替换且不再引用的图片，原有共享文件和未登记文件均保留', (t) => {
  const { paths, index, args, run } = fixture(t)
  run(...args)
  const data = read(index)
  data.entries.push({ ...data.entries[0], id: 'shared' })
  save(index, data)
  const shared = join(paths.dir, 'factory/door-01.webp')
  const unknown = join(paths.dir, 'factory/door-02.webp')
  const before = readFileSync(shared)
  writeFileSync(unknown, 'other')
  run(...args, '--slug', 'new-door')
  assert.deepEqual(readFileSync(shared), before)
  assert.equal(readFileSync(unknown, 'utf8'), 'other')
  assert.ok(existsSync(join(paths.dir, 'factory/new-door-01.webp')))
})

test('预检拟清理的旧图时拒绝指向输出目录外的链接，索引与原文保持不变', (t) => {
  const { root, paths, index, args, run, importer } = fixture(t)
  run(...args)
  const external = join(root, 'outside')
  mkdirSync(external)
  symlinkSync(external, join(paths.dir, 'woods'), 'junction')
  const original = join(external, 'door-01.webp')
  writeFileSync(original, 'outside')
  const data = read(index)
  data.entries[0].images.push({ src: 'woods/door-01.webp' })
  save(index, data)
  const result = spawnSync('python', [...importer, ...args], { encoding: 'utf8' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /图片路径越界/)
  assert.deepEqual(read(index), data)
  assert.equal(readFileSync(original, 'utf8'), 'outside')
})

test('批量导入按配置文件解析相对路径，拒绝错误引用、越界文件名和路径冲突，失败不写入', (t) => {
  const { root, paths, index, run, importer } = fixture(t)
  const batch = join(root, 'batch.json')
  const first = { id: 'one', taskId, input: '截图.png', title: '标题', summary: '概要' }
  const second = { ...first, id: 'two', slug: 'route', input: ['noise.png', '截图.png'], captions: ['一', '二'] }
  for (const change of [{ taskId: goalId }, { goalId: key }, { map: 'unknown' }, { slug: '../escape' },
    { id: 'Bad' }, { anchor: [1, 2] }, { slug: 'one' }]) {
    save(batch, [first, { ...second, ...change }])
    const result = spawnSync('python', [...importer, '--batch', batch], { encoding: 'utf8' })
    assert.equal(result.status, 2, result.stderr)
    assert.equal(existsSync(paths.dir), false)
  }
  save(batch, { entries: [first, second] })
  const report = run('--batch', batch)
  assert.equal(report.entries, 2)
  assert.deepEqual(read(index).entries.flatMap((e) => e.images.map((img) => img.src)),
    ['one-01.webp', 'route-01.webp', 'route-02.webp'])
  assert.deepEqual(validateTaskGuides(paths).errors, [])
})

test('门禁拒绝缺失索引、格式错误和伪造图片，按实际文件计量并检查孤儿和非白名单文件', (t) => {
  const { paths, index, run, args, cli } = fixture(t)
  const missing = cli()
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /缺少文件 .*index\.json/)
  const report = run(...args)
  const validate = (opts = {}) => validateTaskGuides({ ...paths, ...opts }).errors.join('\n')
  assert.equal(validate(), '')
  assert.match(validate({ maxImageBytes: report.outputBytes - 1 }), /单图大小/)
  assert.match(validate({ maxTotalBytes: report.outputBytes - 1 }), /总大小/)
  writeFileSync(join(paths.dir, 'unused.webp'), 'orphan')
  writeFileSync(join(paths.dir, 'extra.png'), 'png')
  assert.match(validate(), /孤儿文件 unused\.webp/)
  assert.match(validate(), /非白名单文件 extra\.png/)
  assert.equal(cli('--allow-orphans').status, 0)
  const file = join(paths.dir, report.images[0].src)
  unlinkSync(file)
  assert.match(validate(), /文件缺失/)
  for (const fake of ['not-webp', 'RIFF\x10\0\0\0WEBPVP8 \x04\0\0\0junk', 'RIFF\x0c\0\0\0WEBPVP8L\0\0\0\0']) {
    writeFileSync(file, fake)
    assert.match(validate(), /WebP 魔数/)
  }
  save(index, { format: 9, entries: {} })
  assert.match(validate(), /format.*\n.*entries/)
  writeFileSync(index, '{')
  assert.match(validate(), /解析 JSON/)
})

test('校验任务、目标、地图、锚点水平和高度边界、图片元数据并同时报告链接与钥匙错误', (t) => {
  const { paths, index, run, args } = fixture(t)
  run(...args)
  const [entry] = read(index).entries
  const validate = (changes, repeat = false) => {
    save(index, { format: 1, entries: [{ ...entry, ...changes }, ...(repeat ? [entry] : [])] })
    return validateTaskGuides(paths).errors.join('\n')
  }
  assert.equal(validate({ anchor: [5, 20, 8] }), '')
  assert.equal(validate({ anchor: [-10, 20] }), '')
  assert.equal(validate({ anchor: [6, 20, 9], radius: 16, heightTolerance: 6 }), '')
  assert.match(validate({ anchor: [6, 20] }), /anchor.*偏离/)
  assert.match(validate({ anchor: [-10, 20, 9] }), /anchor.*偏离/)
  assert.match(validate({ anchor: [0, 0, 0], radius: 0 }), /anchor.*偏离/)
  assert.match(validate({ anchor: [1, null] }), /有限数字/)
  assert.match(validate({ goalId: key }), /goalId/)
  assert.match(validate({ taskId: key }), /taskId/)
  assert.match(validate({ map: 'unknown' }), /map/)
  assert.match(validate({ map: undefined }), /anchor.*map/)
  assert.match(validate({}, true), /id 重复/)
  assert.match(validate({ title: '', summary: null, images: [] }), /title.*\n.*summary.*\n.*images/)
  assert.match(validate({ images: [{ src: '../x.webp', width: 0, height: -1 }] }), /caption.*\n.*width.*\n.*height.*\n.*src/)
  assert.match(validate({ images: [{ src: 'x.webp?z', caption: '' }] }), /src/)
  const [task] = read(paths.tasksPath)
  save(paths.tasksPath, [{ ...task, wikiLink: 'https://u:p@example.com', neededKeys: [
    { map: 'unknown', keys: ['invalid', '0'.repeat(24)] },
  ] }])
  const errors = validate({})
  for (const issue of ['wikiLink', 'neededKeys[0].map', 'invalid', '0'.repeat(24)]) assert.ok(errors.includes(issue), errors)
})

test('remote task guide URLs are allowlisted while local WebP validation remains strict', (t) => {
  const { paths, index, run, args } = fixture(t)
  const generated = run(...args)
  const entry = { id: 'remote-guide', taskId, title: 'Remote guide', summary: 'Remote scene guide', images: [
    { url: 'https://static.wikia.nocookie.net/escapefromtarkov/images/a/ab/Scene.jpg', caption: 'scene' },
  ] }
  save(index, { format: 1, entries: [entry] })
  assert.deepEqual(validateTaskGuides({ ...paths, allowOrphans: true }), { ok: true, errors: [], entries: 1, images: 1, totalBytes: 0 })
  save(index, { format: 1, entries: [{ ...entry, images: [{ ...entry.images[0], url: 'https://evil.example/a.jpg' }] }] })
  assert.match(validateTaskGuides(paths).errors.join('\n'), /url/)
  save(index, { format: 1, entries: [{ ...entry, images: [{ caption: 'scene' }] }] })
  assert.match(validateTaskGuides(paths).errors.join('\n'), /src or url/)
  const localSrc = generated.images[0].src
  const local = join(paths.dir, localSrc)
  save(index, { format: 1, entries: [{ ...entry, images: [
    { src: localSrc, url: entry.images[0].url, caption: 'both' },
  ] }] })
  assert.equal(validateTaskGuides(paths).ok, true)
  writeFileSync(local, 'bad webp')
  assert.match(validateTaskGuides(paths).errors.join('\n'), /WebP/)
  writeFileSync(join(paths.dir, 'orphan.webp'), 'orphan')
  assert.match(validateTaskGuides(paths).errors.join('\n'), /orphan\.webp/)
})
