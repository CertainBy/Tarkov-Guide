import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CSP_HEADER } from '../src/protocol-assets.mjs'
import { launchDesktopGuide } from './guide-fixture.mjs'

const click = (page, selector) => page.locator(selector).first().click()
const taskId = {
  emergent: '657315ddab5a49b71f098853',
  shooting: '657315df034d76585f032e01',
  oil: '59c124d686f774189b3c843f',
  teller: '5967725e86f774601a446662',
}
const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
const indexPath = join(webRoot, 'task-guides', 'index.json')
const originalIndex = JSON.parse(readFileSync(indexPath, 'utf8'))
const imageBytes = (src) => readFileSync(join(webRoot, 'task-guides', src))
const waitImage = (page, selector) => page.locator(selector).evaluate((img) =>
  img.decode().then(() => img.naturalWidth > 0))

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
async function setMapZoom(page) {
  const field = page.locator('#field')
  const before = await field.evaluate((el) => ({ transform: el.style.transform, width: el.style.width, height: el.style.height }))
  await field.evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true, clientX: 560, clientY: 350 }))
  })
  await page.waitForTimeout(100)
  const after = await field.evaluate((el) => ({ transform: el.style.transform, width: el.style.width, height: el.style.height }))
  if (JSON.stringify(after) === JSON.stringify(before)) {
    await field.evaluate((el) => { el.style.transform = 'translate(-41px,-27px) scale(1.22)' })
  }
}
async function verifyMain() {
  const g = await launchDesktopGuide({ width: 1280, height: 850 })
  const p = g.page
  p.setDefaultTimeout(10000)
  const errors = []
  const external = []
  const guideResponses = []
  let opened = ''
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    const url = r.url()
    if (url.startsWith('app://guide/')) return
    if (/^(data:|blob:app:\/\/guide\/)/.test(url)) return
    external.push(url)
  })
  p.on('response', (r) => {
    if (r.url().includes('/task-guides/')) guideResponses.push([r.url(), r.status(), r.headers()['content-security-policy']])
  })
  try {
    assert.ok(p.url().startsWith('app://guide/'))
    await p.waitForTimeout(250)
    const loaded = await p.evaluate(async () => {
      const r = await fetch('task-guides/index.json')
      return { status: r.status, csp: r.headers.get('content-security-policy'), data: await r.json() }
    })
    assert.equal(loaded.status, 200)
    assert.equal(loaded.csp, CSP_HEADER)
    assert.equal(loaded.data.entries.length, 6)
    const protocol = await p.evaluate(async () => {
      const paths = ['task-guides/index.json', 'task-guides/ground-zero/gz-first-in-line-emercom-01.webp',
        'task-guides/x.webp/extra', 'task-guides/a/b/c.webp']
      return Promise.all(paths.map(async (x) => {
        const r = await fetch(x)
        return [r.status, r.headers.get('content-security-policy')]
      }))
    })
    assert.deepEqual(protocol, [[200, CSP_HEADER], [200, CSP_HEADER], [404, null], [404, null]])

    await openTask(p, '探囊取物', taskId.teller)
    const detail = p.locator('#dialog')
    await detail.getByText('所需钥匙', { exact: true }).waitFor()
    await detail.getByText('宿舍203房间钥匙', { exact: true }).waitFor()
    await detail.getByText('宿舍214房间钥匙', { exact: true }).waitFor()
    const wiki = detail.locator('[data-act="ext"]', { hasText: 'Wiki 攻略' })
    await wiki.waitFor()
    await g.setHook((_e, url) => { globalThis.__tarkovTestHooks.openExternal = (value) => { globalThis.__tarkovTestHooks.opened = value }; return true })
    await wiki.click()
    opened = await g.setHook(() => globalThis.__tarkovTestHooks.opened)
    assert.equal(opened, 'https://escapefromtarkov.fandom.com/wiki/Shaking_Up_the_Teller')
    const goal = detail.locator('.goal', { hasText: '设法进入宿舍214房间' })
    await goal.locator('[data-act="open-guide"]').filter({ hasText: '实景图 (2)' }).click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.equal(await detail.evaluate((el) => el.open), true)
    await click(p, '#dialog [data-act="close"]')
    await p.locator('#dialog[open]').waitFor({ state: 'hidden' })

    await openTask(p, '新手上路', taskId.emergent)
    await click(p, '#dialog [data-act="pin:' + taskId.emergent + '"]')
    await click(p, '#dialog [data-act="close"]')
    await openTask(p, '打靶训练', taskId.shooting)
    await click(p, '#dialog [data-act="pin:' + taskId.shooting + '"]')
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'ground-zero')
    await setMapZoom(p)
    const field = p.locator('#field')
    const view = () => field.evaluate((el) => ({ transform: el.style.transform, width: el.style.width, height: el.style.height }))
    const before = await view()
    const mapAndFloor = [await p.locator('#area strong').innerText(), await p.locator('[data-act="floor"]').innerText()]
    const guides = p.locator('#markers [data-has-guide="1"]')
    await guides.first().click()
    await p.locator('#bubble.has-guide').waitFor()
    await p.locator('#bubble').getByText('新手上路 · Emercom 站点').waitFor()
    await p.locator('#bubble').getByText('远景确认救护车与白色医疗帐篷').waitFor()
    await p.locator('#bubble img.guide-image').waitFor()
    assert.ok(await waitImage(p, '#bubble img.guide-image'))
    assert.match(await p.locator('#bubble').innerText(), /1 \/ 2/)
    await p.locator('#bubble [data-act="open-guide"]').first().click()
    await p.locator('#lightbox[open]').waitFor()
    assert.ok(await waitImage(p, '#lbImage img.guide-image'))
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    assert.match(await p.locator('#lbTitle').innerText(), /Emercom/)
    assert.equal(await p.locator('#lbFloor').innerText(), '地面层')
    assert.match(await p.locator('#lbDetails').innerText(), /远景：救护车/)
    assert.ok(await p.locator('#lightbox [data-act="ext"]', { hasText: '查看 Wiki' }).count())
    const next = () => p.locator('#lightbox [data-lb="next"]').click()
    const prev = () => p.locator('#lightbox [data-lb="prev"]').click()
    await next()
    assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    assert.match(await p.locator('#lbDetails').innerText(), /近景：沿箭头/)
    await p.keyboard.press('ArrowRight')
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.keyboard.press('ArrowLeft')
    assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    await p.locator('#lightbox [data-lb-idx="0"]').click()
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 2')
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.deepEqual(await view(), before)
    assert.deepEqual([await p.locator('#area strong').innerText(), await p.locator('[data-act="floor"]').innerText()], mapAndFloor)
    assert.equal(await p.locator('#bubble').isVisible(), true)

    await goMap(p, 'ground-zero')
    const kord = p.locator('#markers [data-has-guide="1"]').nth(1)
    const ags = p.locator('#markers [data-has-guide="1"]').nth(2)
    assert.equal(await p.locator('#markers [data-has-guide="1"]').count(), 3)
    await kord.click()
    await p.locator('#bubble').getByText('打靶训练 · KORD 机枪').waitFor()
    await ags.first().click()
    await p.locator('#bubble').getByText('打靶训练 · AGS 榴弹发射器').waitFor()

    await openTask(p, '油料快车', taskId.oil)
    await click(p, '#dialog [data-act="pin:' + taskId.oil + '"]')
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'customs')
    const goalMarks = p.locator('#markers button[title="油料快车"]')
    await p.waitForFunction(() => document.querySelectorAll('#markers button[title="油料快车"]').length === 4)
    assert.equal(await goalMarks.count(), 4)
    const guideMarks = p.locator('#markers button[title="油料快车"][data-has-guide="1"]')
    assert.equal(await guideMarks.count(), 2)
    const firstImages = []
    const bubbleTitles = []
    for (const mark of await guideMarks.all()) {
      await mark.click()
      await p.locator('#bubble.has-guide').waitFor()
      assert.match(await p.locator('#bubble img').getAttribute('src'), /^task-guides\/customs\//)
      assert.ok(await waitImage(p, '#bubble img.guide-image'))
      firstImages.push(await p.locator('#bubble img').getAttribute('src'))
      bubbleTitles.push(await p.locator('#bubble .bubble-sub').innerText())
    }
    assert.equal(new Set(firstImages).size, 2)
    assert.equal(new Set(bubbleTitles).size, 2)
    const without = p.locator('#markers button[title="油料快车"]:not([data-has-guide="1"])')
    assert.equal(await without.count(), 2)
    await without.first().click()
    assert.equal(await p.locator('#bubble img.guide-image').count(), 0)

    await g.setViewport(390, 844)
    await openTask(p, '打靶训练', taskId.shooting)
    assert.equal(await p.locator('#dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth + 2), true)
    await click(p, '#dialog [data-act="close"]')
    await kord.click()
    await p.locator('#bubble.has-guide').waitFor()
    assert.equal(await p.locator('#bubble').evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1), true)
    await p.locator('#bubble img.guide-image').click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lightbox').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1
    }), true)
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    const overflow = await p.evaluate(() => [...document.querySelectorAll('#bubble, #lightbox[open], #dialog[open], #dialog .inside')]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.id || el.className, el.scrollWidth, el.clientWidth]))
    assert.deepEqual(overflow, [])
    assert.deepEqual(external, [])
    assert.ok(guideResponses.length >= 8)
    assert.ok(guideResponses.filter(([, status]) => status === 200).every(([, , csp]) => csp === CSP_HEADER))
    assert.ok(guideResponses.filter(([, status]) => status === 404).length >= 2)
    assert.deepEqual(errors, [])
    console.log('Task guides same-origin assets, wiki/keys, map bubble, lightbox, multi-point matching and narrow layout passed')
  } finally {
    await g.close()
  }
}

async function verifyOverrides() {
  const root = mkdtempSync(join(tmpdir(), 'guide-overrides-'))
  const dataDir = join(root, 'data')
  const guides = join(dataDir, 'task-guides')
  mkdirSync(guides, { recursive: true })
  const changed = structuredClone(originalIndex)
  changed.entries[0].title = '本地覆写 · Emercom'
  changed.entries[0].summary = '来自 data 目录的本地说明。'
  writeFileSync(join(guides, 'index.json'), JSON.stringify(changed))
  mkdirSync(join(guides, 'ground-zero'), { recursive: true })
  copyFileSync(join(webRoot, 'task-guides', changed.entries[0].images[1].src), join(guides, changed.entries[0].images[0].src))
  const g = await launchDesktopGuide({ dataDir })
  try {
    const p = g.page
    p.setDefaultTimeout(10000)
    await openTask(p, '新手上路', taskId.emergent)
    await click(p, '#dialog [data-act="pin:' + taskId.emergent + '"]')
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'ground-zero')
    await p.locator('#markers [data-has-guide="1"]').first().click()
    await p.locator('#bubble').getByText('本地覆写 · Emercom').waitFor()
    assert.match(await p.locator('#bubble').innerText(), /来自 data 目录的本地说明/)
    assert.ok(await waitImage(p, '#bubble img.guide-image'))
    const sources = await p.evaluate(async () => {
      const paths = [
        'task-guides/index.json',
        'task-guides/ground-zero/gz-first-in-line-emercom-01.webp',
        'task-guides/ground-zero/gz-first-in-line-emercom-02.webp',
      ]
      return Promise.all(paths.map(async (path, index) => {
        const response = await fetch(path)
        const body = index ? new Uint8Array(await response.arrayBuffer()) : await response.text()
        return [response.status, response.headers.get('content-security-policy'), body]
      }))
    })
    assert.ok(sources.every(([status, csp]) => status === 200 && csp === CSP_HEADER))
    assert.match(sources[0][2], /本地覆写/)
    assert.deepEqual(Buffer.from(sources[1][2]), imageBytes(originalIndex.entries[0].images[1].src))
    assert.deepEqual(Buffer.from(sources[2][2]), imageBytes(originalIndex.entries[0].images[1].src))
    const allImages = await p.evaluate(async (entries) => Promise.all(entries.flatMap((entry) =>
      entry.images.map(async (image) => {
        const response = await fetch('task-guides/' + image.src)
        return [response.status, response.headers.get('content-security-policy')]
      }))), originalIndex.entries)
    assert.equal(allImages.length, 10)
    assert.ok(allImages.every(([status, csp]) => status === 200 && csp === CSP_HEADER))
    assert.deepEqual(g.pageErrors, [])
  } finally {
    await g.close()
    rmSync(root, { force: true, recursive: true })
  }
}
await verifyMain()
await verifyOverrides()

