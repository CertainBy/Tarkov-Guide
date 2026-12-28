import { existsSync, readFileSync } from 'node:fs'
import { writeAtomicSync } from './data-dir.mjs'
import { priceSnapshot } from '../web/market.js'

const source = 'https://json.tarkov.dev/pve/items'
const day = 24 * 60 * 60 * 1000
const clockSkew = 5 * 60 * 1000

const positive = (value) => Number.isFinite(value) && value > 0

function validSnapshot(snapshot) {
  if (!positive(snapshot?.asOf) || !snapshot.prices || Array.isArray(snapshot.prices)) return false
  let newest = 0
  for (const [id, price] of Object.entries(snapshot.prices)) {
    if (!/^[a-z0-9]{24}$/.test(id)) return false
    if (typeof price?.blocked !== 'boolean') return false
    const { low, average, scan, trader } = price
    if ([low, average, scan].some((v) => v != null && !positive(v))) return false
    if (price.blocked && (low || average)) return false
    if (trader != null && (!positive(trader.rub) || !positive(trader.amount) ||
      typeof trader.id !== 'string' || !trader.id || typeof trader.currency !== 'string' || !trader.currency)) return false
    newest = Math.max(newest, scan ?? 0)
  }
  return newest === snapshot.asOf
}

function coverage({ prices, asOf }, ids) {
  const counts = { known: 0, trader: 0, flea: 0, recent: 0, scanned: 0, blocked: 0, tradable: 0 }
  for (const id of ids) {
    const price = prices[id]
    if (!price) continue
    counts.known++
    if (price.trader) counts.trader++
    if (price.low || price.average) {
      counts.flea++
      if (price.scan && price.scan > asOf - day) counts.recent++
    }
    if (price.scan) counts.scanned++
    if (price.blocked) counts.blocked++
    else counts.tradable++
  }
  return counts
}

function usable(next, previous) {
  if (next.asOf < previous.asOf) return false
  // New IDs must not mask missing quotes for items already in the catalog.
  const ids = Object.keys(previous.prices)
  // Measure recent listings relative to each snapshot, even for old offline caches.
  const before = coverage(previous, ids)
  const after = coverage(next, ids)
  return Object.keys(before).every((key) => after[key] * 100 >= before[key] * (key === 'known' ? 95 : 90))
}

// Only an explicit update from the scheduler goes online. Reading the cache stays local.
export function priceFeed({ bundle, cache, request = fetch, now = Date.now }) {
  let bundled,
    saved,
    pending,
    lastFetch = null
  function current() {
    if (!saved) {
      bundled = saved = JSON.parse(readFileSync(bundle, 'utf8'))
      if (existsSync(cache)) {
        try {
          const cached = JSON.parse(readFileSync(cache, 'utf8'))
          if (validSnapshot(cached) && cached.asOf <= now() + clockSkew && usable(cached, saved)) saved = cached
        } catch {
          // Keep the bundled data when the optional cache cannot be read.
        }
      }
    }
    return saved
  }

  async function download() {
    // Chromium otherwise reuses the endpoint's max-age=691200 response across restarts.
    const response = await request(source, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
    })
    if (!response.ok) throw Error(`PvE data unavailable (HTTP ${response.status})`)
    let next
    try {
      const { data, errors } = await response.json()
      if (errors?.length) throw Error('Partial response')
      next = priceSnapshot(data)
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') throw err
      throw Error('Invalid PvE response', { cause: err })
    }
    if (!validSnapshot(next)) throw Error('Invalid PvE response')
    const previous = current()
    const time = now()
    if (next.asOf > time + clockSkew) throw Error('Future PvE scan')
    if (next.asOf < previous.asOf) throw Error('Older PvE scan')
    if (time - next.asOf >= day) throw Error('Expired PvE scan')
    if (!usable(next, previous) || (previous !== bundled && !usable(next, bundled))) {
      throw Error('incomplete PvE prices')
    }
    try {
      writeAtomicSync(cache, JSON.stringify(next))
    } catch (err) {
      throw Error('Cannot save PvE prices', { cause: err })
    }
    saved = next
    lastFetch = now()
    return saved
  }

  return {
    current,
    update({ force = false } = {}) {
      if (pending) return pending
      if (!force && lastFetch !== null) {
        const elapsed = now() - lastFetch
        if (elapsed >= 0 && elapsed < 60000) return Promise.resolve(current())
      }
      // A failed forced refresh must not make a subsequent retry report a cached success.
      lastFetch = null
      pending = download().finally(() => {
        pending = null
      })
      return pending
    },
  }
}
