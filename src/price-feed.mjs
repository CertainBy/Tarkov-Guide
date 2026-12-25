import { existsSync, readFileSync } from 'node:fs'
import { writeAtomicSync } from './data-dir.mjs'
import { priceSnapshot } from '../web/market.js'

const source = 'https://json.tarkov.dev/pve/items'

function usable(next, previous) {
  if (!Number.isFinite(next?.asOf) || next.asOf < previous.asOf || !next.prices) return false
  const ids = Object.keys(previous.prices)
  const known = ids.filter((id) => typeof next.prices[id]?.blocked === 'boolean')
  // Allow small roster changes, but never replace the catalog with a partial response.
  return known.length >= ids.length * 0.95 && known.some((id) => next.prices[id].low)
}

// Only an explicit update from the scheduler goes online. Reading the cache stays local.
export function priceFeed({ bundle, cache, request = fetch, now = Date.now }) {
  let saved,
    pending,
    lastFetch = null
  function current() {
    if (!saved) {
      saved = JSON.parse(readFileSync(bundle, 'utf8'))
      if (existsSync(cache)) {
        try {
          const cached = JSON.parse(readFileSync(cache, 'utf8'))
          if (usable(cached, saved)) saved = cached
        } catch {
          // Keep the bundled data when the optional cache cannot be read.
        }
      }
    }
    return saved
  }

  async function download() {
    const response = await request(source, { redirect: 'error', signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw Error('PvE data unavailable')
    const next = priceSnapshot((await response.json()).data)
    if (!usable(next, current())) throw Error('Stale or incomplete PvE prices')
    writeAtomicSync(cache, JSON.stringify(next))
    saved = next
    lastFetch = now()
    return saved
  }

  return {
    current,
    update({ force = false } = {}) {
      if (pending) return pending
      if (!force && lastFetch !== null && now() - lastFetch < 60000) return Promise.resolve(current())
      // A failed forced refresh must not make a subsequent retry report a cached success.
      lastFetch = null
      pending = download().finally(() => {
        pending = null
      })
      return pending
    },
  }
}
