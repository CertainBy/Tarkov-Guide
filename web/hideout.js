function entries(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('无效的设施记录')
  return Object.entries(value)
}

// Only dedicated hideout allocations enter this plan. Quest stock stays with its objectives.
export class HideoutPlan {
  constructor(stations, progress = {}) {
    this.stations = stations
    entries(progress)
    this.progress = { levels: {}, targets: {}, held: {} }
    const { levels = {}, targets = {}, held = {} } = progress
    for (const [id, n] of entries(levels)) {
      if (!this.validLevel(id, n)) throw Error('无效的当前等级')
      this.progress.levels[id] = n
    }
    for (const [id, n] of entries(targets)) {
      if (!this.validLevel(id, n) || n <= this.current(id)) throw Error('无效的目标等级')
      this.progress.targets[id] = n
    }
    const limits = new Map(this.rows().flatMap((r) => r.sources.map((s) => [s.key, s.total])))
    for (const [key, n] of entries(held)) {
      if (!limits.has(key) || !Number.isSafeInteger(n) || n < 0 || n > limits.get(key))
        throw Error('无效的备料数量')
      this.progress.held[key] = n
    }
  }

  validLevel(id, n) {
    return (
      Object.hasOwn(this.stations, id) &&
      Number.isInteger(n) &&
      n >= 0 &&
      n <= this.stations[id].levels.length
    )
  }

  current(id) {
    return this.progress.levels[id] || 0
  }

  target(id) {
    return this.progress.targets[id] || 0
  }

  unmet(id, level) {
    return this.stations[id].levels[level - 1].requires.filter((r) => this.current(r.id) < r.level)
  }

  // Visit all intermediate stages, including the dependencies of already planned facilities.
  prerequisites(id) {
    const visited = {}
    const visit = (key, to) => {
      const from = visited[key] ?? this.current(key)
      if (from >= to) return
      visited[key] = to
      for (let n = from + 1; n <= to; n++) for (const req of this.unmet(key, n)) visit(req.id, req.level)
    }
    visit(id, this.target(id))
    return Object.fromEntries(Object.entries(visited).filter(([key, n]) => n > this.target(key)))
  }

  setCurrent(id, level) {
    if (!this.validLevel(id, level)) return
    this.release(id, 'current', level)
    this.progress.levels[id] = level
    if (level >= this.target(id)) delete this.progress.targets[id]
  }

  setTarget(id, level) {
    if (!this.validLevel(id, level)) return
    this.release(id, 'target', level)
    if (level > this.current(id)) this.progress.targets[id] = level
    else delete this.progress.targets[id]
  }

  releasedBy(id, field, n) {
    return this.stations[id].levels
      .filter(({ level }) => (field === 'current' ? level <= n : level > n))
      .flatMap(({ level }) => this.materials(id, level))
      .filter((source) => source.held)
  }

  release(id, field, n) {
    for (const source of this.releasedBy(id, field, n)) delete this.progress.held[source.key]
  }

  materials(station, level) {
    return this.stations[station].levels[level - 1].materials.map(({ id, fir, count }) => {
      const key = [station, level, id, Number(fir)].join('-')
      const held = this.progress.held[key] || 0
      return { key, id, fir, station, level, total: count, held, missing: count - held }
    })
  }

  setHeld(row, amount) {
    if (!Number.isSafeInteger(amount)) return
    let delta = Math.max(0, Math.min(amount, row.total)) - row.held
    const sources = row.sources ? [...row.sources] : [row]
    if (delta < 0) sources.reverse()
    for (const source of sources) {
      if (!delta) break
      const change = Math.max(-source.held, Math.min(source.missing, delta))
      const next = source.held + change
      if (next) this.progress.held[source.key] = next
      else delete this.progress.held[source.key]
      delta -= change
    }
  }

  rows() {
    const grouped = new Map()
    for (const [station, definition] of Object.entries(this.stations)) {
      for (const { level } of definition.levels.slice(this.current(station), this.target(station))) {
        for (const source of this.materials(station, level)) {
          const { id, fir } = source
          const key = id + '-' + Number(fir)
          if (!grouped.has(key))
            grouped.set(key, { key, id, fir, total: 0, missing: 0, held: 0, sources: [] })
          const row = grouped.get(key)
          row.sources.push(source)
          row.total += source.total
          row.held += source.held
          row.missing += source.missing
        }
      }
    }
    return [...grouped.values()]
  }
}

// A catalog refresh can retire a level or reduce a requirement. Preview the usable
// part of local progress without writing the revision back to the user's save.
// File imports still use the strict constructor above.
export function restoreLocalPlan(stations, progress) {
  try {
    return { plan: new HideoutPlan(stations, progress), adjustments: [] }
  } catch {
    const plan = new HideoutPlan(stations)
    const adjustments = []
    for (const field of ['levels', 'targets']) {
      for (const [id, n] of Object.entries(progress?.[field] ?? {})) {
        if (plan.validLevel(id, n) && (field === 'levels' || n > plan.current(id)))
          plan.progress[field][id] = n
        else adjustments.push({ station: id })
      }
    }
    const limits = new Map(plan.rows().flatMap((r) => r.sources.map((s) => [s.key, s.total])))
    for (const [key, n] of Object.entries(progress?.held ?? {})) {
      const amount = Number.isSafeInteger(n) ? Math.min(n, limits.get(key) ?? 0) : 0
      if (amount > 0) plan.progress.held[key] = amount
      if (amount !== n || amount < 0 || !limits.has(key)) {
        const [station, level, item] = key.split('-')
        adjustments.push({ station, level, item })
      }
    }
    if (!adjustments.length) adjustments.push({})
    return { plan, adjustments }
  }
}
