const conditionNames = new Map([['complete', '已完成'], ['active', '进行中'], ['failed', '已失败']])
export const conditionText = states => states.map(s => conditionNames.get(s) ?? s).join('或')

const repeatable = {
  '616041eb031af660100c9967': '重复任务 · 探索',
  '61604635c725987e815b1a46': '重复任务 · 寻找并上交',
}

export function taskIndex(catalog, stories) {
  const byId = new Map()
  const chapters = new Set(stories.map(t => t.logId).filter(Boolean))
  const guidingHand = (t) => /^the guiding hand$/i.test(t.en?.trim())
  const hasLocalEdition = stories.some(guidingHand)
  for (const t of catalog) {
    if (chapters.has(t.id) || (hasLocalEdition && guidingHand(t))) continue
    byId.set(t.id, t)
  }
  for (const t of stories) byId.set(t.id, { ...t, manualOnly: !t.logId })
  return byId
}

export function journalTasks(state, byId) {
  // Keep entries addressable if a catalog update temporarily drops a task.
  const ids = new Set(Object.keys(state.log))
  for (const t of byId.values()) if (t.logId) ids.delete(t.logId)
  for (const id of state.pins) ids.add(id)
  for (const id of Object.keys(state.manual)) ids.add(id)
  for (const task of state.custom) ids.delete(task.id)
  const missing = []
  for (const id of ids) {
    if (byId.has(id)) continue
    const daily = repeatable[id]
    missing.push({
      id,
      name: daily || '未收录任务 · ' + id.slice(-7),
      trader: state.log[id] ? '日志' : '本机记录',
      category: daily ? 'daily' : 'unknown',
      en: daily ? '仅保留该模板的最近状态' : id,
      mapScope: 'unknown',
      maps: [], goals: [],
    })
  }
  return [...state.custom, ...missing, ...byId.values()]
}

export function categoryOf(t) {
  if (t.custom) return 'custom'
  return repeatable[t.id] ? 'daily' : t.category || 'trader'
}

export function mapScope(t) {
  if (t.maps.length) return 'specific'
  if (t.custom) return 'general'
  return t.mapScope || 'unknown'
}

export function matchesMap(t, key) {
  if (!key) return true
  const scope = mapScope(t)
  if (key === 'general' || key === 'unknown') return scope === key
  return scope === 'general' || t.maps.includes(key)
}

export function orderTasks(tasks, pins, status) {
  const rank = new Map(pins.map((id, i) => [id, i]))
  const position = (id) => rank.get(id) ?? (status?.(id) === 'active' ? pins.length : pins.length + 1)
  return tasks.toSorted((a, b) =>
    position(a.id) - position(b.id) ||
    (a.level ?? 0) - (b.level ?? 0))
}

export function mapTaskGroups(tasks, key, pins, status) {
  const groups = { pinned: [], active: [], general: [], other: [] }
  for (const t of orderTasks(tasks, pins)) {
    if (pins.includes(t.id)) groups.pinned.push(t)
    else if (t.maps.includes(key)) groups[status(t.id) === 'active' ? 'active' : 'other'].push(t)
    else if (mapScope(t) === 'general' && status(t.id) === 'active') groups.general.push(t)
  }
  return groups
}
