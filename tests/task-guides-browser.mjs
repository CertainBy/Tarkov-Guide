import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CSP_HEADER } from '../src/protocol-assets.mjs'
import { launchDesktopGuide } from './guide-fixture.mjs'

const click = (page, selector) => page.locator(selector).first().click()
const taskId = {
  emergent: '657315ddab5a49b71f098853', shooting: '657315df034d76585f032e01',
  oil: '59c124d686f774189b3c843f', teller: '5967725e86f774601a446662',
}
const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
const validWebp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==', 'base64')
const fixtureIndex = {
  format: 1, updatedAt: '2026-12-25', entries: [
    { id: 'gz-first-in-line-emercom', taskId: taskId.emergent, title: '新手上路 · Emercom 站点',
      summary: '远景确认救护车与白色医疗帐篷，再沿入口路线进入判定区。', goalId: '65732ac3c67dcd96adffa3c7', map: 'ground-zero', anchor: [156.2, -83.59, 25.5], floorHint: '地面层',
      images: ['gz-first-in-line-emercom-01.webp', 'gz-first-in-line-emercom-02.webp'].map((f, i) => ({ src: 'ground-zero/' + f, caption: i ? '近景：沿箭头进入帐篷入口判定区完成目标。' : '远景：救护车旁的白色医疗帐篷是 Emercom 站点。', width: 1280, height: 720 })) },
    { id: 'gz-shooting-cans-kord', taskId: taskId.shooting, title: '打靶训练 · KORD 机枪', summary: '从机枪阵地外侧沿黄色路线靠近二层 KORD 机位。', goalId: '657333fee3fbaa77d3b5cd7c', map: 'ground-zero', anchor: [56.6, 130.6, 32.3], floorHint: '二层',
      images: ['gz-shooting-cans-kord-01.webp', 'gz-shooting-cans-kord-02.webp'].map((f, i) => ({ src: 'ground-zero/' + f, caption: i ? '近景：二层 KORD 机枪旁的交互位置。' : '远景：从外侧辨认机枪阵地和上楼路线。', width: 1280, height: 720 })) },
    { id: 'gz-shooting-cans-ags', taskId: taskId.shooting, title: '打靶训练 · AGS 榴弹发射器', summary: '二层平台上的 AGS 阵地可从黄色路线和醒目标牌辨认。', goalId: '6573340403f471fb2bb12df1', map: 'ground-zero', floorHint: '二层',
      images: [{ src: 'ground-zero/gz-shooting-cans-ags-01.webp', caption: '二层平台上的 AGS 榴弹发射器阵地。', width: 1280, height: 720 }] },
    { id: 'customs-oil-run-tanker-1', taskId: taskId.oil, title: '油料快车 · 建筑工地油罐车', summary: '建筑工地一号油罐车，沿围墙缺口和黄色箭头接近。', goalId: '59c128b986f77415037680df', map: 'customs', anchor: [429.86, 16.23, 2.7], floorHint: '地面层',
      images: ['customs-oil-run-tanker-1-01.webp', 'customs-oil-run-tanker-1-02.webp'].map((f) => ({ src: 'customs/' + f, caption: '建筑工地油罐车点位。', width: 1280, height: 720 })) },
    { id: 'customs-oil-run-tanker-2', taskId: taskId.oil, title: '油料快车 · 新加油站油罐车', summary: '新加油站的二号油罐车独立命中，避免与建筑工地路线混淆。', goalId: '59c128b986f77415037680df', map: 'customs', anchor: [101.45, -14.1, 3.1], floorHint: '地面层',
      images: [{ src: 'customs/customs-oil-run-tanker-2-01.webp', caption: '新加油站油罐车，单独对应本点位。', width: 1280, height: 720 }] },
    { id: 'customs-shaking-teller-214', taskId: taskId.teller, title: '探囊取物 · 宿舍 214 房', summary: '沿宿舍二楼走廊找到 214 房门，准备宿舍钥匙后进入。', goalId: '5a3fc03286f77414d64f9941', map: 'customs', anchor: [176.42, 184.25, 3.3], floorHint: '二层',
      images: ['customs-shaking-teller-214-01.webp', 'customs-shaking-teller-214-02.webp'].map((f) => ({ src: 'customs/' + f, caption: '宿舍 214 房点位。', width: 1280, height: 720 })) },
  ],
}

function seedGuides(dataDir, index = fixtureIndex, imagePaths = index.entries.flatMap((e) => e.images.map((i) => i.src))) {
  const dir = join(dataDir, 'task-guides')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index))
  for (const src of imagePaths) {
    const path = join(dir, src)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, validWebp)
  }
}
async function openTask(page, name, id) {
  await click(page, '[data-act="tasks"]')
  await page.fill('#query', name)
  await page.locator('#taskrows .row').filter({ hasText: name }).first().click()
  await page.locator('#dialog[open]').waitFor()
  await page.locator('#dialog [data-act="pin:' + id + '"]').waitFor()
}
async function goMap(page, map) {
  await click(page, '[data-act="maps"]')
  await click(page, '[data-act="map:' + map + '"]')
  await page.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
}
const waitImage = (page, selector) => page.locator(selector).evaluate((img) => img.decode().then(() => img.naturalWidth > 0))

async function verifyDefaultEmptyIndex() {
  const g = await launchDesktopGuide()
  try {
    const p = g.page
    p.setDefaultTimeout(10000)
    const loaded = await p.evaluate(async () => { const r = await fetch('task-guides/index.json'); return { status: r.status, data: await r.json(), csp: r.headers.get('content-security-policy') } })
    assert.equal(loaded.status, 200)
    assert.equal(loaded.csp, CSP_HEADER)
    assert.deepEqual(loaded.data.entries, [])
    await openTask(p, '新手上路', taskId.emergent)
    await click(p, '#dialog [data-act="pin:' + taskId.emergent + '"]')
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'ground-zero')
    const marks = p.locator('#markers button[title="新手上路"]')
    assert.ok(await marks.count() > 0)
    assert.equal(await p.locator('#markers [data-has-guide="1"]').count(), 0)
    await marks.first().click()
    await p.locator('#bubble').waitFor()
    assert.equal(await p.locator('#bubble img.guide-image').count(), 0)
    assert.equal(await p.locator('#bubble').getAttribute('data-has-guide'), null)
    await openTask(p, '探囊取物', taskId.teller)
    const detail = p.locator('#dialog')
    await detail.getByText('宿舍203房间钥匙', { exact: true }).waitFor()
    await detail.getByText('宿舍214房间钥匙', { exact: true }).waitFor()
    const wiki = detail.locator('[data-act="ext"]', { hasText: 'Wiki 攻略' })
    await wiki.waitFor()
    await g.setHook(() => { globalThis.__tarkovTestHooks.openExternal = (value) => { globalThis.__tarkovTestHooks.opened = value }; return true })
    await wiki.click()
    assert.equal(await g.setHook(() => globalThis.__tarkovTestHooks.opened), 'https://escapefromtarkov.fandom.com/wiki/Shaking_Up_the_Teller')
    assert.deepEqual(g.pageErrors, [])
  } finally { await g.close() }
}

async function verifyFixtureFlow() {
  const root = mkdtempSync(join(tmpdir(), 'guide-fixture-'))
  const dataDir = join(root, 'data')
  seedGuides(dataDir)
  const g = await launchDesktopGuide({ width: 1280, height: 850, dataDir })
  const p = g.page
  const errors = []
  const external = []
  const responses = []
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => { if (!r.url().startsWith('app://guide/') && !/^(data:|blob:app:\/\/guide\/)/.test(r.url())) external.push(r.url()) })
  p.on('response', (r) => { if (r.url().includes('/task-guides/')) responses.push([r.url(), r.status(), r.headers()['content-security-policy']]) })
  try {
    const loaded = await p.evaluate(async () => { const r = await fetch('task-guides/index.json'); return [r.status, r.headers.get('content-security-policy'), (await r.json()).entries.length] })
    assert.deepEqual(loaded, [200, CSP_HEADER, 6])
    const protocol = await p.evaluate(async () => Promise.all(['task-guides/index.json', 'task-guides/ground-zero/gz-first-in-line-emercom-01.webp', 'task-guides/x.webp/extra', 'task-guides/a/b/c.webp'].map(async (path) => { const r = await fetch(path); return [r.status, r.headers.get('content-security-policy')] })))
    assert.deepEqual(protocol, [[200, CSP_HEADER], [200, CSP_HEADER], [404, null], [404, null]])
    await openTask(p, '探囊取物', taskId.teller)
    const detail = p.locator('#dialog')
    const guideButton = detail.locator('[data-act="open-guide"]')
    await detail.getByText('实景图 (2)', { exact: true }).waitFor()
    await guideButton.first().click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.equal(await detail.evaluate((el) => el.open), true)
    await click(p, '#dialog [data-act="close"]')

    await openTask(p, '新手上路', taskId.emergent); await click(p, '#dialog [data-act="pin:' + taskId.emergent + '"]'); await click(p, '#dialog [data-act="close"]')
    await openTask(p, '打靶训练', taskId.shooting); await click(p, '#dialog [data-act="pin:' + taskId.shooting + '"]'); await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'ground-zero')
    const field = p.locator('#field')
    await field.evaluate((el) => { el.style.transform = 'translate(-41px,-27px) scale(1.22)' })
    const before = await field.evaluate((el) => ({ transform: el.style.transform, width: el.style.width, height: el.style.height }))
    const mark = p.locator('#markers [data-has-guide="1"]').first()
    await mark.click()
    await p.locator('#bubble.has-guide').waitFor()
    await p.locator('#bubble').getByText('新手上路 · Emercom 站点').waitFor()
    await p.locator('#bubble').getByText('远景确认救护车与白色医疗帐篷').waitFor()
    assert.ok(await waitImage(p, '#bubble img.guide-image'))
    assert.match(await p.locator('#bubble').innerText(), /1 \/ 2/)
    await p.locator('#bubble img.guide-image').click()
    await p.locator('#lightbox[open]').waitFor()
    assert.ok(await waitImage(p, '#lbImage img.guide-image'))
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    assert.match(await p.locator('#lbTitle').innerText(), /Emercom/)
    assert.equal(await p.locator('#lbFloor').innerText(), '地面层')
    assert.match(await p.locator('#lbDetails').innerText(), /远景：救护车旁/)
    await p.locator('#lightbox [data-act="ext"]', { hasText: '查看 Wiki' }).waitFor()
    await p.locator('#lightbox [data-lb="next"]').click()
    assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    await p.keyboard.press('ArrowRight'); assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.keyboard.press('ArrowLeft'); assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    await p.locator('#lightbox [data-lb-idx="0"]').click(); assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.locator('#lightbox [data-act="ext"]').click()
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.deepEqual(await field.evaluate((el) => ({ transform: el.style.transform, width: el.style.width, height: el.style.height })), before)
    assert.equal(await p.locator('#bubble').isVisible(), true)

    const kord = p.locator('#markers [data-has-guide="1"]').nth(1)
    const ags = p.locator('#markers [data-has-guide="1"]').nth(2)
    assert.equal(await p.locator('#markers [data-has-guide="1"]').count(), 3)
    await kord.click(); await p.locator('#bubble').getByText('打靶训练 · KORD 机枪').waitFor()
    await ags.click(); await p.locator('#bubble').getByText('打靶训练 · AGS 榴弹发射器').waitFor()

    await openTask(p, '油料快车', taskId.oil); await click(p, '#dialog [data-act="pin:' + taskId.oil + '"]'); await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'customs')
    const allOil = p.locator('#markers button[title="油料快车"]')
    await p.waitForFunction(() => document.querySelectorAll('#markers button[title="油料快车"]').length === 4)
    assert.equal(await allOil.count(), 4)
    const withGuide = p.locator('#markers button[title="油料快车"][data-has-guide="1"]')
    assert.equal(await withGuide.count(), 2)
    const titles = []
    for (const item of await withGuide.all()) { await item.click(); await p.locator('#bubble.has-guide').waitFor(); titles.push(await p.locator('#bubble .bubble-sub').innerText()); assert.ok(await waitImage(p, '#bubble img.guide-image')) }
    assert.equal(new Set(titles).size, 2)
    const noGuide = p.locator('#markers button[title="油料快车"]:not([data-has-guide="1"])')
    assert.equal(await noGuide.count(), 2)
    await noGuide.first().click(); assert.equal(await p.locator('#bubble img.guide-image').count(), 0)

    await g.setViewport(390, 844)
    await openTask(p, '打靶训练', taskId.shooting)
    assert.equal(await p.locator('#dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth + 2), true)
    assert.equal(await p.locator('#dialog [data-act="close"]').isVisible(), true)
    await click(p, '#dialog [data-act="close"]')
    await kord.click(); await p.locator('#bubble.has-guide').waitFor()
    assert.equal(await p.locator('#bubble').evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1), true)
    await p.locator('#bubble img.guide-image').click(); await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lightbox').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }), true)
    assert.equal(await p.locator('#lightbox [data-lb="close"]').isVisible(), true)
    await p.keyboard.press('Escape'); await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    const overflow = await p.evaluate(() => [...document.querySelectorAll('#bubble, #lightbox[open], #dialog[open], #dialog .inside')].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map((el) => el.id || el.className))
    assert.deepEqual(overflow, [])
    assert.deepEqual(external, [])
    assert.ok(responses.some(([u, s]) => u.endsWith('/task-guides/index.json') && s === 200))
    assert.ok(responses.filter(([, status]) => status === 200).every(([, , csp]) => csp === CSP_HEADER))
    assert.deepEqual(errors, [])
  } finally { await g.close(); rmSync(root, { recursive: true, force: true }) }
}

async function verifyOverrides() {
  const root = mkdtempSync(join(tmpdir(), 'guide-overrides-'))
  const dataDir = join(root, 'data')
  const changed = structuredClone(fixtureIndex)
  changed.entries[0].title = '本地覆写 · Emercom'
  changed.entries[0].summary = '来自 data 目录的本地说明。'
  seedGuides(dataDir, changed, [changed.entries[0].images[0].src])
  const g = await launchDesktopGuide({ dataDir })
  try {
    const p = g.page
    p.setDefaultTimeout(10000)
    await g.setAssetOverride('/task-guides/ground-zero/gz-first-in-line-emercom-02.webp', {
      body: new Uint8Array(validWebp), contentType: 'image/webp',
    })
    const results = await p.evaluate(async () => {
      const paths = ['task-guides/index.json', 'task-guides/ground-zero/gz-first-in-line-emercom-01.webp', 'task-guides/ground-zero/gz-first-in-line-emercom-02.webp']
      return Promise.all(paths.map(async (path) => { const r = await fetch(path); return [r.status, r.headers.get('content-security-policy'), new Uint8Array(await r.arrayBuffer())] }))
    })
    assert.ok(results.every(([status, csp]) => status === 200 && csp === CSP_HEADER))
    assert.match(Buffer.from(results[0][2]).toString(), /本地覆写/)
    assert.deepEqual(Buffer.from(results[1][2]), validWebp)
    assert.deepEqual(Buffer.from(results[2][2]), validWebp)
    assert.equal(results.length, 3)
    assert.deepEqual(g.pageErrors, [])
  } finally { await g.close(); rmSync(root, { recursive: true, force: true }) }
}

await verifyDefaultEmptyIndex()
await verifyFixtureFlow()
await verifyOverrides()
console.log('Task guides empty defaults, real-image fixture flow, same-origin CSP, matching, overrides, and narrow layout passed')
