import { isDeepStrictEqual } from 'node:util'
import { isAllowedExternalUrl } from '../web/external-url.js'
import { canonicalTaskId } from '../web/core.js'
import { conditionText } from '../web/task-book.js'

export const catalogSources = ['tasks', 'tasks_zh', 'tasks_en', 'traders', 'traders_en', 'items_zh', 'items_en', 'maps']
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
const missingGoal = '请核对游戏内目标 · '
const mapSet = (keys) => keys instanceof Set ? keys : new Set(Array.isArray(keys) ? keys : Object.keys(keys))

// An explicit empty location filter on a generic target differs from missing
// geometry, an unsupported map, a particular boss, or an Arena objective.
const portableGoals = new Set(['giveItem', 'giveQuestItem', 'sellItem', 'buildWeapon', 'traderLevel',
  'traderStanding', 'skill', 'experience'])
function mapScope(task, areas, english) {
  if (areas.size) return 'specific'
  if (task.map !== null || !task.objectives.length || task.neededKeys?.some(group => group?.map)) return 'unknown'
  const general = task.objectives.every(o => {
    if (o.zones?.length || o.maps?.length || o.map) return false
    if (portableGoals.has(o.type)) return true
    if (!Array.isArray(o.maps) || !Array.isArray(o.zones)) return false
    if (o.type === 'findItem') return true
    const description = english[o.description]
    return o.type === 'shoot' && text(description) && !/\bArena\b/i.test(description) &&
      o.targetNames?.length > 0 && o.targetNames.every(target => ['Any', 'AnyPmc', 'AnyScav'].includes(target))
  })
  return general ? 'general' : 'unknown'
}

const comparisons = new Map([['>=', '≥'], ['<=', '≤'], ['==', '='], ['!=', '≠'], ['>', '>'], ['<', '<'], ['=', '=']])
// The same prefixes identify requirements in format-1 caches and new catalogs.
const requirementPrefix = {
  complete: '前置任务 · ', status: '前置状态 · ', level: '商人等级 · ', reputation: '商人声望 · ',
  dialogue: '商人对话 · ', variable: '全局变量 · ', faction: '阵营 · ', delay: '解锁等待 · ', other: '其他条件 · ',
}

function compare({ compareMethod, value }) {
  if (!comparisons.has(compareMethod) || !Number.isFinite(value)) throw Error('任务解锁条件不完整')
  return comparisons.get(compareMethod) + ' ' + value
}

function delay(seconds) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' 小时'
  if (seconds % 60 === 0) return seconds / 60 + ' 分钟'
  return seconds + ' 秒'
}

function conditions(task, taskName, traderName) {
  const needs = [], statusNeeds = [], requirements = []
  for (const r of task.taskRequirements ?? []) {
    if (!text(r?.task) || !Array.isArray(r.status) || !r.status.length || !r.status.every(text)) continue
    const complete = r.status.length === 1 && r.status[0] === 'complete'
    if (complete) needs.push(canonicalTaskId(r.task))
    const states = conditionText(r.status)
    if (!complete && hexId.test(r.task)) statusNeeds.push({ id: canonicalTaskId(r.task), states: [...r.status] })
    requirements.push((complete ? requirementPrefix.complete : requirementPrefix.status) + '「' + taskName(r.task) + '」' + states)
  }
  for (const r of task.traderRequirements ?? []) {
    if (!['level', 'reputation'].includes(r.requirementType) || !text(r.trader)) throw Error('商人要求不完整')
    requirements.push(requirementPrefix[r.requirementType] + traderName(r.trader) + ' ' + compare(r))
  }
  for (const r of task.otherRequirements ?? []) {
    if (r.type === 'dialogue') {
      if (!Array.isArray(r.traders) || !r.traders.length || !r.traders.every(text)) throw Error('商人对话条件不完整')
      requirements.push(requirementPrefix.dialogue + '与 ' + r.traders.map(traderName).join('、') + ' 交谈')
    } else if (r.type === 'globalVariable') {
      if (!text(r.variableId)) throw Error('全局变量条件不完整')
      requirements.push(requirementPrefix.variable + r.variableId + ' ' + compare(r) + '（具体含义请核对游戏）')
    } else {
      if (!text(r.type)) throw Error('其他解锁条件不完整')
      requirements.push(requirementPrefix.other + r.type + '（请核对游戏）')
    }
  }
  if (['BEAR', 'USEC'].includes(task.factionName)) requirements.push(requirementPrefix.faction + task.factionName)
  const { availableDelaySecondsMin: min, availableDelaySecondsMax: max } = task
  if (min || max) {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min) throw Error('解锁等待时间不完整')
    requirements.push(requirementPrefix.delay + (min === max ? delay(min) : delay(min) + ' 至 ' + delay(max)))
  }
  return { needs, requirements, ...(statusNeeds.length && { statusNeeds }) }
}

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
  for (const key of catalogSources) {
    let table = rawSources[key]
    if (table?.data !== undefined) {
      table = key === 'tasks' || key === 'maps' ? table.data?.[key] : table.data
    }
    if (!record(table) || Object.keys(table).length === 0) throw Error(`任务数据无效 · ${key}`)
    tables[key] = table
  }
  return tables
}

// Small Business 3: the PvE snapshot assigns the checkpoint to the village
// objective and vice versa. Leave revised zones or descriptions untouched.
function correctWoodsCircles(goals) {
  const village = goals.find(g => g.id === '666733e565831d5bafa18bbb')
  const mill = goals.find(g => g.id === '666733e7430c8972d6a5f438')
  if (!/河边村庄|river village/i.test(village?.name) || !/锯木厂|sawmill/i.test(mill?.name)) return
  if (!isDeepStrictEqual(village.points, [['woods', 195.98, -7.24, 1]]) ||
      !isDeepStrictEqual(mill.points, [['woods', -88.7, -717.61, 12.6]])) return
  const checkpoint = village.points
  village.points = mill.points
  mill.points = checkpoint
}

// Work Smarter: exit777 also names an unrelated Labyrinth zone and
// matches two overlapping triggers for the same Customs bunker.
function correctCustomsExits(goals, areas) {
  const [goal, optional] = goals
  if (goals.length !== 2 || optional.points.length || goal.id !== '675c1cf4a757ddd00404f0a6' ||
      !/海关|on Customs/.test(goal.name)) return
  const boat = ['customs', -41.51, 122.67, -12.6]
  const bunker = ['customs', 462.47, -112.25, -1.5]
  const snapshot = [['the-labyrinth', 19.44, 0.5, 1.1], boat, ['customs', 463.18, -112.36, -1.5], bunker]
  if (!isDeepStrictEqual(goal.points, snapshot)) return
  goal.points = [boat, bunker]
  areas.delete('the-labyrinth')
}

export function buildTaskCatalog(rawSources, { mapKeys, requireTitles = false }) {
  const known = mapSet(mapKeys)
  const tables = sourceTables(rawSources)
  const { tasks_zh: tasksZh, tasks_en: tasksEn, traders, traders_en: traderNames } = tables
  const { items_zh: itemZh, items_en: itemEn } = tables
  if (requireTitles) {
    const rawTasks = Object.values(tables.tasks)
    const resolved = rawTasks.filter((task) => text(tasksEn[task?.name]))
    if (resolved.length * 100 < rawTasks.length * 90) throw Error('任务英文词典不完整')
  }
  const quest = (code) => [tasksZh[code], tasksEn[code]].find((value) => text(value) && value !== code)
  const titles = new Map(Object.entries(tables.tasks).map(([id, t]) => [canonicalTaskId(id), quest(t.name)]))
  const taskName = id => titles.get(canonicalTaskId(id)) || quest(id + ' name') || id
  const traderName = id => traderNames[traders[id]?.name] || id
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
      const goal = {
        id: o.id,
        name: quest(o.description) ?? missingGoal + o.type,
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
    if (id === '66631493312343839d032d22') correctWoodsCircles(goals)
    if (id === '675c1cf4a757ddd00404f0a3') correctCustomsExits(goals, areas)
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
      id: canonicalTaskId(id),
      name: quest(t.name) ?? t.name,
      en: tasksEn[t.name] || t.normalizedName,
      trader: traderNames[traders[t.trader]?.name] || '其他',
      level: Number.isSafeInteger(t.minPlayerLevel) && t.minPlayerLevel >= 0 ? t.minPlayerLevel : 1,
      maps: [...areas].sort(),
      mapScope: mapScope(t, areas, tasksEn),
      goals,
      ...conditions(t, taskName, traderName),
      ...(['special', 'daily'].includes(t.category) && { category: t.category }),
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
  const supplies = goals.filter(g => g.supply).map(g => g.supply)
  const itemList = Object.values(items)
  const requirements = tasks.flatMap(task => task.requirements ?? [])
  return {
    tasks: tasks.length,
    leveledTasks: tasks.filter(t => t.level > 1).length,
    mappedTasks: tasks.filter(t => t.maps.length).length,
    specific: tasks.filter(t => t.mapScope === 'specific').length,
    general: tasks.filter(t => t.mapScope === 'general').length,
    requirements: requirements.length,
    ...Object.fromEntries(Object.values(requirementPrefix).map(prefix =>
      [prefix.split(' · ')[0], requirements.filter(r => r.startsWith(prefix)).length])),
    dependentTasks: tasks.filter((task) => task.needs.length).length,
    prerequisites: tasks.reduce((n, task) => n + task.needs.length, 0),
    wikiLinks: tasks.filter((task) => task.wikiLink).length,
    keyedTasks: tasks.filter((task) => task.neededKeys?.length).length,
    keyReferences: tasks.reduce((sum, task) =>
      sum + (task.neededKeys || []).reduce((count, group) => count + group.keys.length, 0), 0),
    goals: goals.length,
    countedGoals: goals.filter(g => g.n > 1).length,
    optionalGoals: goals.filter(g => g.optional).length,
    describedGoals: goals.filter((goal) => !goal.name.startsWith(missingGoal)).length,
    supplies: supplies.length,
    supplyReferences: supplies.reduce((n, supply) => n + supply.ids.length, 0),
    raidSupplies: supplies.filter(supply => supply.flags.includes('战局中找到')).length,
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

export function validateCatalog({ tasks, items }, { mapKeys: keys, bundled, previous = bundled }) {
  const mapKeys = mapSet(keys)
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
      ('mapScope' in task && !(task.maps.length ? task.mapScope === 'specific' : ['unknown', 'general'].includes(task.mapScope))) ||
      ('requirements' in task && (!Array.isArray(task.requirements) || !task.requirements.every(text))) ||
      ('statusNeeds' in task && (!Array.isArray(task.statusNeeds) || !task.statusNeeds.every(
        r => text(r?.id) && hexId.test(r.id) && Array.isArray(r.states) && r.states.length && r.states.every(text)))) ||
      ('category' in task && !['special', 'daily'].includes(task.category)) ||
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
  if (!bundled) return
  const base = coverage(bundled.tasks, bundled.items)
  if (previous.tasks !== bundled.tasks) {
    const last = coverage(previous.tasks, previous.items)
    for (const key of Object.keys(base)) {
      base[key] = Math.max(base[key], last[key])
    }
  }
  const next = coverage(tasks, items)
  for (const key of Object.keys(base)) {
    if (next[key] * 100 < base[key] * (key === 'tasks' ? 95 : 90)) throw Error('任务目录数据不完整 · ' + key)
  }
}

// Preserve signed zero in rounded coordinates for both build and runtime snapshots.
export function serializeCatalog(value) {
  return JSON.stringify(value, (_, n) => Object.is(n, -0) ? JSON.rawJSON('-0') : n)
}
