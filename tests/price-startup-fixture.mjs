// Install the transport before the real main process starts, so even the first request is local.
import { priceItems } from './price-data.mjs'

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
        const items = priceItems(price, scan)
        resolve(Response.json({ data: { items } }))
      }
    })
  },
}
await import('../electron/main.mjs')
