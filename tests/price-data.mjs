import bundle from '../web/prices.json' with { type: 'json' }

// An API-shaped response with the same roster, flea restrictions and traders as the bundle.
export function priceItems(price, scan) {
  return Object.entries(bundle.prices).map(([id, { blocked, trader }]) => ({
    id, types: blocked ? ['noFlea'] : [], lastScan: new Date(scan).toISOString(), lastLowPrice: price,
    sellToTrader: trader ? [{
      trader: trader.id, priceRUB: trader.rub, price: trader.amount, currency: trader.currency,
    }] : [],
  }))
}
