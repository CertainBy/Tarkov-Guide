export const mapKeys = {
  factory4_day: 'factory',
  factory4_night: 'factory',
  bigmap: 'customs',
  sandbox: 'ground-zero',
  sandbox_high: 'ground-zero',
  sandbox_start: 'ground-zero',
  woods: 'woods',
  rezervbase: 'reserve',
  interchange: 'interchange',
  tarkovstreets: 'streets-of-tarkov',
  lighthouse: 'lighthouse',
  shoreline: 'shoreline',
  laboratory: 'the-lab',
  laboratory_dark: 'the-lab',
  labyrinth: 'the-labyrinth',
  terminal: 'terminal',
  icebreaker: 'icebreaker',
}
export const mapKey = (s) => mapKeys[s?.toLowerCase()]
export function geometry(k, m) {
  // Local SVG bounds are given in game metres. Turn long city maps to fit the second screen.
  const [[a, b], [c, d]] = m.bounds
  const rotate = ['ground-zero', 'lighthouse', 'streets-of-tarkov', 'terminal'].includes(k)
  if (k === 'the-lab' || k === 'the-labyrinth') {
    const lab = k === 'the-lab',
      t = lab ? 0.575 : 2.115,
      w = (lab ? 175 : 256) / t
    return {
      w,
      h: w,
      north: lab ? 0 : 90,
      point: ([x, z]) => [(lab ? 281.2 : 85.5) / t + z, (lab ? 193.7 : 128) / t + x],
    }
  }
  if (k === 'icebreaker') return { w: 182, h: 182, point: ([x, z]) => [91 - x, 92 + z], north: 0 }
  if (m.rotation === 90) return { w: d - b, h: a - c, point: ([x, z]) => [d - z, a - x], north: 0 }
  return rotate
    ? { w: d - b, h: a - c, turn: true, point: ([x, z]) => [z - b, x - c], north: -90 }
    : { w: a - c, h: d - b, point: ([x, z]) => [a - x, z - b], north: 180 - m.north }
}
export function parseShot(s) {
  const q = /(?:^|_)(-?\d+(?:[.,]\d+)?),\s*(-?\d+(?:[.,]\d+)?),\s*(-?\d+(?:[.,]\d+)?)(?:_|$)/.exec(s.trim())
  return q ? q.slice(1).map((n) => Number(n.replace(',', '.'))) : null
}
export function mergeLog(state, events) {
  let changed = false
  for (const [id, event] of Object.entries(events)) {
    if (!/^[0-9a-f]{24}$/i.test(id) || event.stamp <= (state.since || '')) continue
    if (state.log[id]?.stamp >= event.stamp) continue
    state.log[id] = event
    const entry = state.manual[id]
    if (entry && (!entry.at || event.stamp > entry.at)) {
      delete entry.status
      if (event.status === 'active') {
        entry.ticks = {}
        delete entry.held
      }
    }
    changed = true
  }
  return changed
}
export const statusOf = (state, id) => state.manual[id]?.status || state.log[id]?.status || 'idle'
export function localStamp(t = new Date()) {
  return new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, -1).replace('T', ' ')
}
