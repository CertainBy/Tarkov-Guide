const shotNum = '(-?\\d+(?:[.,]\\d+)?(?:e[+-]?\\d+)?)'
const xyz = `${shotNum},\\s*${shotNum},\\s*${shotNum}`
const rotation = `(?:${shotNum},\\s*${shotNum},\\s*${shotNum},\\s*${shotNum}(?:_|\\s|$|\\.(?:png|jpe?g|webp)$))?`
const manual = new RegExp(`(?:^|_)${xyz}(?:_${rotation}|$)`, 'i')
const dated = new RegExp(`(\\d{4}[-.]\\d\\d[-.]\\d\\d(?:\\[\\d\\d-\\d\\d(?:-\\d\\d)?\\]|_\\d\\d-\\d\\d-\\d\\d))_${xyz}_${rotation}`, 'i')
const toNum = (n) => Number(n.replace(',', '.'))

// Manual positioning is deliberately permissive. Cleanup only accepts the
// complete native PNG name with position, rotation and final numeric field.
const nativeName = new RegExp(
  '^\\d{4}-\\d\\d-\\d\\d\\[\\d\\d-\\d\\d(?:-\\d\\d)?\\]_' + xyz + '_' +
    [shotNum, shotNum, shotNum, shotNum].join(',\\s*') + '_' + shotNum + '(?: \\(\\d+\\))?\\.png$', 'i',
)
export function nativeShotFile(name) {
  if (!nativeName.test(name)) return null
  const parsed = parseShotFile(name)
  return parsed?.coords.q ? parsed : null
}

function coordinates(m, offset) {
  const [x, y, z] = m.slice(offset, offset + 3).map(toNum)
  if (![x, y, z].every(Number.isFinite)) return null
  const out = { x, y, z }
  if (m[offset + 3] !== undefined) {
    const q = m.slice(offset + 3, offset + 7).map(toNum)
    if (q.every(Number.isFinite) && Math.hypot(...q) > 1e-6) out.q = q
  }
  return out
}

export function parseShotDetail(s) {
  const match = manual.exec(String(s ?? '').trim())
  return match ? coordinates(match, 1) : null
}

export function parseShotFile(name) {
  const match = dated.exec(name)
  if (!match) return null
  const [year, month, day, hour, minute, second] = match[1].match(/\d+/g).map(Number)
  const date = new Date(year, month - 1, day, hour, minute, second ?? 0)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
      date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== (second ?? 0)) return null
  const coords = coordinates(match, 2)
  if (!coords) return null
  // A minute-only name can describe any instant in that minute, including after raid start.
  const from = date.getTime()
  return { coords, from, until: from + (second === undefined ? 60000 : 1000) }
}
