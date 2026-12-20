import { statusOf } from './core.js'

function quantity(value, limit) {
  return Number.isSafeInteger(value) ? Math.min(limit, Math.max(0, value)) : 0
}

// Both task details and the checklist write the same objective counter.
export function setProgress(entry, goal, amount) {
  const before = quantity(entry.ticks?.[goal.id], goal.n)
  const done = quantity(amount, goal.n)
  entry.ticks ??= {}
  entry.ticks[goal.id] = done
  if (goal.supply && entry.held) {
    const held = quantity(entry.held[goal.id], goal.n - before)
    entry.held[goal.id] = Math.max(0, held - Math.max(0, done - before))
  }
}

export function stockRows(tasks, state) {
  const rows = new Map()
  for (const task of tasks) {
    if (statusOf(state, task.id) !== 'active') continue
    const entry = state.manual[task.id]
    for (const goal of task.goals) {
      if (!goal.supply) continue
      const { group, ids, flags } = goal.supply
      // Alternatives share one quota. Different hand-in conditions never share a reserve.
      const signature = JSON.stringify([group, ids, flags, flags.includes('按要求改装') ? task.id : null])
      if (!rows.has(signature))
        rows.set(signature, {
          id: goal.id,
          group,
          ids,
          flags,
          sources: [],
          total: 0,
          held: 0,
          done: 0,
          missing: 0,
        })
      const done = quantity(entry?.ticks?.[goal.id], goal.n)
      const held = quantity(entry?.held?.[goal.id], goal.n - done)
      const missing = goal.n - done - held
      const row = rows.get(signature)
      row.sources.push({ task, goal, done, held, missing, total: goal.n })
      row.total += goal.n
      row.held += held
      row.done += done
      row.missing += missing
    }
  }
  return [...rows.values()]
}

// Each allocation belongs to one task. A completed task cannot lend its stock to the next one.
export function setQuantity(state, row, field, value) {
  if (!['held', 'done'].includes(field) || !Number.isSafeInteger(value)) return
  const target = quantity(value, row.total - (field === 'held' ? row.done : 0))
  let delta = target - row[field]
  const sources = row.sources ? [...row.sources] : [row]
  if (delta < 0) sources.reverse()
  const change = (s, n) => {
    const entry = (state.manual[s.task.id] ??= { ticks: {} })
    if (field === 'held') {
      entry.held ??= {}
      entry.held[s.goal.id] = s.held + n
    } else setProgress(entry, s.goal, s.done + n)
    s[field] += n
    delta -= n
  }
  // Spend reserved units across all sources before recording unreserved hand-ins.
  if (field === 'done' && delta > 0) {
    for (const s of sources) {
      const amount = Math.min(delta, s.held)
      if (amount > 0) change(s, amount)
    }
  }
  for (const s of sources) {
    if (!delta) break
    const amount = delta < 0 ? -Math.min(-delta, s[field]) : Math.min(delta, s.missing)
    if (amount) change(s, amount)
  }
}
