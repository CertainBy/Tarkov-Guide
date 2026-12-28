import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CSP_HEADER } from '../src/protocol-assets.mjs'
import { launchDesktopGuide } from './guide-fixture.mjs'

const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
const tasks = JSON.parse(readFileSync(join(webRoot, 'tasks.json'), 'utf8'))
const taskById = new Map(tasks.map((task) => [task.id, task]))
const taskId = {
  emergent: '657315ddab5a49b71f098853', shooting: '657315df034d76585f032e01',
  quick: '657315e270bb0b8dba00cc48', oil: '59c124d686f774189b3c843f', teller: '5967725e86f774601a446662',
}
const taskName = (id) => taskById.get(id)?.name || id
const goalId = (id, index = 0) => taskById.get(id)?.goals?.[index]?.id
const validWebp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==', 'base64')
const remote = (name) => `https://static.wikia.nocookie.net/escapefromtarkov_gamepedia/images/a/ab/${name}.jpg/revision/latest?cb=guide-test`
const fixtureIndex = {
  format: 1,
  updatedAt: '2026-12-25',
  entries: [
    { id: 'emergent', taskId: taskId.emergent, goalId: goalId(taskId.emergent), map: 'ground-zero', anchor: [156.2, -83.59, 25.5], title: 'Emercom field reference', summary: 'Clinic tent and route marker', floorHint: 'Ground floor', images: [
      { src: 'ground-zero/emergent-local.webp', url: remote('LocalPriority'), caption: 'Local priority', width: 1280, height: 720 },
      { url: remote('Fallback'), caption: 'Remote fallback', width: 1280, height: 720 },
    ] },
    { id: 'emergent-fail-card', taskId: taskId.emergent, goalId: goalId(taskId.emergent, 1), title: 'Supply task reference', images: [{ url: remote('FailCard'), caption: 'Remote retry reference' }] },
    { id: 'emergent-tier4', taskId: taskId.emergent, title: 'Task-level failure reference', images: [{ url: remote('FailLightbox'), caption: 'Task reference retry' }] },
    { id: 'kord', taskId: taskId.shooting, goalId: goalId(taskId.shooting), map: 'ground-zero', anchor: [56.6, 130.6, 32.3], title: 'KORD position', images: [
      { src: 'ground-zero/kord-1.webp', caption: 'KORD overview' }, { src: 'ground-zero/kord-2.webp', caption: 'KORD close view' },
    ] },
    { id: 'ags', taskId: taskId.shooting, goalId: goalId(taskId.shooting, 1), map: 'ground-zero', title: 'AGS position', images: [{ url: remote('FailCard'), caption: 'AGS remote reference' }] },
    { id: 'oil-one', taskId: taskId.oil, goalId: goalId(taskId.oil), map: 'customs', anchor: [429.86, 16.23, 2.7], title: 'Tanker one', images: [{ src: 'customs/oil-1.webp' }] },
    { id: 'oil-two', taskId: taskId.oil, goalId: goalId(taskId.oil), map: 'customs', anchor: [101.45, -14.1, 3.1], title: 'Tanker two', images: [{ src: 'customs/oil-2.webp' }] },
    { id: 'teller-goal', taskId: taskId.teller, goalId: goalId(taskId.teller, 1), title: 'Dorm 214', images: [{ url: remote('Teller1') }, { url: remote('Teller2') }] },
    { id: 'teller-tier4', taskId: taskId.teller, title: 'Task-level gallery', images: [{ url: remote('FailLightbox'), caption: 'Unsplit task reference' }] },
  ],
}

function seedGuides(dataDir, index = fixtureIndex) {
  const dir = join(dataDir, 'task-guides')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index))
  for (const src of index.entries.flatMap((entry) => entry.images.map((image) => image.src).filter(Boolean))) {
    const path = join(dir, src)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, validWebp)
  }
}
const click = (page, selector) => page.locator(selector).first().click()
async function openTask(page, id) {
  await click(page, '[data-act="tasks"]')
  await page.fill('#query', taskName(id))
  await page.locator('#taskrows .row').filter({ hasText: taskName(id) }).first().click()
  await page.locator('#dialog[open]').waitFor()
  await page.locator(`#dialog [data-act="pin:${id}"]`).waitFor()
}
async function goMap(page, map) {
  await click(page, '[data-act="maps"]')
  await click(page, `[data-act="map:${map}"]`)
  await page.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
}
const waitImage = (page, selector) => page.locator(selector).evaluate((img) => img.decode().then(() => img.naturalWidth > 0))
const waitLoaded = (page, selector) => page.locator(selector).waitFor({ state: 'visible' }).then(() => page.waitForFunction((s) => {
  const img = document.querySelector(s)
  return img?.naturalWidth > 0 && img.closest('.guide-media')?.classList.contains('is-loaded')
}, selector))

async function verifyDefaultProtocol() {
  const g = await launchDesktopGuide()
  try {
    const result = await g.page.evaluate(async () => {
      const get = async (path) => { const response = await fetch(path); return { status: response.status, csp: response.headers.get('content-security-policy'), data: path.endsWith('.json') ? await response.json() : null } }
      return { index: await get('task-guides/index.json'), invalid: await Promise.all(['task-guides/x.webp/extra', 'task-guides/a/b/c.webp'].map(get)) }
    })
    assert.equal(result.index.status, 200)
    assert.equal(result.index.csp, CSP_HEADER)
    assert.equal(result.index.data.format, 1)
    assert.ok(Array.isArray(result.index.data.entries))
    assert.deepEqual(result.invalid.map(({ status }) => status), [404, 404])
    assert.deepEqual(g.pageErrors, [])
  } finally { await g.close() }
}

async function verifyOfflineFixtureFlow() {
  const root = mkdtempSync(join(tmpdir(), 'guide-fixture-'))
  const dataDir = join(root, 'data')
  seedGuides(dataDir)
  const g = await launchDesktopGuide({ width: 1280, height: 850, dataDir })
  const p = g.page
  const errors = []
  const outsideRequests = []
  const remoteRequests = []
  let cardRetryReady = false
  let lightboxRetryReady = false
  p.setDefaultTimeout(12000)
  p.on('pageerror', (error) => errors.push(error.message))
  p.on('request', (request) => {
    if (request.url().startsWith('https://static.wikia.nocookie.net/')) remoteRequests.push(request.url())
    else if (!request.url().startsWith('app://guide/') && !/^(data:|blob:app:\/\/guide\/)/.test(request.url())) outsideRequests.push(request.url())
  })
  await p.route('https://static.wikia.nocookie.net/**', async (route) => {
    const url = new URL(route.request().url())
    const lightboxFail = url.pathname.includes('/FailLightbox.jpg')
    const cardFail = url.pathname.includes('/FailCard.jpg')
    const fallback = url.pathname.includes('/Fallback.jpg')
    if (fallback && url.pathname.includes('/scale-to-width-down/')) return route.fulfill({ status: 404, body: 'not scaled' })
    if (lightboxFail && !lightboxRetryReady) await new Promise((resolve) => setTimeout(resolve, 500))
    if ((lightboxFail && !lightboxRetryReady) || (cardFail && !cardRetryReady)) return route.fulfill({ status: 500, body: 'offline fixture failure' })
    return route.fulfill({ status: 200, contentType: 'image/webp', body: validWebp, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  try {
    const loaded = await p.evaluate(async () => { const response = await fetch('task-guides/index.json'); return { status: response.status, csp: response.headers.get('content-security-policy'), data: await response.json() } })
    assert.equal(loaded.status, 200)
    assert.equal(loaded.csp, CSP_HEADER)
    assert.equal(loaded.data.entries.length, fixtureIndex.entries.length)
    const pathResults = await p.evaluate(async () => Promise.all(['task-guides/index.json', 'task-guides/ground-zero/emergent-local.webp', 'task-guides/x.webp/extra', 'task-guides/a/b/c.webp'].map(async (path) => { const response = await fetch(path); return [response.status, response.headers.get('content-security-policy')] })))
    assert.deepEqual(pathResults, [[200, CSP_HEADER], [200, CSP_HEADER], [404, null], [404, null]])

    // Default state: onlineTaskGuides is disabled (no remote Wiki requests) and the settings toggle is temporarily hidden.
    await openTask(p, taskId.emergent)
    assert.equal(await p.locator('.goal-guides .guide-card').count(), 1)
    assert.equal(remoteRequests.length, 0)
    await click(p, '#dialog [data-act="close"]')
    await click(p, '[data-act="settings"]')
    await p.locator('#desktopPrefsBox').waitFor()
    assert.equal(await p.locator('#dialog [data-act="pref:onlineTaskGuides"]').count(), 0)
    await click(p, '#dialog [data-act="close"]')
    await g.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.applyPrefsUpdate({ onlineTaskGuides: true }))
    assert.equal(JSON.parse(readFileSync(g.windowFile, 'utf8')).onlineTaskGuides, true)

    await openTask(p, taskId.quick)
    assert.equal(await p.locator('#dialog').evaluate((el) => el.classList.contains('wide')), false)
    await click(p, '#dialog [data-act="close"]')
    await openTask(p, taskId.teller)
    const detail = p.locator('#dialog')
    await click(p, `#dialog [data-act="pin:${taskId.teller}"]`)
    assert.equal(await detail.evaluate((el) => el.classList.contains('wide')), true)
    assert.equal(await detail.locator('.goal > .goal-guides.multi').count(), 1)
    assert.equal(await detail.locator('.goal > .goal-guides .guide-card').count(), 2)
    assert.equal(await detail.locator('.task-level-guides .guide-card').count(), 1)
    assert.equal(await detail.locator('.goal .task-level-guides').count(), 0)
    const tellerSecond = detail.locator('.goal-guides [data-act="open-guide"][data-slide-index="1"]')
    await tellerSecond.click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.equal(await detail.evaluate((el) => el.open), true)
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.slideIndex), '1')
    const tier4 = p.locator('.task-level-guides')
    assert.match(await tier4.innerText(), /任务实景参考（共 1 张）/)
    assert.equal(await detail.locator('.goal .goal-guides').count(), 1)
    await tier4.locator('[data-act="open-guide"]').click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lbPage').innerText(), '1 / 1')
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    await click(p, '#dialog [data-act="close"]')

    await openTask(p, taskId.oil)
    await click(p, `#dialog [data-act="pin:${taskId.oil}"]`)
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'customs')
    const oilMarkers = p.locator('#markers button[title="' + taskName(taskId.oil) + '"]')
    await p.waitForFunction((title) => document.querySelectorAll(`#markers button[title="${title}"]`).length === 4, taskName(taskId.oil))
    assert.equal(await oilMarkers.count(), 4)
    const oilGuideMarkers = p.locator('#markers button[title="' + taskName(taskId.oil) + '"][data-has-guide="1"]')
    assert.equal(await oilGuideMarkers.count(), 2)
    assert.equal(await oilGuideMarkers.first().evaluate(el => getComputedStyle(el, '::after').content), 'none')
    const oilTitles = []
    for (const oilMarker of await oilGuideMarkers.all()) {
      await oilMarker.click()
      await p.locator('#bubble.has-guide').waitFor()
      oilTitles.push(await p.locator('#bubble .bubble-sub').innerText())
    }
    assert.equal(new Set(oilTitles).size, 2)

    await openTask(p, taskId.emergent)
    const emergentDetail = p.locator('#dialog')
    assert.equal(await emergentDetail.locator('.goal > .goal-guides.multi').count(), 1)
    const images = emergentDetail.locator('.goal').first().locator('.goal-guides img.guide-image')
    assert.equal(await images.count(), 2)
    assert.equal(await images.nth(0).getAttribute('loading'), 'lazy')
    assert.equal(await images.nth(0).getAttribute('referrerpolicy'), 'no-referrer')
    assert.equal(await images.nth(0).getAttribute('src'), 'task-guides/ground-zero/emergent-local.webp')
    const fallbackImage = images.nth(1)
    await fallbackImage.scrollIntoViewIfNeeded()
    await waitLoaded(p, '#dialog .goal .goal-guides .guide-card:nth-child(2) img.guide-image')
    assert.doesNotMatch(await fallbackImage.evaluate((img) => img.src), /scale-to-width-down/)
    assert.match(await fallbackImage.evaluate((img) => img.src), /\/Fallback\.jpg\/revision\/latest\?cb=guide-test$/)
    assert.ok(remoteRequests.some((url) => url.includes('/Fallback.jpg/revision/latest?cb=guide-test')))
    assert.ok(remoteRequests.some((url) => url.includes('/Fallback.jpg/revision/latest/scale-to-width-down/480')))

    const secondCard = emergentDetail.locator('.goal').first().locator('.goal-guides [data-act="open-guide"][data-slide-index="1"]')
    await secondCard.click()
    await p.locator('#lightbox[open]').waitFor()
    assert.equal(await p.locator('#lbPage').innerText(), '2 / 2')
    await waitLoaded(p, '#lbImage img.guide-image')
    assert.ok(remoteRequests.some((url) => url.includes('/Fallback.jpg/revision/latest/scale-to-width-down/1280')))
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })

    const firstGoal = emergentDetail.locator('.goal').first()
    await firstGoal.locator('[data-act^="tick:"]').click()
    const folded = firstGoal.locator('.goal-guides-toggle')
    await folded.waitFor()
    assert.match(await folded.innerText(), /展开实景图（2 张）/)
    await folded.click()
    assert.match(await firstGoal.locator('.goal-guides-toggle').innerText(), /收起实景图（2 张）/)
    assert.equal(await firstGoal.locator('.goal-guides .guide-card').count(), 2)
    const failCard = emergentDetail.locator('.goal-guides img[src*="FailCard"]')
    await failCard.evaluate((img) => img.closest('.guide-media').scrollIntoView())
    await emergentDetail.locator('.guide-media.is-failed .guide-error-box').waitFor()
    assert.match(await emergentDetail.locator('.guide-media.is-failed .guide-error-box').innerText(), /图片加载失败[\s\S]*重试[\s\S]*查看 Wiki/)
    cardRetryReady = true
    await emergentDetail.locator('.guide-media.is-failed [data-act="retry-guide-img"]').click()
    await waitLoaded(p, '.goal-guides img[src*="FailCard"]')
    assert.equal(await p.locator('#lightbox[open]').count(), 0)
    const lightboxErrorImage = emergentDetail.locator('.task-level-guides img.guide-image')
    await lightboxErrorImage.scrollIntoViewIfNeeded()
    const taskCard = emergentDetail.locator('.task-level-guides .guide-open-btn')
    await taskCard.click()
    await p.locator('#lightbox[open]').waitFor()
    await p.locator('#lbImage .guide-error-box').waitFor()
    assert.match(await p.locator('#lbImage .guide-error-box').innerText(), /图片加载失败[\s\S]*重试[\s\S]*查看 Wiki/)
    lightboxRetryReady = true
    await p.locator('#lbImage [data-act="retry-guide-img"]').click()
    await waitLoaded(p, '#lbImage img.guide-image')
    assert.equal(await p.locator('#lightbox[open]').count(), 1)
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    await click(p, '#dialog [data-act="close"]')

    await goMap(p, 'customs')
    const field = p.locator('#field')
    await field.evaluate((el) => { el.style.transform = 'translate(-41px,-27px) scale(1.22)' })
    const before = await field.evaluate((el) => el.style.transform)
    const marker = p.locator('#markers button[title="' + taskName(taskId.teller) + '"]').first()
    await marker.click()
    await p.locator('#bubble.has-guide').waitFor()
    await waitLoaded(p, '#bubble img.guide-image')
    await p.locator('#bubble .guide-open-btn[data-act="open-guide"]').click()
    await p.locator('#lightbox[open]').waitFor()
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    assert.equal(await field.evaluate((el) => el.style.transform), before)
    assert.equal(await p.locator('#bubble').isVisible(), true)

    await g.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.applyPrefsUpdate({ onlineTaskGuides: false }))
    const prefs = JSON.parse(readFileSync(g.windowFile, 'utf8'))
    assert.equal(prefs.onlineTaskGuides, false)
    const remoteCount = remoteRequests.length
    await openTask(p, taskId.emergent)
    assert.equal(await p.locator('.goal-guides .guide-card').count(), 1)
    assert.match(await p.locator('.goal-guides img').first().evaluate((img) => img.src), /app:\/\/guide\/task-guides\/ground-zero\/emergent-local\.webp$/)
    assert.equal(remoteRequests.length, remoteCount)
    await click(p, '#dialog [data-act="close"]')
    await goMap(p, 'customs')
    const localMarker = p.locator('#markers button[title="' + taskName(taskId.teller) + '"]').first()
    await localMarker.click()
    await p.locator('#bubble').waitFor()
    assert.equal(await p.locator('#bubble img.guide-image').count(), 0)
    assert.equal(remoteRequests.length, remoteCount)

    await g.setViewport(390, 844)
    await openTask(p, taskId.emergent)
    assert.equal(await p.locator('#dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth + 2), true)
    await click(p, '#dialog .goal-guides [data-act="open-guide"]')
    await p.locator('#lightbox[open]').waitFor()
    const stamp = new Date(Date.now() - 30000).toISOString()
    const shot = { time: Date.now(), x: 14.5, y: 3, z: -10.97 }
    await g.setStatusMock({ mode: 'pve', raid: { key: 'Sandbox', stamp }, shot, shots: [shot] })
    await g.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.pushStatus('shots'))
    await p.keyboard.press('Escape')
    await p.locator('#lightbox[open]').waitFor({ state: 'hidden' })
    await p.waitForFunction(() => document.querySelector('#xyz')?.textContent.includes('X 14.5'), null, { timeout: 800 })
    await click(p, '#dialog [data-act="close"]')
    const overflow = await p.evaluate(() => [...document.querySelectorAll('#bubble, #lightbox[open], #dialog[open]')].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map((el) => el.id || el.className))
    assert.deepEqual(overflow, [])
    assert.deepEqual(outsideRequests, [])
    assert.deepEqual(errors, [])
  } finally { await g.close(); rmSync(root, { recursive: true, force: true }) }
}

async function verifyOverrides() {
  const root = mkdtempSync(join(tmpdir(), 'guide-overrides-'))
  const dataDir = join(root, 'data')
  const changed = structuredClone(fixtureIndex)
  changed.entries[0].title = 'Local override title'
  seedGuides(dataDir, changed)
  const g = await launchDesktopGuide({ dataDir })
  try {
    const result = await g.page.evaluate(async () => {
      const response = await fetch('task-guides/index.json')
      return { status: response.status, csp: response.headers.get('content-security-policy'), body: await response.text() }
    })
    assert.equal(result.status, 200)
    assert.equal(result.csp, CSP_HEADER)
    assert.match(result.body, /Local override title/)
    assert.deepEqual(g.pageErrors, [])
  } finally { await g.close(); rmSync(root, { recursive: true, force: true }) }
}

await verifyDefaultProtocol()
await verifyOfflineFixtureFlow()
await verifyOverrides()
console.log('Task-guide protocol, offline Wiki loading, goal/task galleries, fallback, retry, settings, map, and narrow-screen E2E passed')
