import { strict as assert } from 'node:assert'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import reference from '../web/reference.json' with { type: 'json' }
import prices from '../web/prices.json' with { type: 'json' }
import { launchDesktopGuide } from './guide-fixture.mjs'

const gpu = '57347ca924597744596b4e71'
const gpuTrader = reference.traders[prices.prices[gpu].trader.id]
const guide = await launchDesktopGuide({ width: 1280, height: 800 })
const p = guide.page
mkdirSync('.work', { recursive: true })

try {
  p.setDefaultTimeout(5000)
  const errors = []
  await p.route('https://static.wikia.nocookie.net/**', (route) => route.abort())
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (req) => {
    const u = req.url()
    if (
      !u.startsWith('app://guide/') &&
      !u.startsWith('blob:app://guide/') &&
      !u.startsWith('data:') &&
      !u.startsWith('https://static.wikia.nocookie.net/')
    ) {
      errors.push(u)
    }
  })
  const action = (a) => p.locator('[data-act="' + a + '"]').first()
  const click = (a) => action(a).click()
  const snap = (name) => p.screenshot({ path: '.work/ref-' + name + '.png' })

  await guide.setStatusMock({ count: 0, tasks: {} })
  await p.reload({ waitUntil: 'domcontentloaded' })
  await action('market').waitFor()
  assert.equal(await action('market').count(), 1)
  assert.equal(await action('hideout').count(), 0)
  assert.equal(await action('stock').count(), 0)
  await click('market')
  assert.equal(await p.locator('#marketUsage').count(), 0)
  await p.fill('#marketSearch', 'GPU')
  const detail = p.locator('#refDetail')
  assert.match(await detail.innerText(), /显示卡/)
  assert.match(await detail.innerText(), /Graphics card/i)
  assert.ok((await detail.innerText()).includes(gpuTrader))
  assert.doesNotMatch(await detail.innerText(), /任务用途|藏身处升级|半导体危机/)
  assert.equal(await p.locator('#refList [data-id]').first().getAttribute('data-id'), gpu)
  await snap('gpu')
  await click('close')

  const sample = structuredClone(prices)
  const value = sample.prices[gpu]
  value.trader = { id: '54cb57776803fa99248b456e', rub: 100980, amount: 100980, currency: 'RUB' }
  value.low = 300000
  value.scan = Date.now()
  const bolts = '57347c5b245977448d35f6e1'
  sample.prices[bolts] = { blocked: false, low: null, average: null, trader: null, scan: null }

  await guide.setHook((_e, initial) => {
    globalThis.__tarkovTestHooks._sample = initial
    globalThis.__tarkovTestHooks._updating = false
    globalThis.__tarkovTestHooks.getPrices = () => structuredClone(globalThis.__tarkovTestHooks._sample)
    globalThis.__tarkovTestHooks.updatePrices = async () => {
      if (globalThis.__tarkovTestHooks._delayed) {
        return new Promise((resolve) => {
          globalThis.__tarkovTestHooks._resolveDelayed = () =>
            resolve(structuredClone(globalThis.__tarkovTestHooks._sample))
        })
      }
      if (!globalThis.__tarkovTestHooks._updating) throw new Error('offline')
      return structuredClone(globalThis.__tarkovTestHooks._sample)
    }
  }, sample)

  await p.reload({ waitUntil: 'domcontentloaded' })
  await action('market').waitFor()
  await click('market')
  await p.fill('#marketSearch', 'GPU')
  assert.equal(await p.locator('#refList [data-id]').count(), 1)
  assert.equal(await detail.locator('.estimate strong').innerText(), '₽150,000')
  await click('ref:update')
  await p.getByText(/更新失败，网络连接失败，请检查网络或代理后重试 · 保留本地报价/).waitFor()
  assert.equal(await action('ref:update').innerText(), '重试更新')
  assert.equal(await detail.locator('.estimate strong').innerText(), '₽150,000')

  value.scan = Date.now() - 86410000
  sample.asOf += 60000
  const scannedAt = new Date(2026, 1, 3, 4, 5).getTime()
  sample.prices[bolts].scan = scannedAt
  sample.prices['59e690b686f7746c9f75e848'].scan = scannedAt
  await guide.setHook((_e, next) => {
    globalThis.__tarkovTestHooks._sample = next
    globalThis.__tarkovTestHooks._updating = true
  }, sample)
  await click('ref:update')
  await p.getByText(/已更新 · 最新扫描/).waitFor()
  assert.equal(await action('ref:update').innerText(), '更新报价')
  assert.match(await detail.innerText(), /报价已过期/)
  assert.equal(await detail.locator('.estimate strong').innerText(), '₽50,490')
  await p.fill('#marketSearch', '螺栓')
  assert.match(await detail.innerText(), /暂无跳蚤报价 · 上次扫描 · 2026.02.03 04:05/)
  assert.doesNotMatch(await detail.innerText(), /₽0/)
  await p.fill('#marketSearch', '5.56 M995')
  assert.match(await detail.innerText(), /跳蚤市场禁售 · 上次扫描 · 2026.02.03 04:05/)

  // Delayed in-flight quote update survives closing and reopening market dialog
  await guide.setHook((_event, bolts) => {
    globalThis.__tarkovTestHooks._sample.prices[bolts].scan = null
    globalThis.__tarkovTestHooks._delayed = true
  }, bolts)
  await click('ref:update')
  await click('close')
  await click('market')
  await p.fill('#marketSearch', '螺栓')
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks._delayed = false
    globalThis.__tarkovTestHooks._resolveDelayed?.()
  })
  await p.getByText(/已查询 · 最新扫描时间未变/).waitFor()
  assert.match(await detail.innerText(), /螺栓/)
  await p.waitForFunction(() => document.querySelector('#refDetail .ref-note')?.textContent.trim() === '暂无跳蚤报价')

  await p.clock.setFixedTime(new Date(value.scan + 23 * 3600000))
  await p.fill('#marketSearch', 'GPU')
  assert.match(await p.locator('#refList').innerText(), /150,000/)
  await p.clock.setFixedTime(new Date(value.scan + 24 * 3600000))
  await click('ref:pick:' + gpu)
  assert.equal(await detail.locator('.estimate strong').innerText(), '₽50,490')
  assert.match(await p.locator('#refList').innerText(), /已过期/)
  assert.doesNotMatch(await p.locator('#refList').innerText(), /150,000/)
  await click('close')

  await guide.setHook(() => {
    delete globalThis.__tarkovTestHooks.getPrices
    delete globalThis.__tarkovTestHooks.updatePrices
  })
  await p.reload({ waitUntil: 'domcontentloaded' })
  await action('equipment').waitFor()
  console.log('更新失败、过期、无报价与禁售通过')

  const m995 = '59e690b686f7746c9f75e848',
    m855 = '54527a984bdc2d4e668b4567'
  const plate = '64afc71497cf3a403c01ff38'
  assert.equal(await action('equipment').count(), 1)
  await click('equipment')
  await p.selectOption('#caliber', '5.56×45 NATO')
  await p.fill('#minPen', '50')
  await p.fill('#minDmg', '40')
  const found = p.locator('#refList [data-id]')
  assert.ok((await found.count()) > 0)
  for (const id of await found.evaluateAll((list) => list.map((el) => el.dataset.id))) {
    const ammo = reference.ammo[id]
    assert.ok(ammo.pen >= 50 && ammo.damage >= 40 && ammo.caliber === '5.56×45 NATO')
  }
  await click('ref:pick:' + m995)
  await click('ref:compare')
  await p.fill('#minPen', '')
  await click('ref:pick:' + m855)
  assert.match(await detail.innerText(), /M995/)
  assert.match(await detail.innerText(), /M855/)
  assert.match(await detail.innerText(), /53/)
  assert.match(await detail.innerText(), /31/)
  await snap('ammo')
  await click('ref:reset')
  await p.selectOption('#caliber', '12/70')
  await p.selectOption('#pellets', '8')
  await click('ref:pick:560d5e524bdc2d25448b4571')
  assert.match(await detail.innerText(), /39 × 8/)
  await click('ref:armor')
  await p.selectOption('#armorKind', '防弹衣')
  await p.fill('#gearSearch', '6B43')
  await click('ref:pick:545cdb794bdc2d3a198b456a')
  assert.match(await detail.innerText(), /固定防护/)
  assert.match(await detail.innerText(), /3 级/)
  await snap('armor')
  await click('ref:plates:0')
  assert.equal(await found.count(), reference.armor['545cdb794bdc2d3a198b456a'].slots[0].plates.length)
  await p.selectOption('#armorRating', '6')
  await click('ref:pick:' + plate)
  assert.match(await detail.innerText(), /陶瓷/)
  await click('ref:value:' + plate)
  assert.match(await detail.innerText(), /Granit Br5/)
  await click('ref:gear:' + plate)
  assert.match(await detail.innerText(), /陶瓷/)
  await click('ref:back')
  await click('ref:back')
  await click('ref:back')
  assert.equal(await p.inputValue('#gearSearch'), '6B43')
  await click('ref:reset')
  await p.fill('#gearSearch', 'Hexgrid')
  assert.match(await detail.innerText(), /无固定防护/)
  await click('close')
  console.log('弹药筛选对照、霰弹、护甲分区、兼容插板与双向查价跳转通过')

  let backupSeq = 0
  const getBackup = async () => {
    const out = join(guide.root, `backup-${++backupSeq}.json`)
    await guide.setExportPath(out)
    await click('settings')
    await click('export')
    await p.locator('#toast').filter({ hasText: '已导出备份' }).waitFor()
    return JSON.parse(readFileSync(out, 'utf8'))
  }
  const restore = async (backupObj) => {
    await guide.setImportPayload({ cancelled: false, text: JSON.stringify(backupObj) })
    const reload = p.waitForEvent('load')
    await click('import')
    await guide.confirmPrompt()
    await reload
    await action('settings').waitFor()
  }

  const backup = await getBackup()
  assert.equal(backup.format, 1)
  assert.equal(backup.state.prices, undefined)
  assert.equal('hideout' in backup.state, false)

  const task = '657315ddab5a49b71f098853'
  const corrupt = structuredClone(backup)
  corrupt.state.manual[task] = { status: 'active', ticks: { g0: -1 } }
  await guide.setImportPayload({ cancelled: false, text: JSON.stringify(corrupt) })
  await click('import')
  const errText = await guide.confirmPrompt()
  assert.match(errText, /备份无效/)

  const legacy = structuredClone(backup)
  legacy.state.hideout = { levels: { bench: 1 }, targets: { bench: 2 }, held: { 'bench-2-bolts-0': 3 } }
  legacy.state.manual[task] = { status: 'active', note: '保留笔记', ticks: { g0: 1 }, held: { g0: 2 } }
  legacy.state.pins = [task]
  await restore(legacy)
  await click('tasks')
  await click('filter:pins')
  await click('open:' + task)
  assert.equal(await p.inputValue('#note'), '保留笔记')
  await click('close')
  const exportedClean = await getBackup()
  assert.equal('hideout' in exportedClean.state, false)
  assert.equal('held' in exportedClean.state.manual[task], false)
  assert.equal(exportedClean.state.manual[task].note, '保留笔记')
  assert.deepEqual(exportedClean.state.manual[task].ticks, { g0: 1 })
  await click('close')
  console.log('无效备份被拒，含 hideout/held 的旧备份成功导入并清洗不再写回')

  // Narrow viewport + missing previews/prices fallback
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks.getPrices = async () => {
      throw new Error('prices failed')
    }
  })
  await guide.setAssetOverride('/reference-previews.json', { abort: true })
  await guide.setViewport(390, 844)
  await p.reload({ waitUntil: 'domcontentloaded' })
  await action('market').waitFor()
  const fits = async () => {
    const overflow = await p
      .locator('header, dialog[open], .ref-toolbar, #refDetail, #refList, .modalhead')
      .evaluateAll((els) =>
        els.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map((e) => e.id || e.className),
      )
    assert.deepEqual(overflow, [])
  }
  await click('market')
  await p.fill('#marketSearch', '显卡')
  await click('ref:pick:' + gpu)
  assert.match(await detail.innerText(), /Graphics card/i)
  assert.ok((await detail.innerText()).includes(gpuTrader))
  await fits()
  await click('ref:list')
  assert.equal(await p.inputValue('#marketSearch'), '显卡')
  await fits()
  await click('close')
  await click('equipment')
  await p.fill('#gearSearch', '556 M995')
  await click('ref:pick:' + m995)
  assert.equal(await detail.locator('.item-image svg').count(), 1)
  await fits()
  await click('ref:list')
  await click('ref:armor')
  await click('ref:pick:545cdb794bdc2d3a198b456a')
  await click('ref:plates:0')
  await fits()
  await click('ref:back')
  assert.match(await detail.innerText(), /6B43/)
  await click('close')
  console.log('窄屏导航、资料回退、缺图可用通过')

  assert.deepEqual(errors, [])
  console.log('Electron 物品价值与装备端到端验证通过')
} finally {
  await guide.close()
}
