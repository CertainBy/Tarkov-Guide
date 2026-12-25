import { createHash } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { writeAtomicSync } from './data-dir.mjs'
import { isAllowedExternalUrl } from './protocol-assets.mjs'

const endpoints = ['tasks', 'tasks_zh', 'tasks_en', 'traders', 'traders_en', 'items_zh', 'items_en', 'maps']
const aliases = new Map([
  ['night-factory', 'factory'],
  ['ground-zero-21', 'ground-zero'],
  ['ground-zero-tutorial', 'ground-zero'],
  ['the-lab-dark', 'the-lab'],
])
const supplyGroups = new Map([
  ['giveItem', 'give'], ['giveQuestItem', 'give'], ['buildWeapon', 'give'],
  ['plantItem', 'plant'], ['plantQuestItem', 'plant'], ['mark', 'plant'],
])

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0
const mapSet = (keys) => keys instanceof Set ? keys : new Set(Array.isArray(keys) ? keys : Object.keys(keys))

// Only exact binary ties need correcting to match Python's round().
function roundHalfEven(x, d) {
  if (!Number.isFinite(x)) throw Error('任务目标坐标无效')
  return Math.abs(x * 2 ** (d + 1)) % 2 === 1 ? (Math.round((x * 10 ** d) / 2) * 2) / 10 ** d : +x.toFixed(d)
}

function supplyFor(o) {
  const group = supplyGroups.get(o.type)
  if (!group) return
  const codes = Array.isArray(o.items) && o.items.length > 0 ? o.items : [o.questItem || o.markerItem || o.item]
  const flags = []
  if (o.foundInRaid) flags.push('战局中找到')
  if (o.type.endsWith('QuestItem')) flags.push('任务专用')
  if (o.type === 'buildWeapon') flags.push('按要求改装')
  if (o.type === 'mark') flags.push('标记')
  if (o.dogTagLevel) flags.push(`狗牌 ≥ ${o.dogTagLevel} 级`)
  if (o.minDurability) flags.push(`耐久 ≥ ${o.minDurability}%`)
  if ((o.maxDurability ?? 100) < 100) flags.push(`耐久 ≤ ${o.maxDurability}%`)
  if (o.optional) flags.push('可选')
  return { group, ids: [...new Set(codes)].sort(), flags }
}

function sourceTables(rawSources) {
  const tables = {}
  for (const key of endpoints) {
    let table = rawSources[key]
    if (table?.data !== undefined) {
      table = key === 'tasks' || key === 'maps' ? table.data?.[key] : table.data
    }
    if (!record(table) || Object.keys(table).length === 0) throw Error(`任务数据无效 · ${key}`)
    tables[key] = table
  }
  return tables
}

export function buildTaskCatalog(rawSources, { mapKeys }) {
  const known = mapSet(mapKeys)
  const tables = sourceTables(rawSources)
  const { tasks_zh: tasksZh, tasks_en: tasksEn, traders, traders_en: traderNames } = tables
  const { items_zh: itemZh, items_en: itemEn } = tables
  const quest = (code) => tasksZh[code] || tasksEn[code] || code
  const maps = new Map()
  for (const [id, { normalizedName }] of Object.entries(tables.maps)) {
    const key = aliases.get(normalizedName) || normalizedName
    if (known.has(key)) maps.set(id, key)
  }

  const itemIds = new Set()
  const keyIds = new Set()
  const tasks = Object.entries(tables.tasks).map(([id, t]) => {
    const areas = new Set()
    if (maps.has(t.map)) areas.add(maps.get(t.map))
    const goals = t.objectives.map((o) => {
      const points = []
      const seen = new Set()
      for (const { map, position } of o.zones ?? []) {
        const key = maps.get(map)
        if (!key) continue
        areas.add(key)
        if (!position) continue
        const { x, z, y } = position
        const point = [key, roundHalfEven(x, 2), roundHalfEven(z, 2), roundHalfEven(y, 1)]
        const signature = point.join(',')
        if (!seen.has(signature)) points.push(point)
        seen.add(signature)
      }
      for (const map of o.maps ?? []) if (maps.has(map)) areas.add(maps.get(map))
      const description = quest(o.description)
      const goal = {
        id: o.id,
        name: description === o.description ? '请核对游戏内目标 · ' + o.type : description,
        n: o.count || 1,
        optional: o.optional ?? false,
        points,
      }
      const supply = supplyFor(o)
      if (supply) {
        goal.supply = supply
        for (const code of supply.ids) itemIds.add(code)
      }
      return goal
    })
    const neededKeys = []
    for (const group of Array.isArray(t.neededKeys) ? t.neededKeys : []) {
      if (!Array.isArray(group?.keys)) continue
      const keys = [...new Set(group.keys.filter(isItemId))]
      if (!keys.length) continue
      neededKeys.push({ map: maps.get(group.map) ?? '', keys })
      for (const key of keys) {
        keyIds.add(key)
        itemIds.add(key)
      }
    }
    return {
      id,
      name: quest(t.name),
      en: tasksEn[t.name] || t.normalizedName,
      trader: traderNames[traders[t.trader]?.name] || '其他',
      level: Number.isSafeInteger(t.minPlayerLevel) && t.minPlayerLevel >= 0 ? t.minPlayerLevel : 1,
      maps: [...areas].sort(),
      goals,
      needs: (t.taskRequirements ?? [])
        .filter((a) => Array.isArray(a.status) && a.status.length === 1 && a.status[0] === 'complete')
        .map((a) => a.task),
      ...(isAllowedExternalUrl(t.wikiLink) && { wikiLink: t.wikiLink }),
      ...(neededKeys.length && { neededKeys }),
    }
  })
  const items = Object.fromEntries([...itemIds].map((code) => {
    const name = code + ' Name'
    const short = code + ' ShortName'
    const en = itemEn[name] || tasksEn[name]
    if (keyIds.has(code)) return [code, {
      name: itemZh[name] || tasksZh[name] || en,
      en,
      short: itemZh[short] || tasksZh[short] || itemEn[short] || tasksEn[short] || '',
    }]
    return [code, {
      name: itemZh[name] || (name in tasksEn ? tasksZh[name] || tasksEn[name] : en),
      en,
      short: itemZh[short] || itemEn[short] || '',
    }]
  }))
  return { tasks, items }
}

function coverage(tasks, items) {
  const goals = tasks.flatMap((task) => task.goals)
  const itemList = Object.values(items)
  return {
    tasks: tasks.length,
    goals: goals.length,
    supplies: goals.filter((goal) => goal.supply).length,
    points: goals.reduce((n, goal) => n + goal.points.length, 0),
    localized: tasks.filter((task) => task.name !== task.en && /\p{Script=Han}/u.test(task.name)).length,
    namedTraders: tasks.filter((task) => task.trader !== '其他').length,
    localizedItems: itemList.filter((item) => item.name !== item.en && /\p{Script=Han}/u.test(item.name)).length,
  }
}

const hexId = /^[a-f0-9]{24}$/i
const isItemId = (id) => typeof id === 'string' && hexId.test(id)

export function taskGuideFieldErrors(task, items, mapKeys) {
  const errors = []
  if ('wikiLink' in task && !isAllowedExternalUrl(task.wikiLink)) {
    errors.push('wikiLink 必须是无凭据的 HTTPS 地址')
  }
  if (!('neededKeys' in task)) return errors
  if (!Array.isArray(task.neededKeys) || !task.neededKeys.length) {
    return [...errors, 'neededKeys 必须是非空数组']
  }
  task.neededKeys.forEach((group, i) => {
    if (group?.map !== '' && !mapKeys.has(group?.map)) errors.push(`neededKeys[${i}].map 地图无效`)
    if (!Array.isArray(group?.keys) || !group.keys.length) {
      errors.push(`neededKeys[${i}].keys 必须是非空数组`)
      return
    }
    for (const id of group.keys) {
      if (!isItemId(id) || !Object.hasOwn(items, id)) errors.push(`neededKeys[${i}] 钥匙编号无效或未收录：${JSON.stringify(id)}`)
    }
  })
  return errors
}

function validateCatalog({ tasks, items }, bundled, mapKeys) {
  if (!Array.isArray(tasks) || !record(items)) throw Error('任务目录无效')
  for (const [id, item] of Object.entries(items)) {
    if (!hexId.test(id) || !record(item) || !text(item.name) || !text(item.en) || typeof item.short !== 'string') {
      throw Error('任务物品词典无效')
    }
  }
  const taskIds = new Set()
  const goalIds = new Set()
  function checkId(id, seen) {
    if (typeof id !== 'string' || !hexId.test(id) || seen.has(id)) throw Error('任务或目标编号无效')
    seen.add(id)
  }
  for (const task of tasks) {
    checkId(task?.id, taskIds)
    if (
      !text(task.name) || !text(task.en) || !text(task.trader) ||
      !Number.isSafeInteger(task.level) || task.level < 0 ||
      !Array.isArray(task.maps) || !task.maps.every((key) => mapKeys.has(key)) ||
      !Array.isArray(task.needs) || !task.needs.every((id) => typeof id === 'string' && hexId.test(id)) ||
      !Array.isArray(task.goals)
    ) throw Error('任务信息无效')
    const errors = taskGuideFieldErrors(task, items, mapKeys)
    if (errors.length) throw Error(errors.join('，'))
    for (const goal of task.goals) {
      checkId(goal?.id, goalIds)
      if (
        !text(goal.name) || !Number.isSafeInteger(goal.n) || goal.n < 1 ||
        typeof goal.optional !== 'boolean' || !Array.isArray(goal.points)
      ) throw Error('任务目标无效')
      for (const point of goal.points) {
        if (!Array.isArray(point) || point.length !== 4 || !mapKeys.has(point[0]) || !point.slice(1).every(Number.isFinite))
          throw Error('任务目标坐标无效')
      }
      const { supply } = goal
      if (supply !== undefined && (
        !['give', 'plant'].includes(supply?.group) || !Array.isArray(supply.flags) || !supply.flags.every(text) ||
        !Array.isArray(supply.ids) || !supply.ids.length ||
        !supply.ids.every((id) => typeof id === 'string' && hexId.test(id) && Object.hasOwn(items, id))
      )) throw Error('任务物品无效')
    }
  }
  if (!bundled.tasks.length) return
  const base = coverage(bundled.tasks, bundled.items)
  const next = coverage(tasks, items)
  for (const key of Object.keys(base)) {
    if (next[key] * 100 < base[key] * (key === 'tasks' ? 95 : 90)) throw Error('任务目录数据不完整')
  }
}

export function taskFeed({ bundleTasks, bundleItems, cache, appVersion = '', mapKeys, request = fetch, now = Date.now }) {
  const known = mapSet(mapKeys)
  let bundled, bundleHash, saved, pending
  let generation = 0
  let lastFetch = 0

  function load() {
    if (saved) return
    const rawTasks = readFileSync(bundleTasks)
    const rawItems = readFileSync(bundleItems)
    bundleHash = createHash('sha256').update(rawTasks).update('\0').update(rawItems).digest('hex')
    bundled = { tasks: JSON.parse(rawTasks), items: JSON.parse(rawItems) }
    saved = { ...bundled, source: 'bundle', updatedAt: null, revision: 1 }
    try {
      const cached = JSON.parse(readFileSync(cache, 'utf8'))
      if (cached?.format !== 1 || !Number.isFinite(cached.asOf) || cached.bundleHash !== bundleHash) return
      validateCatalog(cached, bundled, known)
      saved = { tasks: cached.tasks, items: cached.items, source: 'cache', updatedAt: cached.asOf, revision: 1 }
    } catch {
      // An absent, unreadable or invalid cache never prevents offline startup.
    }
  }

  function current() {
    load()
    return structuredClone(saved)
  }

  async function download(startGen) {
    load()
    const sources = await Promise.all(endpoints.map(async (key) => {
      const response = await request('https://json.tarkov.dev/pve/' + key, {
        redirect: 'error', signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) throw Error(`无法下载任务数据 · ${key}`)
      const json = await response.json()
      if (!record(json?.data)) throw Error(`任务数据无效 · ${key}`)
      return [key, json]
    }))
    const rawMap = Object.fromEntries(sources)
    const rawTasks = Object.values(rawMap.tasks?.data?.tasks || {})
    const tasksEn = rawMap.tasks_en?.data || {}
    const resolvedEn = rawTasks.filter((t) => text(tasksEn[t?.name])).length
    if (rawTasks.length > 0 && resolvedEn * 100 < rawTasks.length * 90) throw Error('任务英文词典不完整')
    const next = buildTaskCatalog(rawMap, { mapKeys: known })
    validateCatalog(next, bundled, known)
    if (generation !== startGen) {
      throw Object.assign(Error('已恢复内置任务目录'), { code: 'RESET_SUPERSEDED' })
    }
    const asOf = now()
    const payload = { format: 1, asOf, appVersion, bundleHash, ...next }
    // Python preserves negative zero in rounded coordinates. Keep the same value on reload.
    writeAtomicSync(cache, JSON.stringify(payload, (_, value) => Object.is(value, -0) ? JSON.rawJSON('-0') : value))
    saved = { ...next, source: 'cache', updatedAt: asOf, revision: saved.revision + 1 }
    lastFetch = now()
    return current()
  }

  function update({ force = false } = {}) {
    if (pending) return pending
    if (!force && lastFetch > 0 && now() - lastFetch < 60000) return Promise.resolve(current())
    const startGen = generation
    pending = download(startGen).finally(() => {
      // A reset may already have started another download.
      if (generation === startGen) pending = null
    })
    return pending
  }

  function reset() {
    load()
    try {
      unlinkSync(cache)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    generation++
    pending = null
    lastFetch = 0
    saved = { ...bundled, source: 'bundle', updatedAt: null, revision: saved.revision + 1 }
    return current()
  }

  function shouldAutoUpdate(maxAgeMs = 86400000) {
    const { updatedAt } = current()
    return updatedAt === null || now() - updatedAt >= maxAgeMs
  }

  return { current, update, reset, shouldAutoUpdate }
}
