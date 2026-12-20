import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { priceSnapshot } from './web/market.js'

const source = 'https://json.tarkov.dev/pve/items'

function usable(next, previous) {
  if (!Number.isFinite(next?.asOf) || next.asOf < previous.asOf || !next.prices) return false
  const ids = Object.keys(previous.prices)
  const known = ids.filter((id) => typeof next.prices[id]?.blocked === 'boolean')
  // Allow small roster changes, but never replace the catalog with a partial response.
  return known.length >= ids.length * 0.95 && known.some((id) => next.prices[id].low)
}

// No player or request data is needed here. Never fetch on startup or during log polling.
export function priceFeed({ bundle, cache, request = fetch }) {
  let saved,
    pending,
    lastFetch = 0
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
    mkdirSync(dirname(cache), { recursive: true })
    writeFileSync(cache + '.part', JSON.stringify(next))
    renameSync(cache + '.part', cache)
    saved = next
    lastFetch = Date.now()
    return saved
  }

  return {
    current,
    update() {
      if (Date.now() - lastFetch < 60000) return Promise.resolve(saved)
      pending ??= download().finally(() => {
        pending = null
      })
      return pending
    },
  }
}
