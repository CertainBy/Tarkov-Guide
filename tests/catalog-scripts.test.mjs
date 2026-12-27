import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { buildTaskCatalog } from '../src/task-feed.mjs'

test('离线任务构建和运行时共用地图归属、坐标舍入、翻译、钥匙和链接规则', (t) => {
  const root = mkdtempSync(join(tmpdir(), '任务构建-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cache = join(root, 'raw')
  const web = join(root, 'web')
  mkdirSync(web)
  mkdirSync(cache)
  const maps = { woods: {}, factory: {} }
  const id = '1'.repeat(24), item = '2'.repeat(24)
  const task = {
    name: 'example', normalizedName: 'example', trader: 'trader', minPlayerLevel: 0,
    taskRequirements: [], wikiLink: 'https://example.org/test',
    traderRequirements: [{ trader: 'trader', requirementType: 'level', compareMethod: '>=', value: 2 }],
    neededKeys: [{ map: 'alias', keys: [item, item, 'bad'] }],
    objectives: [
      { id: '3'.repeat(24), description: 'unknown', type: 'visit', zones: [{ map: 'zone' }] },
      { id: '4'.repeat(24), description: 'translated', type: 'giveItem', items: [item], zones: [
        { map: 'alias', position: { x: 1.125, z: -0.0001, y: 4.25 } },
      ] },
    ],
  }
  const raw = {
    tasks: { data: { tasks: { [id]: task } } },
    maps: { data: { maps: { zone: { normalizedName: 'woods' }, alias: { normalizedName: 'night-factory' } } } },
    tasks_en: { data: { example: 'Test', translated: 'Give item' } },
    tasks_zh: { data: { example: '示例' } },
    items_zh: { data: { [item + ' Name']: '钥匙' } },
    items_en: { data: { [item + ' Name']: 'Key' } },
    traders: { data: { trader: { name: 'name' } } },
    traders_en: { data: { name: 'Prapor' } },
  }
  writeFileSync(join(web, 'maps.json'), JSON.stringify(maps))
  for (const [key, source] of Object.entries(raw)) writeFileSync(join(cache, key + '.json'), JSON.stringify(source))
  execFileSync('python', [resolve('scripts/catalog.py'), '--tasks-only'],
    { cwd: root, env: { ...process.env, TARKOV_WORK_DIR: cache } })
  const read = (name) => JSON.parse(readFileSync(join(web, name + '.json'), 'utf8'))
  assert.deepEqual(read('maps'), maps)
  const built = { tasks: read('tasks'), items: read('items') }
  assert.deepEqual(built, buildTaskCatalog(raw, { mapKeys: maps }))
  assert.deepEqual(built.tasks[0].maps, ['factory', 'woods'])
  assert.equal(built.tasks[0].mapScope, 'specific')
  assert.deepEqual(built.tasks[0].requirements, ['商人等级 · Prapor ≥ 2'])
  assert.deepEqual(built.tasks[0].goals[0].points, [])
  assert.deepEqual(built.tasks[0].goals[1].points, [['factory', 1.12, -0, 4.2]])
  delete task.traderRequirements
  writeFileSync(join(cache, 'tasks.json'), JSON.stringify(raw.tasks))
  assert.throws(() => execFileSync(process.execPath, [resolve('scripts/build-tasks.mjs')],
    { cwd: root, env: { ...process.env, TARKOV_WORK_DIR: cache }, stdio: 'pipe' }), /不完整/)
  assert.deepEqual({ tasks: read('tasks'), items: read('items') }, built)
})
