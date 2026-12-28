import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CSP_HEADER } from '../src/protocol-assets.mjs'
import previews from '../web/previews.json' with { type: 'json' }
import prices from '../web/prices.json' with { type: 'json' }
import { launchDesktopGuide } from './guide-fixture.mjs'

const gpu = '57347ca924597744596b4e71'
const click = (p, action) => p.locator('[data-act="' + action + '"]:visible').first().click()
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const localTime = (p, stamp) => p.evaluate((ts) => new Date(ts).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
}), stamp)

async function fits(p) {
  const overflow = await p.locator(
    'dialog[open], #inside, .modalhead, .modalhead h2, #priceClock, #settingsPriceStatus, .update-row, #refList',
  ).evaluateAll((els) => els.filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
    .map((el) => [el.id || el.className, el.scrollWidth, el.clientWidth]))
  assert.deepEqual(overflow, [])
}

async function verifyPrices() {
  const interval = 1800
  const launch = {
    entryPoint: fileURLToPath(new URL('./price-startup-fixture.mjs', import.meta.url)),
    extraEnv: { TARKOV_GUIDE_DISABLE_AUTO_PRICE: '0', TARKOV_GUIDE_PRICE_INTERVAL_MS: String(interval) },
  }
  const g = await launchDesktopGuide(launch)
  const p = g.page
  p.setDefaultTimeout(7500)
  const status = () => p.evaluate(() => window.tarkovGuide.getPriceStatus())
  const calls = () => g.setHook(() => globalThis.__tarkovTestHooks.calls.length)
  const respond = (price, scan) => g.setHook((_e, args) => globalThis.__tarkovTestHooks.respond(...args), [price, scan])
  const resume = (time) => g.setHook((_e, stamp) => {
    globalThis.__tarkovTestHooks.time = stamp
    return globalThis.__tarkovDesktopApp.triggerPowerResume()
  }, time)
  const firstScan = Math.max(Date.now(), prices.asOf)
  const nextScan = firstScan + 60000
  const file = join(g.dataDir, 'prices.json')
  const toggle = 'pref:priceAutoRefresh'
  const toggleButton = p.locator('[data-act="' + toggle + '"]')
  try {
    // The UI can be used while the first network response is still pending.
    await click(p, 'market')
    await p.fill('#marketSearch', 'GPU')
    await p.locator('#priceUpdate:disabled').waitFor()
    assert.equal((await status()).lastTrigger, 'startup')
    assert.equal(await calls(), 1)
    await respond(600000, firstScan)
    await p.locator('#refDetail .estimate strong').filter({ hasText: '₽300,000' }).waitFor()
    assert.ok((await p.innerText('#priceClock')).includes(await localTime(p, firstScan)))
    assert.equal(read(file).prices[gpu].low, 600000)
    assert.equal((await status()).asOf, firstScan)
    await click(p, 'close')
    await click(p, 'settings')
    await p.locator('#settingsPriceUpdate:disabled').waitFor()
    assert.equal((await status()).lastTrigger, 'timer')
    assert.equal(await calls(), 2)
    await respond(700000, nextScan)
    await p.locator('#priceCatalogSummary').filter({ hasText: await localTime(p, nextScan) }).waitFor()
    const successful = await status()
    assert.equal(successful.nextRefreshAt, successful.lastSuccessAt + interval)
    assert.equal(await resume(successful.nextRefreshAt - interval + 10), false)
    assert.equal((await status()).nextRefreshAt, successful.nextRefreshAt)
    assert.equal(await calls(), 2)
    assert.equal(await resume(successful.nextRefreshAt), true)
    assert.equal(await calls(), 3)
    assert.equal((await status()).lastTrigger, 'resume')
    await p.locator('#settingsPriceUpdate:disabled').waitFor()
    await click(p, toggle)
    await p.locator('[data-act="pref:priceAutoRefresh"]:not(.on)').waitFor()
    assert.equal(read(g.windowFile).priceAutoRefresh, false)
    await respond(null)
    await p.locator('#settingsPriceStatus.red').filter({ hasText: '网络连接失败' }).waitFor()
    assert.equal(await p.innerText('#settingsPriceUpdate'), '重试更新')
    assert.ok((await p.innerText('#settingsPriceStatus')).includes(await localTime(p, nextScan)))
    const failed = await status()
    assert.equal(failed.asOf, nextScan)
    assert.equal(failed.lastAttemptAt, successful.nextRefreshAt)
    assert.equal(failed.nextRefreshAt, null)
    assert.equal(await resume(failed.lastAttemptAt + interval), false)
    assert.equal(read(file).prices[gpu].low, 700000)
    await g.setViewport(390, 844)
    await fits(p)
    await click(p, 'close')
    await click(p, 'market')
    await p.fill('#marketSearch', 'GPU')
    await p.locator('#priceClock.red').filter({ hasText: '网络连接失败' }).waitFor()
    assert.ok((await p.innerText('#priceClock')).includes(await localTime(p, nextScan)))
    assert.equal(await p.innerText('#refList strong.gold'), '350,000')
    await fits(p)
    await click(p, 'close')
    await click(p, 'settings')
    await click(p, 'update-prices-settings')
    await p.locator('#settingsPriceUpdate:disabled').waitFor()
    assert.equal((await status()).lastTrigger, 'manual')
    assert.equal(await calls(), 4)
    await respond(800000, nextScan + 60000)
    await p.locator('#settingsPriceStatus.green').waitFor()
    await click(p, 'update-prices-settings')
    await p.locator('#settingsPriceStatus').filter({ hasText: '沿用一分钟内的查询结果' }).waitFor()
    assert.deepEqual(await g.setHook(() => globalThis.__tarkovTestHooks.calls), Array(4).fill({
      url: 'https://json.tarkov.dev/pve/items', cache: 'no-store', redirect: 'error',
    }))
    await click(p, toggle)
    await p.locator('[data-act="pref:priceAutoRefresh"].on').waitFor()
    assert.equal(read(g.windowFile).priceAutoRefresh, true)
    assert.ok((await status()).nextRefreshAt)
    await toggleButton.click()
    await p.locator('[data-act="pref:priceAutoRefresh"]:not(.on)').waitFor()
    assert.equal(read(g.windowFile).priceAutoRefresh, false)
    assert.deepEqual(g.pageErrors, [])
    // A real restart with the same data directory must respect the disabled preference.
    await g.close({ keepRoot: true })
    const fresh = await launchDesktopGuide({ ...launch, dataDir: g.dataDir })
    try {
      await click(fresh.page, 'settings')
      await fresh.page.locator('[data-act="pref:priceAutoRefresh"]:not(.on)').waitFor()
      assert.equal(await fresh.setHook(() => globalThis.__tarkovTestHooks.calls.length), 0)
      assert.equal((await fresh.page.evaluate(() => window.tarkovGuide.getPriceStatus())).asOf, nextScan + 60000)
      await click(fresh.page, 'close')
      await click(fresh.page, 'market')
      await fresh.page.fill('#marketSearch', 'GPU')
      assert.equal(await fresh.page.innerText('#refDetail .estimate strong'), '₽400,000')
      assert.ok((await fresh.page.innerText('#refDetail .ref-note')).includes(await localTime(fresh.page, nextScan + 60000)))
      assert.equal(await fresh.setHook(() => globalThis.__tarkovTestHooks.calls.length), 0)
      assert.deepEqual(fresh.pageErrors, [])
    } finally {
      await fresh.close()
    }
    console.log('D7 启动、定时与唤醒刷新、报价推送、失败保留缓存、手动重试和偏好跨重启通过')
  } finally {
    await g.close()
  }
}

async function verifyIcons() {
  const g = await launchDesktopGuide()
  const p = g.page
  p.setDefaultTimeout(7500)
  const external = []
  p.on('request', (req) => {
    if (!/^(app:\/\/guide\/|data:|blob:app:\/\/guide\/)/.test(req.url())) external.push(req.url())
  })
  const image = Object.values(previews)[0]
  const iconFile = (id) => join(g.dataDir, 'icons', id + '.webp')
  const icon = (id) => p.locator('#refList [data-icon-id="' + id + '"]')
  const report = () => g.setHook(() => globalThis.__tarkovTestHooks.report)
  const reset = () => g.setHook(() => {
    globalThis.__tarkovTestHooks.report = { calls: [], sources: {}, active: 0, peak: 0 }
  })
  const settled = async () => {
    await p.waitForFunction(() => {
      const list = document.querySelector('#refList')
      if (!list?.children.length) return false
      const { top, bottom } = list.getBoundingClientRect()
      return [...list.querySelectorAll('[data-icon-state="loading"]')].every((el) => {
        const rect = el.getBoundingClientRect()
        return rect.bottom < top - 120 || rect.top > bottom + 120
      })
    })
  }
  try {
    // Drop bundled previews to force a full viewport of eligible items, including both list and detail.
    await g.setAssetOverride('/previews.json', { body: '{}' })
    await g.setAssetOverride('/reference-previews.json', { body: '{}' })
    await reset()
    await g.setHook((_e, base64) => {
      const hooks = globalThis.__tarkovTestHooks
      const cache = globalThis.__tarkovDesktopApp.getItemIconCache()
      const original = cache.resolve
      cache.resolve = async (id) => {
        const result = await original(id)
        hooks.report.sources[id] = result.source || result.reason
        return result
      }
      hooks.fetchIcon = async (url) => {
        const r = hooks.report
        r.calls.push(url)
        r.peak = Math.max(r.peak, ++r.active)
        try {
          await new Promise((resolve) => setTimeout(resolve, 50))
          if (url.includes(hooks.invalid)) return new Response('<html>bad image</html>')
          if (url.includes(hooks.missing)) return new Response(null, { status: 404 })
          return new Response(Buffer.from(base64, 'base64'), { headers: { 'Content-Type': 'image/webp' } })
        } finally {
          r.active--
        }
      }
    }, image)
    const responses = await p.evaluate(async () => {
      const paths = ['/', '/icons/' + 'z'.repeat(24) + '.webp', '/icons/../window.json',
        '/icons/..%2fstate.json', '/icons/%2e%2e%5cprices.json', '/icons/x.webp', '/icons/a/b.webp']
      return Promise.all(paths.map(async (path) => {
        const res = await fetch('app://guide' + path)
        return [res.status, res.headers.get('content-security-policy')]
      }))
    })
    assert.deepEqual(responses[0], [200, CSP_HEADER])
    assert.deepEqual(responses.slice(1).map(([status]) => status), [404, 404, 404, 404, 404, 404])
    assert.deepEqual((await report()).calls, [])
    await click(p, 'market')
    await p.locator('#refDetail [data-icon-state="loaded"] img').waitFor()
    await settled()
    const src = 'app://guide/icons/' + gpu + '.webp'
    assert.equal(await p.locator('#refDetail img').getAttribute('src'), src)
    assert.equal(await icon(gpu).locator('img').getAttribute('src'), src)
    assert.ok(await icon(gpu).locator('img').evaluate((img) => img.complete && img.naturalWidth > 0))
    assert.deepEqual(readFileSync(iconFile(gpu)), Buffer.from(image, 'base64'))
    const first = await report()
    assert.equal(first.peak, 4)
    assert.equal(first.active, 0)
    assert.ok(first.calls.length >= 8 && first.calls.length < 50)
    assert.equal(new Set(first.calls).size, first.calls.length)
    assert.ok(first.calls.every((url) => /^https:\/\/assets\.tarkov\.dev\/[a-z0-9]{24}-icon\.webp$/.test(url)))
    const rows = await p.locator('#refList [data-icon-id]').evaluateAll((els) => els.map((el) => el.dataset.iconId))
    const [invalid, missing] = rows.slice(-2)
    assert.equal(await icon(missing).getAttribute('data-icon-state'), 'loading')
    assert.ok(!existsSync(iconFile(missing)))
    assert.equal(await p.evaluate(async (url) => (await fetch(url)).headers.get('content-security-policy'), src), CSP_HEADER)
    await g.setExportPath(iconFile(gpu))
    const blocked = await p.evaluate(() => window.tarkovGuide.exportBackup({}))
    assert.equal(blocked.ok, false)
    assert.match(blocked.error, /不能直接覆盖/)
    await click(p, 'close')
    await reset()
    await g.setHook(async ({ session }) => session.defaultSession.clearCache())
    await p.reload({ waitUntil: 'domcontentloaded' })
    await click(p, 'market')
    await p.locator('#refDetail [data-icon-state="loaded"] img').waitFor()
    await settled()
    const reload = await report()
    assert.equal(reload.sources[gpu], 'disk')
    assert.deepEqual(reload.calls, [])

    await g.setHook((_e, args) => Object.assign(globalThis.__tarkovTestHooks, args) && true, { invalid, missing })
    const scroll = () => p.locator('#refList').evaluate((el) => { el.scrollTop = el.scrollHeight })
    const placeholders = async () => {
      const icons = [icon(invalid), icon(missing)]
      for (const el of icons) {
        await el.locator('svg').waitFor()
        await p.waitForFunction((node) => node.dataset.iconState === 'failed', await el.elementHandle())
        assert.equal(await el.locator('img').count(), 0)
      }
      assert.equal(await icons[0].innerHTML(), await icons[1].innerHTML())
      assert.ok(!existsSync(iconFile(invalid)))
      assert.ok(!existsSync(iconFile(missing)))
    }
    await scroll()
    await placeholders()
    await settled()
    const attempted = (await report()).calls
    assert.deepEqual(attempted.filter((url) => url.includes(missing)), [
      'https://assets.tarkov.dev/' + missing + '-icon.webp',
      'https://assets.tarkov.dev/' + missing + '-grid-image.webp',
    ])
    assert.equal(attempted.filter((url) => url.includes(invalid)).length, 1)
    await click(p, 'close')
    await reset()
    await click(p, 'market')
    await scroll()
    await placeholders()
    const reopened = (await report()).calls
    assert.equal(reopened.filter((url) => url.includes(missing)).length, 0)
    assert.equal(reopened.filter((url) => url.includes(invalid)).length, 1)
    assert.ok(readdirSync(join(g.dataDir, 'icons')).every((name) => /^[a-z0-9]{24}\.webp$/.test(name)))
    assert.deepEqual(external, [])
    assert.deepEqual(g.pageErrors, [])
    console.log('D8 同源懒加载、并发上限、磁盘复用、非法路径、占位图、404 负缓存和 CSP 通过')
  } finally {
    await g.close()
  }
}

await verifyPrices()
await verifyIcons()
