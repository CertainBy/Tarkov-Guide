import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceSnapshot, quote } from '../web/market.js'
import { priceFeed } from '../src/price-feed.mjs'

const now = Date.parse('2026-12-19T13:00Z')
const gpu = {
  id: '57347ca924597744596b4e71',
  width: 2,
  height: 1,
  types: ['barter'],
  lastLowPrice: 500000,
  avg24hPrice: 576846,
  lastScan: '2026-12-19T12:38:04Z',
  sellToTrader: [
    { trader: 'A', priceRUB: 77220, price: 77220, currency: 'RUB' },
    { trader: 'B', priceRUB: 100980, price: 840, currency: 'USD' },
  ],
}
const market = (item) => priceSnapshot({ items: { [item.id]: item } }).prices[item.id]

test('估价比较折算卢布的回收价，按单件占格显示跳蚤与商人价值', () => {
  const result = quote(gpu, market(gpu), now)
  assert.equal(result.low, 500000)
  assert.equal(result.average, 576846)
  assert.equal(result.stale, false)
  assert.deepEqual(result.trader, { id: 'B', rub: 100980, amount: 840, currency: 'USD' })
  assert.equal(result.traderSlot, 50490)
  assert.equal(result.perSlot, 250000)
})

test('禁售、无价和过期三种情况分开；过期的报价保留供核对，每格只用商人价', () => {
  const read = (options) => quote(gpu, market({ ...gpu, ...options }), now)
  const blocked = read({ types: ['noFlea'] })
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.low, null)
  assert.equal(blocked.average, null)
  assert.equal(blocked.perSlot, 50490)
  const missing = read({ lastLowPrice: null, avg24hPrice: 0, sellToTrader: [] })
  assert.equal(missing.blocked, false)
  assert.equal(missing.perSlot, null)
  assert.equal(missing.traderSlot, null)
  assert.equal(missing.stale, false)
  const old = read({ lastScan: '2026-12-18T13:00Z' })
  assert.equal(old.low, 500000)
  assert.equal(old.stale, true)
  assert.equal(old.perSlot, 50490)
  assert.equal(read({ lastScan: null, sellToTrader: [] }).perSlot, null)
  assert.equal(read({ lastLowPrice: null }).perSlot, 288423)
  assert.equal(quote(gpu, undefined, now).perSlot, null)
  assert.equal(quote({ width: 0, height: 2 }, market(gpu), now).perSlot, null)
})

test('本地 PvE 数据包包含全量中英文物品、交易商和带时间的报价', async () => {
  const load = async (file) => (await import('../web/' + file + '.json', { with: { type: 'json' } })).default
  const { items, traders } = await load('reference')
  const { prices, asOf } = await load('prices')
  assert.ok(Object.keys(items).length > 5000)
  assert.ok(asOf > Date.UTC(2025, 1, 1))
  assert.equal(items[gpu.id].abbr, 'GPU')
  assert.equal(items[gpu.id].short, '显卡')
  for (const [id, item] of Object.entries(items)) {
    assert.ok(item.name && item.en && item.width && item.height && item.group, id)
    const price = prices[id]
    assert.ok(price)
    if (price.trader) assert.ok(traders[price.trader.id])
    if (price.blocked) assert.ok(!price.low && !price.average)
    if (price.scan) assert.ok(price.scan <= asOf)
  }
})

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { priceItems } from './price-data.mjs'
import bundled from '../web/prices.json' with { type: 'json' }
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('仅更新时访问固定的 PvE 地址，断网或重启后仍有上次的有效价格', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tarkov-prices-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundle = join(dir, 'prices.json')
  const cache = join(dir, '.local', 'prices.json')
  const snapshot = (item) => priceSnapshot({ items: { [item.id]: item } })
  const latest = { ...gpu, lastLowPrice: 425000, lastScan: '2026-12-19T13:10:04Z' }
  writeFileSync(bundle, JSON.stringify(snapshot(gpu)))
  writeFileSync(join(dir, 'bad.json'), '{')
  const calls = []
  const feed = priceFeed({
    bundle,
    cache,
    now: () => Date.parse(latest.lastScan),
    request: async (url, options) => {
      assert.equal(options.cache, 'no-store')
      assert.equal(options.redirect, 'error')
      assert.ok(options.signal instanceof AbortSignal)
      calls.push([url, options.body])
      return Response.json({ data: { items: { [gpu.id]: latest } } })
    },
  })
  assert.deepEqual(feed.current(), snapshot(gpu))
  assert.deepEqual(calls, [])
  const [updated] = await Promise.all([feed.update(), feed.update()])
  assert.deepEqual(updated, snapshot(latest))
  assert.deepEqual(calls, [['https://json.tarkov.dev/pve/items', undefined]])
  const offline = priceFeed({ bundle, cache, now: () => now + 7 * 86400000, request: () => Promise.reject(Error('offline')) })
  await assert.rejects(offline.update())
  assert.deepEqual(offline.current(), snapshot(latest))
  assert.deepEqual(priceFeed({ bundle, cache: join(dir, 'bad.json') }).current(), snapshot(gpu))
})

test('按注入时钟从成功时刻冷却 60 秒，强制更新跳过冷却，失败后可立即重试', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tarkov-cooldown-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundle = join(dir, 'bundle.json')
  const data = { items: { [gpu.id]: gpu } }
  writeFileSync(bundle, JSON.stringify(priceSnapshot(data)))
  let time = now
  let calls = 0
  const feed = priceFeed({
    bundle, cache: join(dir, 'cache.json'), now: () => time,
    request: async () => {
      if ([3, 5].includes(++calls)) throw Error('offline')
      return Response.json({ data })
    },
  })
  await feed.update()
  time += 59999
  await feed.update()
  assert.equal(calls, 1)
  const forced = feed.update({ force: true })
  assert.equal(feed.update(), forced)
  await forced
  assert.equal(calls, 2)
  time += 60000
  await assert.rejects(feed.update(), /offline/)
  assert.equal(calls, 3)
  await feed.update()
  assert.equal(calls, 4)
  await assert.rejects(feed.update({ force: true }), /offline/)
  await feed.update()
  assert.equal(calls, 6)
  time -= 5000
  await feed.update()
  assert.equal(calls, 7)
})

test('不让旧快照、缺失对应物品或异常报价的响应覆盖本地值', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tarkov-old-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundle = join(dir, 'prices.json'),
    cache = join(dir, 'cache.json')
  const original = priceSnapshot({ items: { [gpu.id]: gpu } })
  writeFileSync(bundle, JSON.stringify(original))
  for (const changes of [{ lastScan: '2025-01-01' }, { id: '1'.repeat(24) }, { types: null }]) {
    const item = { ...gpu, lastScan: '2026-12-19T13:10Z', ...changes }
    const feed = priceFeed({
      bundle,
      cache,
      now: () => now + 600000,
      request: async () => Response.json({ data: { items: { [item.id]: item } } }),
    })
    await assert.rejects(feed.update())
    assert.deepEqual(feed.current(), original)
  }
})

test('保留物品编号但跳蚤价、商人报价、可交易范围或扫描时间严重缺失时不覆盖缓存', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tarkov-incomplete-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cache = join(dir, 'prices.json')
  let items = priceItems(600000, bundled.asOf + 100)
  const options = {
    bundle: 'web/prices.json', cache, now: () => bundled.asOf + 1000,
    request: async () => Response.json({ data: { items } }),
  }
  const feed = priceFeed(options)
  const good = await feed.update()
  const disk = readFileSync(cache)
  for (const loss of [
    { lastLowPrice: null, sellToTrader: [] },
    { lastLowPrice: null },
    { sellToTrader: [] },
    { lastScan: null },
    { lastScan: new Date(bundled.asOf - 86400000).toISOString() },
    { types: ['noFlea'] },
    { types: [] },
  ]) {
    items = priceItems(900000, bundled.asOf + 200)
    for (const item of items) if (item.id !== gpu.id) Object.assign(item, loss)
    await assert.rejects(feed.update({ force: true }), /incomplete/)
    assert.equal(feed.current().asOf, good.asOf)
    assert.deepEqual(readFileSync(cache), disk)
    assert.equal(priceFeed(options).current().asOf, good.asOf)
    writeFileSync(cache, JSON.stringify(priceSnapshot({ items })))
    assert.equal(priceFeed(options).current().asOf, bundled.asOf)
    writeFileSync(cache, disk)
  }
  // Legitimate changes include missing individual quotes, listings and delistings.
  items = priceItems(null, bundled.asOf + 300)
  for (const item of items) item.avg24hPrice = 400000
  Object.assign(items[0], { avg24hPrice: null, sellToTrader: [], lastScan: null })
  items[1].types = ['noFlea']
  items.pop()
  items.push({ ...gpu, id: '1'.repeat(24) })
  const next = await feed.update()
  assert.equal(next.prices[gpu.id].average, 400000)
  assert.equal(next.prices[items[0].id].trader, null)
  assert.equal(next.prices[items[1].id].blocked, true)
  assert.equal(priceFeed(options).current().asOf, next.asOf)
})

test('上游过期、时间超前、响应残缺或写盘失败时保留缓存，可立即重试并离线重启', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'price-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cache = join(dir, 'cache.json')
  const bundle = join(dir, 'bundle.json')
  writeFileSync(bundle, JSON.stringify(priceSnapshot({ items: [gpu] })))
  let time = now
  const data = (scan, low = 410000) => ({
    items: [{ ...gpu, lastScan: new Date(scan).toISOString(), lastLowPrice: low }],
  })
  let response = Response.json({ data: data(time) })
  const options = { bundle, cache, now: () => time, request: async () => response }
  const feed = priceFeed(options)
  const good = await feed.update()
  const bytes = readFileSync(cache)
  time += 2 * 86400000
  for (const [bad, reason] of [
    [Response.json({ data: data(time - 86400000) }), /Expired/],
    [Response.json({ data: data(time + 3600000) }), /Future/],
    [Response.json({ data: data(now - 1) }), /Older/],
    [Response.json({ data: data(time), errors: [{ message: 'partial' }] }), /Invalid/],
    [Response.json({ data: { items: [gpu, gpu] } }), /Invalid/],
    [new Response('<html>'), /Invalid/],
    [new Response(null, { status: 503 }), /HTTP 503/],
  ]) {
    response = bad
    await assert.rejects(feed.update(), reason)
    assert.equal(feed.current(), good)
    assert.deepEqual(readFileSync(cache), bytes)
    assert.deepEqual(priceFeed(options).current(), good)
  }
  mkdirSync(cache + '.part')
  response = Response.json({ data: data(time) })
  await assert.rejects(feed.update(), /Cannot save/)
  assert.equal(feed.current(), good)
  assert.deepEqual(readFileSync(cache), bytes)
  rmSync(cache + '.part', { recursive: true })
  response = Response.json({ data: data(time, 420000) })
  const recovered = await feed.update()
  assert.equal(recovered.prices[gpu.id].low, 420000)
  assert.equal(recovered.prices[gpu.id].scan, time)
  time += 3 * 86400000
  assert.deepEqual(priceFeed(options).current(), recovered)
  assert.equal(quote(gpu, recovered.prices[gpu.id], time).stale, true)
})

test('每格金额和估价依据一致，跳蚤价缺失、过期或低于回收价时注明实际来源', () => {
  const basis = (opts) => quote(gpu, market({ ...gpu, ...opts }), now).basis
  assert.equal(basis({}), '跳蚤低价')
  assert.equal(basis({ lastLowPrice: null }), '24 小时均价')
  assert.equal(basis({ lastLowPrice: 30000 }), '商人回收')
  assert.equal(basis({ lastScan: null }), '商人回收')
  assert.equal(basis({ sellToTrader: [], types: ['noFlea'] }), null)
})
