import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdirSync, readFileSync } from 'node:fs'
mkdirSync('.work', { recursive: true })
import { locations } from '../web/landmarks.js'
import maps from '../web/maps.json' with { type: 'json' }
import { testGuide } from './guide-fixture.mjs'
const b = await chromium.launch({ channel: 'chrome', headless: true })
const guide = await testGuide()
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } })
  p.setDefaultTimeout(3000)
  const errors = []
  p.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  await p.goto(guide.origin + '/', { waitUntil: 'networkidle' })
  const click = (a) =>
    p
      .locator('[data-act="' + a + '"]')
      .first()
      .click()
  const snap = async (n) => {
    await p.waitForTimeout(100)
    await p.screenshot({ path: '.work/' + n + '.png' })
  }
  let seen = 0,
    levels = 0
  for (const k of Object.keys(locations)) {
    await click('maps')
    await click('map:' + k)
    await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
    assert.equal(await p.locator('#area strong').innerText(), maps[k].name)
    assert.equal(
      await p.locator('#lines polyline,.way,[data-act="course"],[data-act="tab:guide"]').count(),
      0,
    )
    assert.ok((await p.locator('.marker.label').count()) > 0, 'visible landmarks on '+k)
    seen++
    await snap('map-' + k)
    const m = maps[k]
    if (m.layers.length + (m.ground ? 1 : 0) > 1) {
      for (let j = 0; j < m.layers.length + (m.ground ? 1 : 0); j++) {
        await click('floor')
        await click('level:' + j)
        await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
        levels++
      }
    }
    await click('tab:exits')
    assert.equal(
      await p.locator('#panel .row').count(),
      k === 'terminal' ? 1 : m.exits.filter((e) => e.side !== 'scav').length,
    )
    await click('side:scav')
  }
  console.log('Maps / floor selections', seen, levels)
  await click('maps')
  await click('map:ground-zero')
  await click('tab:exits')
  await click('exit:4')
  assert.ok(await p.locator('#panel .chosen').count())
  await click('landmarks')
  await click('land:0')
  assert.equal(await p.locator('.you').count(), 1)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  assert.match(await p.locator('#legend').innerText(), /我的位置/)
  await click('landmarks')
  await p.fill('#landSearch', '天际')
  assert.ok((await p.locator('#landResults .row').count()) >= 1)
  await p.locator('#landResults .row').first().click()
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  await click('position')
  await p.fill('#shot', '2026-12-19[06-28]_-16.1, 24.2, 335.00_-0.09, 0.1, 0.1, 1_1.01 (0).png')
  await click('paste')
  assert.equal(await p.locator('.loc').innerText(), '截图位置')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.match(await p.locator('#xyz').innerText(), /X -16\.1\s+Y 24\.2\s+Z 335\s+·\s+朝向/)
  const coords = await p.locator('#xyz').boundingBox()
  const notice = await p.locator('#toast').boundingBox()
  assert.ok(
    notice.y + notice.height <= coords.y || notice.x >= coords.x + coords.width,
    'coordinates visible during notice',
  )
  await click('position')
  await p.fill('#shot', '2026-12-19[06-30]_43.0, 24.2, 150.00_0, 0.707, 0, 0.707_2.01 (0).png')
  await click('paste')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  assert.equal(await p.locator('#lines polyline').count(), 0)
  await snap('heading-trail')
  await click('position')
  await click('locopt:heading')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  assert.doesNotMatch(await p.locator('#xyz').innerText(), /朝向/)
  await click('locopt:trail')
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)
  await click('locopt:heading')
  await click('locopt:trail')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  await click('clearpos')
  assert.equal(await p.locator('#xyz').count(), 0)
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)
  // Auto-floor switching via screenshot Y height on Interchange + floor-filtered shops & bilingual landmark search
  await click('maps')
  await click('map:interchange')
  await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
  assert.match(await p.locator('[data-act="floor"]').innerText(), /地面层/)
  assert.equal(await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count(), 0)
  await click('position')
  await p.fill('#shot', '2026-12-19[07-01]_0.0, 28.0, 0.0_0, 0.707, 0, 0.707_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /一层/)
  assert.ok((await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count()) >= 1)
  await snap('interchange-1f')
  await click('position')
  await p.fill('#shot', '2026-12-19[07-02]_0.0, 36.5, 0.0_0, 0, 0, 1_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /二层/)
  assert.equal(await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count(), 0)
  await snap('interchange-2f')
  await click('position')
  await click('locopt:autoFloor')
  await p.fill('#shot', '2026-12-19[07-03]_0.0, 28.0, 0.0_0, 0, 0, 1_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /二层/)
  await click('position')
  await click('locopt:autoFloor')
  await click('clearpos')
  // Search English shop name in landmark modal and verify auto-switch to its floor + non-directional pulse dot
  await click('landmarks')
  await p.fill('#landSearch', 'Kiba')
  assert.ok((await p.locator('#landResults .row', { hasText: 'Kiba 枪店' }).count()) >= 1)
  await snap('landmark-search')
  await p.locator('#landResults .row', { hasText: 'Kiba 枪店' }).first().click()
  assert.match(await p.locator('[data-act="floor"]').innerText(), /一层/)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  await snap('dot-no-heading')
  // Clicking a building label shows Chinese title + English original name in bubble
  await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).first().click()
  assert.match(await p.locator('#bubble .bubble-sub').innerText(), /Kiba/)
  await click('hide')
  // Zooming in on Streets reveals Tier-2 buildings and Tier-3 street names
  await click('maps')
  await click('map:streets-of-tarkov')
  await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
  await click('zoom:1')
  await click('zoom:1')
  assert.ok((await p.locator('.marker.label.tier-2').count()) > 0, 'tier-2 buildings appear on zoom')
  assert.ok((await p.locator('.marker.label.tier-3').count()) > 0, 'tier-3 streets appear on zoom')
  await snap('streets-zoomed')
  await click('maps')
  await click('map:ground-zero')
  await click('tab:goals')
  await click('maptasks')
  await click('open:657315ddab5a49b71f098853')
  await p.selectOption('#taskstate', 'active')
  await click('change:1:1')
  await click('pin:657315ddab5a49b71f098853')
  await p.fill('#note', '保留绷带')
  await click('showgoal:0:ground-zero')
  await snap('taskmark')
  assert.ok(await p.locator('.marker.quest').count())
  await p.reload({ waitUntil: 'networkidle' })
  await click('tasks')
  await click('filter:pins')
  await click('open:657315ddab5a49b71f098853')
  assert.equal(await p.inputValue('#note'), '保留绷带')
  assert.equal(await p.locator('.counter span').innerText(), '1 / 3')
  await click('close')
  await click('stock')
  await p.fill('#itemSearch', 'Augmentin')
  assert.equal(await p.locator('.stock-line').filter({hasText:'新手上路'}).count(),1)
  await p.fill('#itemSearch', '新手上路')
  const supply = p.locator('.stock-line').filter({ hasText: '新手上路' }).first()
  assert.equal(await supply.locator('[aria-label="已上交"]').inputValue(), '1')
  await supply.locator('[aria-label="已留存"]').fill('2')
  await supply.locator('[aria-label="已留存"]').press('Enter')
  assert.ok((await supply.locator('.ready').innerText()).includes('已备齐'))
  await click('stock-filter')
  assert.equal(await supply.count(),0)
  await click('stock-filter')
  await supply.locator('[aria-label="已留存"]').fill('0')
  await supply.locator('[aria-label="已留存"]').press('Enter')
  await supply.locator('[aria-label="增加已留存"]').click()
  assert.equal(await supply.locator('.shortage').innerText(), '缺 1')
  await supply.locator('.item-main').click()
  assert.equal(await supply.locator('.choices span').count(), 52)
  await snap('supplies')
  await p.reload({ waitUntil: 'networkidle' })
  await click('tab:stock')
  await p.locator('#panel .stock-mini').filter({ hasText: '医疗物品' }).first().click()
  assert.equal(await supply.locator('[aria-label="已留存"]').inputValue(), '1')
  await supply.locator('[aria-label="增加已上交"]').click()
  assert.equal(await supply.locator('[aria-label="已留存"]').inputValue(), '0')
  assert.equal(await supply.locator('.shortage').innerText(), '缺 1')
  await click('stock-task:657315ddab5a49b71f098853')
  assert.equal(await p.locator('.counter span').innerText(), '2 / 3')
  await click('backlist')
  await click('close')
  await click('tasks')
  await click('open:657315ddab5a49b71f098853')
  await click('complete')
  assert.equal(await p.inputValue('#taskstate'), 'done')
  await click('backlist')
  await click('newtask')
  await p.fill('#customname', '学习地图')
  await p.fill('#customgoals', '获取钥匙\n到地下室')
  await click('create')
  await click('tick:0')
  await click('close')
  await click('settings')
  const down = p.waitForEvent('download')
  await click('export')
  const json = await (await down).path()
  p.once('dialog', (x) => x.accept())
  const backup = JSON.parse(readFileSync(json, 'utf8'))
  backup.state.learned = ['ground-zero:1']
  await p.setInputFiles('#backup', {
    name: 'previous.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await p.waitForTimeout(600)
  await click('tasks')
  await p.fill('#query', '学习地图')
  assert.equal(await p.locator('#taskrows .row').count(), 1)
  await click('close')
  await click('maps')
  await click('map:ground-zero')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('phone')
  const response = {
    count: 1,
    tasks: {},
    logsFound: true,
    shotsFound: true,
    mode: 'pve',
    raid: { key: 'Woods', stamp: new Date().toISOString() },
    shotConfig: { custom: 'D:\\Documents\\ShareX\\Screenshots', temporary: false, canPick: true },
    shotFolders: [
      { path: 'D:\\Documents\\ShareX\\Screenshots', state: 'plain' },
      { path: 'D:\\Documents\\Escape from Tarkov\\Screenshots', state: 'missing' },
    ],
    shot: null,
  }
  await p.route('**/api/status', (route) => route.fulfill({ json: response }))
  await p.reload({ waitUntil: 'networkidle' })
  assert.equal(await p.locator('#area strong').innerText(), '森林')
  assert.equal(await p.locator('.you').count(), 0)
  await click('position')
  assert.match(await p.locator('#shotFolders').innerText(), /ShareX[\s\S]*无坐标/)
  assert.match(await p.locator('#shotFolders').innerText(), /尚未创建/)
  await p.fill('#shot', 'EscapeFromTarkov_example.jpg')
  await click('paste')
  assert.match(await p.locator('#shotHint').innerText(), /文件名/)
  await snap('screenshot-waiting')
  response.shotFolders[1].state = 'coordinates'
  const t1 = Date.now() - 5000
  const t2 = Date.now()
  response.shot = { x: -327, y: 15, z: 19, q: [0, 0.707, 0, 0.707], time: t2 }
  response.shots = [
    { x: -252, y: 15, z: -37, q: [0, 0.707, 0, 0.707], time: t1 },
    response.shot,
  ]
  await p.locator('#shotStatus').filter({ hasText: 'X -327' }).waitFor({ timeout: 9000 })
  assert.equal(await p.inputValue('#shot'), 'EscapeFromTarkov_example.jpg')
  assert.match(await p.locator('#shotFolders').innerText(), /有坐标/)
  await click('close')
  assert.equal(await p.locator('.you').count(), 1)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  assert.match(await p.locator('#xyz').innerText(), /X -327\s+Y 15\s+Z 19\s+·\s+朝向/)
  await snap('screenshot-located')
  // Clearing position records trail cutoff so the next shot C does not resurrect cleared A/B
  await click('position')
  await click('clearpos')
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)
  const t3 = Date.now() + 1000
  response.shot = { x: 10, y: 15, z: -3, q: [0, 1, 0, 0], time: t3 }
  response.shots = [...response.shots, response.shot]
  await p.locator('#xyz').filter({ hasText: 'X 10' }).waitFor({ timeout: 9000 })
  assert.equal(await p.locator('#lines .trail-seg').count(), 0, 'cleared shots A/B do not resurrect when C arrives')
  // Auto-switch raid closes stale map-scoped landmark modal instead of indexing wrong map
  await click('landmarks')
  assert.equal(await p.locator('#dialog').evaluate((el) => el.open), true)
  response.raid = { key: 'bigmap', stamp: new Date(Date.now() + 2000).toISOString() }
  response.shot = null
  response.shots = []
  await p.locator('#area strong').filter({ hasText: '海关' }).waitFor({ timeout: 9000 })
  assert.equal(await p.locator('#dialog').evaluate((el) => el.open), false)
  console.log(
    'Landmarks, screenshot, task status, counts, pins, reload, notes, backup restore, custom tasks OK',
  )
  assert.deepEqual(errors, [])
} finally {
  await b.close()
  await guide.close()
}
