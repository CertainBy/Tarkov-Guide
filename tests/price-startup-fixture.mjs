// Install the transport before the real main process starts, so even the first request is local.
import bundle from '../web/prices.json' with { type: 'json' }

const hooks = globalThis.__tarkovTestHooks = {
  calls: [],
  time: Date.now(),
  priceNow: () => hooks.time,
  fetchPrices(url) {
    hooks.calls.push(url)
    return new Promise((resolve, reject) => {
      hooks.respond = (price, scan) => {
        delete hooks.respond
        if (!price) return reject(new Error('offline'))
        const items = Object.keys(bundle.prices).map((id) => ({
          id, types: [], lastScan: new Date(scan).toISOString(), lastLowPrice: price,
        }))
        resolve(Response.json({ data: { items } }))
      }
    })
  },
}
await import('../electron/main.mjs')
