import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const root = path.resolve(import.meta.dirname, '..')
const scanner = path.join(root, 'scripts/scan-wiki-guides.py')
const importer = path.join(root, 'scripts/import-task-guide.py')
const allTasks = JSON.parse(await readFile(path.join(root, 'web/tasks.json'), 'utf8'))
const selected = ['First in Line','Shooting Cans','Oil Run','Shaking Up the Teller'].map(en => allTasks.find(t => t.en === en))
function run(args, cwd = root) {
  const r = spawnSync('python', args, { cwd, encoding: 'utf8' })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  return r.stdout
}
function cacheName(title) {
  const stem = title.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wiki-page'
  return `${stem}-${createHash('sha1').update(title).digest('hex').slice(0,8)}.txt`
}

test('offline scan filters map-only gallery images and keeps scene photos', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-scan-'))
  try {
    const cache = path.join(dir, 'cache'); await mkdir(cache)
    const fixtures = {
      'First in Line': '== Guide ==\n<gallery>\nFirst in Line Map.png|Task location marked on map\nEasyMoneyPart1CustomsMap2.png|\nDormOverseerKeyMap.png|\nITARBurnedGirlMap.png|\nITARScaryHoleMap.png|\nCaptionOnlyScene.png|Marked on Customs map next to the checkpoint\nInterchangeMapByre3mr.jpg|Map of the location\nFence view (Northwest corner of map).png|240px\nTruck marker photo.png|Map marker 1: real truck location\nDVL-10 Urbana.png|link=Weapon\nGround Zero Emercom Station.png|Emercom Station exterior\n</gallery>\n[[File:7.62x51mm NATO ammo pack.png|link=Ammo]]',
      'Shooting Cans': '<gallery>\nShooting Cans Map.png|Marked on map\nShooting Cans Utyos.png|The Utyos sign\n</gallery>',
      'Oil Run': '<gallery>\nBP Depot Marked Map.png|Red circle on map\nBPTanker.png|First tanker\nBPTanker4.png|Fourth tanker\n</gallery>',
      'Shaking Up the Teller': '<gallery>\nShaking up teller customs map.png|locations marked\nBank case location.png|Inside the bank\n</gallery>'
    }
    for (const t of selected) await writeFile(path.join(cache, cacheName(t.en)), fixtures[t.en])
    const noPhoto = { ...selected[0], id: '111111111111111111111111', en: 'Map Only Test', name: 'Only Map', goals: selected[0].goals.filter(g => g.points.length).map(g => ({ ...g, id: '222222222222222222222222' })) }
    await writeFile(path.join(cache, cacheName(noPhoto.en)), '<gallery>\nMarked Map.png|circled on map\n</gallery>')
    const tasksFile = path.join(dir, 'tasks.json')
    await writeFile(tasksFile, JSON.stringify([...selected, noPhoto]))
    const out = path.join(dir, 'candidates.json'), md = path.join(dir, 'checklist.md')
    run([scanner, 'scan', '--offline', '--tasks', tasksFile, '--cache-dir', cache, '--out-json', out, '--out-md', md])
    const result = JSON.parse(await readFile(out, 'utf8'))
    assert.equal(result.summary.totalTasksWithPoints, 5)
    assert.equal(result.candidates.length, 4)
    assert.equal(result.mapOnlyTasks.some(t => t.taskId === noPhoto.id), true)
    for (const forbidden of ['First in Line Map.png','Shooting Cans Map.png','BP Depot Marked Map.png','Shaking up teller customs map.png','EasyMoneyPart1CustomsMap2.png','DormOverseerKeyMap.png','ITARBurnedGirlMap.png','ITARScaryHoleMap.png','CaptionOnlyScene.png','InterchangeMapByre3mr.jpg','Fence view (Northwest corner of map).png']) {
      assert.equal(result.candidates.some(t => t.realSceneImages.some(i => i.fileName === forbidden)), false)
    }
    for (const expected of ['Ground Zero Emercom Station.png','Shooting Cans Utyos.png','BPTanker.png','BPTanker4.png','Bank case location.png','Truck marker photo.png']) {
      assert.equal(result.candidates.some(t => t.realSceneImages.some(i => i.fileName === expected)), true, expected)
    }
    const first = result.candidates.find(t => t.en === 'First in Line')
    for (const forbidden of ['DVL-10 Urbana.png','7.62x51mm NATO ammo pack.png']) {
      assert.equal(first.realSceneImages.some(i => i.fileName === forbidden), false, forbidden)
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('prepare-batch matches local files and importer dry-run accepts configuration', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-batch-'))
  try {
    const t = selected[0]
    const candidates = path.join(dir, 'candidates.json')
    await writeFile(candidates, JSON.stringify({ candidates: [{ taskId:t.id,en:t.en,name:t.name,goals:[{goalId:t.goals.find(g=>g.points.length).id,name:'Find station',points:t.goals.find(g=>g.points.length).points}],realSceneImages:[{fileName:'Ground_Zero_Emercom_Station.png',caption:'Outside'}]}] }))
    const source = path.join(dir, 'source'); await mkdir(source)
    const image = path.join(source, 'ground zero emercom station.png')
    run(['-c', `from PIL import Image; Image.new('RGB',(16,16),'red').save(r'${image.replaceAll("'", "\\'")}')`])
    const tasks = path.join(dir, 'tasks.json'); await writeFile(tasks, JSON.stringify(allTasks))
    const batch = path.join(dir, 'batch.json')
    run([scanner,'prepare-batch','--candidates',candidates,'--source-dir',source,'--out-batch',batch,'--tasks',tasks])
    const config = JSON.parse(await readFile(batch,'utf8'))
    assert.equal(config.entries.length,1)
    assert.ok(config.entries[0].goalId)
    assert.deepEqual(config.entries[0].anchor,[156.2,-83.59,25.5])
    const dry = run([importer,'--batch',batch,'--dry-run','--json','--tasks',path.join(root,'web/tasks.json'),'--maps',path.join(root,'web/maps.json'),'--out-dir',path.join(dir,'out')])
    assert.equal(JSON.parse(dry).entries,1)
  } finally { await rm(dir,{recursive:true,force:true}) }
})

 test('offline index build normalizes image metadata, cleans captions, splits confidently and falls back to Tier 4', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-index-'))
  try {
    const cache = path.join(dir, 'cache'); await mkdir(cache)
    const task = (id, en, goals) => ({ id, en, name: en, trader: 'Trader', goals })
    const goal = (id, name) => ({ id, name, points: [] })
    const single = task('aaaaaaaaaaaaaaaaaaaaaaaa', 'Single On Site', [goal('111111111111111111111111', 'Find room 203')])
    const multi = task('bbbbbbbbbbbbbbbbbbbbbbbb', 'Multi On Site', [goal('222222222222222222222222', 'Find room 203'), goal('333333333333333333333333', 'Search room 306')])
    const fallback = task('cccccccccccccccccccccccc', 'Unclear On Site', [goal('444444444444444444444444', 'Find the signal'), goal('555555555555555555555555', 'Investigate the location')])
    const excluded = task('dddddddddddddddddddddddd', 'Excluded', [goal('666666666666666666666666', 'Hand over items'), goal('777777777777777777777777', 'Kill scavengers and survive and extract')])
    const pages = {
      'Single On Site': '<gallery>Room 203.png|[[Room 203|Visit room 203]]</gallery>',
      'Multi On Site': '<gallery>Room 203 photo.png|Room 203\nRoom 306 photo.png|Room 306</gallery>',
      'Unclear On Site': '<gallery>Unclear hall.png|Interior\nUnclear desk.png|Object closeup</gallery>',
      'Excluded': '<gallery>Item scene.png|Scene</gallery>',
    }
    for (const [title, body] of Object.entries(pages)) await writeFile(path.join(cache, cacheName(title)), body)
    const tasksPath = path.join(dir, 'tasks.json'); await writeFile(tasksPath, JSON.stringify([single, multi, fallback, excluded]))
    const imageNames = ['Room 203.png', 'Room 203 photo.png', 'Room 306 photo.png', 'Unclear hall.png', 'Unclear desk.png', 'Item scene.png']
    const metadata = Object.fromEntries(imageNames.map(name => [name.toLowerCase(), { url: `https://static.wikia.nocookie.net/example/${encodeURIComponent(name)}`, width: 900, height: 600 }]))
    await writeFile(path.join(cache, 'imageinfo.json'), JSON.stringify(metadata))
    const out = path.join(dir, 'candidates.json'), md = path.join(dir, 'checklist.md'), index = path.join(dir, 'index.json')
    run([scanner, 'scan', '--offline', '--tasks', tasksPath, '--cache-dir', cache, '--out-json', out, '--out-md', md, '--write-index', index])
    const result = JSON.parse(await readFile(index, 'utf8'))
    assert.equal(result.format, 1)
    assert.equal(result.updatedAt, '2026-12-25')
    assert.equal(result.entries.filter(e => e.taskId === single.id)[0].goalId, single.goals[0].id)
    assert.equal(result.entries.filter(e => e.taskId === multi.id).length, 2)
    assert.equal(result.entries.filter(e => e.taskId === multi.id).every(e => e.goalId && !('tier' in e)), true)
    const unresolved = result.entries.filter(e => e.taskId === fallback.id)
    assert.equal(unresolved.length, 1)
    assert.equal('goalId' in unresolved[0], false)
    assert.equal('tier' in unresolved[0], false)
    const excludedEntry = result.entries.find(e => e.taskId === excluded.id)
    assert.ok(excludedEntry)
    assert.equal('goalId' in excludedEntry, false)
    assert.equal('tier' in excludedEntry, false)
    assert.equal(result.entries.find(e => e.taskId === single.id).images[0].caption, 'Visit room 203')
    assert.equal(result.entries.every(e => e.images.every(im => im.width === 900 && im.height === 600)), true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('imageinfo aliases normalize and redirect file titles to canonical records', () => {
  const code = `import importlib.util,json; s=importlib.util.spec_from_file_location('scanner',${JSON.stringify(scanner)}); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); data={'query':{'normalized':[{'from':'File:my_file.png','to':'File:My file.png'}],'redirects':[{'from':'File:My file.png','to':'File:Renamed.png'}],'pages':[{'title':'File:Renamed.png','imageinfo':[{'url':'https://static.wikia.nocookie.net/x/a.png','width':640,'height':480}]},{'title':'File:Other.png','imageinfo':[{'url':'https://evil.example/b.png','width':640,'height':480}]}]}}; out=m.parse_imageinfo_response(data,['my_file.png','Other.png']); assert out['my file.png']['width']==640; assert out['other.png'] is None; print(json.dumps(out))`
  const out = run(['-c', code])
  assert.match(out, /my file/)
})


test('goal coverage keeps Chinese location verbs, uses guide subheadings and emits Tier 4 without tier fields', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-context-'))
  try {
    const cache = path.join(dir, 'cache'); await mkdir(cache)
    const mkGoal = (id, name, points = []) => ({ id: id.repeat(24), name, points })
    const verbs = { id: 'eeeeeeeeeeeeeeeeeeeeeeee', en: 'Action Verbs', name: 'Action Verbs', goals: [
      mkGoal('1', '在中心区找到 Emercom 站点'),
      mkGoal('2', '取得 Utyos 214 房间目标'),
      mkGoal('3', '定位 KORD 203 目标'),
      mkGoal('4', '进入 AGS 306 房间'),
    ] }
    const pure = { id: 'ffffffffffffffffffffffff', en: 'Pure Non Point', name: 'Pure Non Point', goals: [
      mkGoal('5', '上交物品'), mkGoal('6', '消灭敌人'),
    ] }
    const mapsTask = { id: '999999999999999999999999', en: 'Map Context', name: 'Map Context', goals: [
      mkGoal('a', '找到 Customs 目标', [['customs', 1, 2, 3]]),
      mkGoal('b', '找到 Woods 目标', [['woods', 4, 5, 6]]),
    ] }
    const pages = {
      'Action Verbs': '== Guide ==\n=== Emercom station ===\n<gallery>Emercom.png|Station\n</gallery>\n=== Utyos room ===\n<gallery>Utyos214.png|Room 214\n</gallery>\n=== KORD room ===\n<gallery>KORD203.png|Room 203\n</gallery>\n=== AGS room ===\n<gallery>AGS306.png|Room 306\n</gallery>',
      'Pure Non Point': '== Guide ==\n<gallery>Submission scene.png|Submission\n</gallery>',
      'Map Context': '== Walkthrough ==\n=== Customs ===\n<gallery>Customs photo.png|Site\n</gallery>\n=== Woods ===\n<gallery>Woods photo.png|Site\n</gallery>',
    }
    for (const [title, body] of Object.entries(pages)) await writeFile(path.join(cache, cacheName(title)), body)
    const names = ['Emercom.png', 'Utyos214.png', 'KORD203.png', 'AGS306.png', 'Submission scene.png', 'Customs photo.png', 'Woods photo.png']
    const imageinfo = Object.fromEntries(names.map(name => [name.toLowerCase(), { url: `https://static.wikia.nocookie.net/test/${encodeURIComponent(name)}`, width: 800, height: 600 }]))
    await writeFile(path.join(cache, 'imageinfo.json'), JSON.stringify(imageinfo))
    const tasksPath = path.join(dir, 'tasks.json'); await writeFile(tasksPath, JSON.stringify([verbs, pure, mapsTask]))
    const index = path.join(dir, 'index.json')
    run([scanner, 'scan', '--offline', '--tasks', tasksPath, '--cache-dir', cache, '--out-json', path.join(dir, 'c.json'), '--out-md', path.join(dir, 'c.md'), '--write-index', index])
    const entries = JSON.parse(await readFile(index, 'utf8')).entries
    const actionEntries = entries.filter(e => e.taskId === verbs.id)
    assert.equal(actionEntries.length, 4)
    assert.equal(actionEntries.every(e => e.goalId && !('tier' in e)), true)
    const pureEntry = entries.find(e => e.taskId === pure.id)
    assert.ok(pureEntry)
    assert.equal('goalId' in pureEntry, false)
    assert.equal('tier' in pureEntry, false)
    const mapEntries = entries.filter(e => e.taskId === mapsTask.id)
    assert.equal(mapEntries.length, 2)
    assert.deepEqual(new Set(mapEntries.map(e => e.goalId)), new Set(mapsTask.goals.map(g => g.id)))
  } finally { await rm(dir, { recursive: true, force: true }) }
})
