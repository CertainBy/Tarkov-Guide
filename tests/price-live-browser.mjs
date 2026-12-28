// Opt-in network check: node tests/price-live-browser.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { formatDateTime } from '../web/time.js'
import bundled from '../web/prices.json' with { type: 'json' }

const source = 'https://json.tarkov.dev/pve/items'
const gpu = '57347ca924597744596b4e71'
const guide = await launchDesktopGuide()
const file = join(guide.dataDir, 'prices.json')
const disk = () => JSON.parse(readFileSync(file, 'utf8'))

async function openMarket({ page }) {
  await page.locator('[data-act="market"]:visible').first().click()
  await page.fill('#marketSearch', 'GPU')
}

async function checkSnapshot({ page, pageErrors }) {
  const status = await page.evaluate(() => window.tarkovGuide.getPriceStatus())
  const saved = disk()
  assert.equal(status.asOf, saved.asOf)
  assert.ok(saved.asOf >= bundled.asOf)
  const card = saved.prices[gpu]
  const ipc = await page.evaluate(async (id) => (await window.tarkovGuide.getPrices()).prices[id], gpu)
  assert.deepEqual(ipc, card)
  assert.ok(card.low && card.scan)
  const low = '₽' + card.low.toLocaleString('zh-CN')
  assert.equal(await page.locator('#refDetail .ref-stats dd').first().innerText(), low)
  assert.ok((await page.innerText('#refDetail .ref-note')).includes(formatDateTime(card.scan)))
  assert.ok((await page.innerText('#priceClock')).includes(formatDateTime(saved.asOf)))
  assert.deepEqual(pageErrors, [])
  console.log(status.lastTrigger, await page.innerText('#priceClock'), Object.keys(saved.prices).length,
    'GPU', low, formatDateTime(card.scan))
}

try {
  // Warm Chromium's cache with the real cacheable endpoint before the scheduler starts.
  await guide.setHook(async ({ net, session }, url) => {
    const res = await net.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw Error('HTTP ' + res.status)
    await res.arrayBuffer()
    globalThis.priceRequests = []
    session.defaultSession.webRequest.onCompleted({ urls: [url] }, ({ fromCache, statusCode }) => {
      globalThis.priceRequests.push({ fromCache, statusCode })
    })
  }, source)
  await openMarket(guide)
  console.log('内置 GPU', bundled.prices[gpu].low, formatDateTime(bundled.prices[gpu].scan))
  await guide.setHook(() => globalThis.__tarkovDesktopApp.startPriceScheduler())
  await guide.page.locator('#priceClock').filter({ hasText: /已更新|已查询|更新失败/ }).waitFor()
  const status = await guide.page.evaluate(() => window.tarkovGuide.getPriceStatus())
  assert.equal(status.lastError, '')
  assert.equal(status.lastTrigger, 'startup')
  assert.deepEqual(await guide.setHook(() => globalThis.priceRequests), [{ fromCache: false, statusCode: 200 }])
  await checkSnapshot(guide)
  const bytes = readFileSync(file)
  await guide.close({ keepRoot: true })

  const fresh = await launchDesktopGuide({ dataDir: guide.dataDir, userDataDir: guide.userDataDir })
  try {
    const { page } = fresh
    // Only disconnect the price endpoint in this temporary Electron profile.
    await fresh.setHook(({ session }, url) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: [url] }, (_details, done) => done({ cancel: true }))
    }, source)
    await openMarket(fresh)
    await checkSnapshot(fresh)
    await page.click('#priceUpdate')
    await page.locator('#priceClock.red').waitFor()
    assert.deepEqual(readFileSync(file), bytes)
    await checkSnapshot(fresh)
    await fresh.setHook(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null))
    await page.getByRole('button', { name: '重试更新' }).click()
    await page.locator('#priceClock').filter({ hasText: /已更新|已查询/ }).waitFor()
    await checkSnapshot(fresh)
    const result = await page.evaluate(() => window.tarkovGuide.getPriceStatus())
    assert.equal(result.lastTrigger, 'manual')
    assert.equal(result.lastError, '')
    await page.click('#priceUpdate')
    await page.locator('#priceClock').filter({ hasText: '沿用一分钟内的查询结果' }).waitFor()
    assert.equal((await page.evaluate(() => window.tarkovGuide.getPriceStatus())).lastSuccessAt, result.lastSuccessAt)
  } finally {
    await fresh.close()
  }
} finally {
  await guide.close()
}
