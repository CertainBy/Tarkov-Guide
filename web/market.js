const positive = (v) => (Number.isFinite(v) && v > 0 ? v : null)

export function priceUpdateLabel(result) {
  if (result === 'reused') return '沿用一分钟内的查询结果'
  if (result === 'sameScan') return '已查询 · 最新扫描时间未变'
  return '已更新'
}

// Both the bundled snapshot and manual price updates use the same PvE fields.
export function priceSnapshot({ items }) {
  const prices = {}
  let asOf = 0
  for (const item of Object.values(items)) {
    if (!/^[a-z0-9]{24}$/.test(item.id) || Object.hasOwn(prices, item.id) || !Array.isArray(item.types)) {
      throw Error('Invalid PvE item')
    }
    let trader = null
    for (const offer of item.sellToTrader ?? []) {
      if (positive(offer.priceRUB) > (trader?.rub ?? 0))
        trader = { id: offer.trader, rub: offer.priceRUB, amount: offer.price, currency: offer.currency }
    }
    const scan = Date.parse(item.lastScan) || null
    asOf = Math.max(asOf, scan ?? 0)
    const blocked = item.types.includes('noFlea')
    prices[item.id] = {
      blocked,
      low: blocked ? null : positive(item.lastLowPrice),
      average: blocked ? null : positive(item.avg24hPrice),
      scan,
      trader,
    }
  }
  return { asOf, prices }
}

export function quote(item, price = {}, now = Date.now()) {
  const { low = null, average = null, scan = null, trader = null, blocked = false } = price
  const slots = item.width * item.height
  const expires = (low || average) && scan ? scan + 86400000 : null
  const stale = !!(low || average) && (!expires || now >= expires)
  const flea = stale ? null : (low ?? average)
  const best = Math.max(flea ?? 0, trader?.rub ?? 0)
  const slotValue = (value) => (slots > 0 && value ? Math.round(value / slots) : null)
  const perSlot = slotValue(best)
  const basis = perSlot === null ? null : best === trader?.rub ? '商人回收' : low ? '跳蚤低价' : '24 小时均价'
  return {
    low,
    average,
    scan,
    trader,
    blocked,
    stale,
    expires,
    basis,
    perSlot,
    traderSlot: slotValue(trader?.rub),
  }
}
