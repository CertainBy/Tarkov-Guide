export function taskGraph(tasks) {
  const byId = new Map(tasks.map(t => [t.id, t]))
  const before = new Map(tasks.map(t => [t.id, []]))
  const after = new Map(tasks.map(t => [t.id, []]))
  const edges = []
  function connect(from, to, states) {
    if (!byId.has(from) || from === to) return
    before.get(to).push(from)
    after.get(from).push(to)
    edges.push({ from, to, states })
  }
  for (const t of tasks) {
    for (const id of t.needs || []) connect(id, t.id)
    for (const r of t.statusNeeds || []) connect(r.id, t.id, r.states)
  }
  return { byId, before, after, edges }
}

// Walk each direction independently. A sibling unlocked by the same parent
// is not a successor of the selected task.
export function taskRoute(graph, id) {
  function walk(links) {
    const seen = new Set(graph.byId.has(id) ? [id] : [])
    for (const current of seen) {
      for (const next of links.get(current) || []) seen.add(next)
    }
    return seen
  }
  const before = walk(graph.before), after = walk(graph.after)
  return {
    ids: new Set([...before, ...after]),
    // An ancestor can also unlock a descendant without going through id.
    includesEdge: ({ from, to }) => before.has(to) || after.has(from),
  }
}

// Pack connected chains first, then tasks with no visible connections.
// Reuse vacant slots above long cross-trader links for independent tasks.
export function treeLayout(graph) {
  const edges = []
  const pending = new Map()
  const labels = new Map()
  const linked = new Set()
  for (const { from, to, states } of graph.edges) {
    const slot = labels.get(to) || 0
    if (states) labels.set(to, slot + 1)
    edges.push({ from, to, states, slot })
    linked.add(from).add(to)
    pending.set(to, (pending.get(to) || 0) + 1)
  }
  const positions = new Map()
  const columns = new Map()
  const rows = new Map()
  const remaining = new Set([...linked, ...graph.byId.keys()])
  while (remaining.size) {
    // A malformed cycle in a refreshed catalog must not hang the renderer.
    const root = remaining.values().find(id => !pending.get(id)) ?? remaining.values().next().value
    const queue = [root]
    for (const id of queue) {
      if (!remaining.delete(id)) continue
      const { trader } = graph.byId.get(id)
      if (!columns.has(trader)) columns.set(trader, { index: columns.size, size: 0, occupied: new Set() })
      const column = columns.get(trader)
      let row = rows.get(id) || 0
      while (column.occupied.has(row)) row++
      positions.set(id, { col: column.index, row })
      column.occupied.add(row)
      column.size = Math.max(column.size, row + 1)
      for (const child of graph.after.get(id)) {
        if (!remaining.has(child)) continue
        rows.set(child, Math.max(row + 1, rows.get(child) || 0))
        pending.set(child, pending.get(child) - 1)
        if (!pending.get(child)) queue.push(child)
      }
    }
  }
  const offsets = Array.from({ length: Math.max(0, ...Array.from(columns.values(), c => c.size)) }, () => 0)
  for (const [id, count] of labels) {
    const { row } = positions.get(id)
    offsets[row] = Math.max(offsets[row], count - 1)
  }
  for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1]
  return {
    positions, edges, columns, offsets, labels,
  }
}
