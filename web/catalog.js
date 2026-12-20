import { stockRows } from './supplies.js'

const normalize = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[×х]/g, 'x')
    .replace(/[\s\p{P}]/gu, '')

export function searchIndex(items, ammo, armor) {
  const ids = Object.keys(items)
  const names = new Map()
  for (const id of ids) {
    const { name, short, en, abbr } = items[id]
    const fields = [name, short, en, abbr, id].filter(Boolean).map(normalize)
    const extras = [ammo[id]?.caliber, armor[id]?.material, armor[id]?.kind, ...(armor[id]?.zones ?? [])]
    names.set(id, { fields, text: [...fields, ...extras.map(normalize)].join(' ') })
  }
  return (query, candidates = ids) => {
    const tokens = query.trim().split(/\s+/).map(normalize).filter(Boolean)
    if (!tokens.length) return [...candidates]
    const exact = [],
      rest = []
    const key = tokens.join('')
    for (const id of candidates) {
      const { fields, text } = names.get(id)
      if (fields.includes(key)) exact.push(id)
      else if (tokens.every((part) => text.includes(part))) rest.push(id)
    }
    // For a known short abbreviation, avoid matching inside unrelated words such as MaGPUl.
    if (exact.length && /^[a-z]{2,3}$/.test(key)) {
      const startsWord = new RegExp('(?:^|[^a-z])' + key, 'i')
      return [
        ...exact,
        ...rest.filter((id) => startsWord.test([items[id].name, items[id].en, items[id].abbr].join(' '))),
      ]
    }
    return [...exact, ...rest]
  }
}

export function equipmentList(records, filters, ids = Object.keys(records)) {
  const { caliber, kind, count, rating, material, zone, damage, pen, sort } = filters
  const atLeast = (value, min) =>
    min === '' || min == null || (Number.isFinite(value) && value >= Number(min))
  const list = ids.filter((id) => {
    const r = records[id]
    return (
      (!caliber || r.caliber === caliber) &&
      (!kind || r.kind === kind) &&
      (!rating || r.rating === Number(rating)) &&
      (!count || r.count === Number(count)) &&
      (!material || r.material === material) &&
      (!zone || r.zones.includes(zone)) &&
      atLeast(r.damage, damage) &&
      atLeast(r.pen, pen)
    )
  })
  if (sort) list.sort((a, b) => (records[b][sort] ?? -1) - (records[a][sort] ?? -1))
  return list
}

export function itemUses(tasks, state, plan) {
  const index = new Map()
  function get(id) {
    if (!index.has(id)) index.set(id, { quests: [], upgrades: [] })
    return index.get(id)
  }
  const active = new Map()
  for (const row of stockRows(tasks, state)) for (const s of row.sources) active.set(s.goal.id, s)
  for (const task of tasks) {
    for (const goal of task.goals) {
      if (!goal.supply) continue
      const progress = active.get(goal.id)
      const use = { task, goal, active: !!progress, missing: progress?.missing, held: progress?.held }
      for (const id of goal.supply.ids) get(id).quests.push(use)
    }
  }
  for (const [station, def] of Object.entries(plan.stations)) {
    for (const { level } of def.levels) {
      const planned = plan.current(station) < level && plan.target(station) >= level
      for (const m of plan.materials(station, level)) get(m.id).upgrades.push({ ...m, planned })
    }
  }
  return index
}
