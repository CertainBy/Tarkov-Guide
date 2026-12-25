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
      'First in Line': '== Guide ==\n<gallery>\nFirst in Line Map.png|Task location marked on map\nEasyMoneyPart1CustomsMap2.png|\nDormOverseerKeyMap.png|\nITARBurnedGirlMap.png|\nITARScaryHoleMap.png|\nCaptionOnlyScene.png|Marked on Customs map next to the checkpoint\nDVL-10 Urbana.png|link=Weapon\nGround Zero Emercom Station.png|Emercom Station exterior\n</gallery>\n[[File:7.62x51mm NATO ammo pack.png|link=Ammo]]',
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
    for (const forbidden of ['First in Line Map.png','Shooting Cans Map.png','BP Depot Marked Map.png','Shaking up teller customs map.png','EasyMoneyPart1CustomsMap2.png','DormOverseerKeyMap.png','ITARBurnedGirlMap.png','ITARScaryHoleMap.png','CaptionOnlyScene.png']) {
      assert.equal(result.candidates.some(t => t.realSceneImages.some(i => i.fileName === forbidden)), false)
    }
    for (const expected of ['Ground Zero Emercom Station.png','Shooting Cans Utyos.png','BPTanker.png','BPTanker4.png','Bank case location.png']) {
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
