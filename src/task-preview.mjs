import { isDeepStrictEqual } from 'node:util'

function difference(before, after, describe) {
  const added = [], changed = [], removed = []
  for (const [id, entry] of after) {
    if (!before.has(id)) added.push(entry.name)
    else if (!isDeepStrictEqual(before.get(id), entry)) changed.push(describe(before.get(id), entry))
  }
  for (const [id, entry] of before) if (!after.has(id)) removed.push(entry.name)
  return { added, changed, removed }
}

function describeTask(before, after) {
  const labels = []
  const differs = (...keys) => keys.some(k => !isDeepStrictEqual(before[k], after[k]))
  if (differs('goals')) {
    const supplies = t => t.goals.filter(g => g.supply).map(g => [g.n, g.supply])
    labels.push(isDeepStrictEqual(supplies(before), supplies(after)) ? '目标' : '目标物资')
  }
  if (differs('level', 'needs', 'requirements')) labels.push('解锁条件')
  if (differs('maps', 'mapScope')) labels.push('地图')
  if (differs('neededKeys')) labels.push('钥匙')
  if (differs('name', 'en', 'trader', 'category', 'wikiLink')) labels.push('基本资料')
  return after.name + (labels.length ? '（' + labels.join('、') + '）' : '')
}

export function catalogPreview(before, after) {
  const tasks = catalog => new Map(catalog.tasks.map(t => [t.id, t]))
  const items = catalog => new Map(Object.entries(catalog.items))
  return {
    fromVersion: before.version, toVersion: after.version,
    tasks: difference(tasks(before), tasks(after), describeTask),
    items: difference(items(before), items(after), (_, item) => item.name),
  }
}

export function previewDetail({ fromVersion, toVersion, tasks, items }) {
  const lines = [fromVersion + ' → ' + toVersion]
  for (const [label, { added, changed, removed }] of [['任务', tasks], ['物品', items]]) {
    lines.push('', label + '　新增 ' + added.length + '　调整 ' + changed.length + '　移除 ' + removed.length)
    for (const [action, list] of [['新增', added], ['调整', changed], ['移除', removed]]) {
      if (!list.length) continue
      const names = list.slice(0, 3).map(s => s.replace(/\s+/g, ' ').slice(0, 40)).join('、')
      lines.push(action + '　' + names + (list.length > 3 ? ' 等' : ''))
    }
  }
  return lines.join('\n')
}
