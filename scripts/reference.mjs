/** Build the offline PvE catalog. Run after python scripts/fetch.py --reference. */
import { readFileSync, writeFileSync } from 'node:fs'
import { priceSnapshot } from '../web/market.js'
import { equipment } from './equipment.mjs'

const work = process.env.TARKOV_WORK_DIR || '.work'
const load = (name) => JSON.parse(readFileSync(work + '/' + name + '.json', 'utf8')).data
const save = (name, value) => writeFileSync('web/' + name + '.json', JSON.stringify(value))
const raw = load('items')
const zh = load('items_zh')
const en = load('items_en')
const traderZh = load('traders_zh')
const traderEn = load('traders_en')
const traders = {}
for (const { id, name } of Object.values(load('traders'))) traders[id] = traderZh[name] || traderEn[name]

function category(item) {
  const key = raw.handbookCategories[item.handbookCategories.at(-1)]?.name
  const label = (zh[key] || en[key] || '').replace('[!]', '').trim()
  return label || '其他'
}

const items = {}
for (const item of Object.values(raw.items)) {
  const { id, name, shortName, width, height, stackMaxSize } = item
  items[id] = {
    name: zh[name] || en[name],
    en: en[name] || zh[name],
    short: zh[shortName],
    abbr: en[shortName],
    group: category(item),
    width,
    height,
    stack: stackMaxSize,
  }
}

const prices = priceSnapshot(raw)
save('reference', { items, traders, ...equipment(raw.items, zh) })
save('prices', prices)
console.log(Object.keys(items).length, 'items. Last PvE scan', new Date(prices.asOf).toISOString())
