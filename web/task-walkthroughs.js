const HEX_ID = /^[a-f0-9]{24}$/i

const cleanList = (value) =>
  Array.isArray(value)
    ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
    : []

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '')

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const equipment = cleanList(raw.equipment)
  const steps = cleanList(raw.steps)
  const warnings = cleanList(raw.warnings)
  const tip = cleanText(raw.tip)
  if (!equipment.length && !steps.length && !warnings.length && !tip) return null
  return { equipment, steps, warnings, tip }
}

export function normalizeTaskWalkthroughs(raw) {
  const empty = { format: 1, updatedAt: '', source: '', byTaskId: new Map() }
  if (raw?.format !== 1 || !raw.walkthroughs || typeof raw.walkthroughs !== 'object' || Array.isArray(raw.walkthroughs)) {
    return empty
  }
  const byTaskId = new Map()
  for (const [taskId, candidate] of Object.entries(raw.walkthroughs)) {
    const id = taskId.trim()
    if (!HEX_ID.test(id)) continue
    const entry = normalizeEntry(candidate)
    if (entry) byTaskId.set(id, entry)
  }
  return {
    format: 1,
    updatedAt: cleanText(raw.updatedAt),
    source: cleanText(raw.source),
    byTaskId,
  }
}

export function getTaskWalkthrough(index, taskId) {
  if (!index?.byTaskId || typeof taskId !== 'string') return null
  return index.byTaskId.get(taskId) || null
}
