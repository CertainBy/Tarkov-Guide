// Keep saved chapter IDs separate from game template IDs. Only exact task
// notifications accepted by the PvE monitor can populate these entries.
export const storyId = code => 'manual-ef70-0001-' + code
export const chapterTemplates = new Map([
  [storyId('01'), '68cbd33676fe74b1e80bfd91'],
  [storyId('02'), '68cbcdc4c964ab83cc0c928e'],
  [storyId('03'), '68e784b7fa3f1fa3770094ba'],
  [storyId('04'), '69052e18e680c2d3e3034d3a'],
  [storyId('05'), '68e3a35002661eb2d30ce387'],
  [storyId('06'), '6900927ab7d28358f80b9421'],
  [storyId('07'), '6903d779fdfc4078740a4bd0'],
  [storyId('08'), '68da36cf7cff54fc6109874a'],
  [storyId('09'), '69d38381cea4b428690ea1d9'],
  [storyId('0a'), '68da33fe00868edcb6025ac4'],
])

// TarkovTracker PvE overlay 1.245, plus Jaeger's port requirement.
// A quest proves only its specific gate, never earlier steps in display order.
const tour = storyId('01')
const boreas = storyId('09')
const gates = new Map([
  [tour, new Map([
    [tour + '-01', [ // Escape Ground Zero
      ['6a763df2161e4b45b1015663', 'A Familiar Face...'],
      ['6a764077161e4b45b101566e', 'Honest Review'],
    ]],
    [tour + '-14', [ // Therapist
      ['657315ddab5a49b71f098853', 'First in Line'],
      ['59689fbd86f7740d137ebfc4', 'Operation Aquarius'],
      ['596a0e1686f7741ddf17dbee', 'Supply Plans'],
    ]],
    [tour + '-03', [ // Ragman
      ['5ae448bf86f7744d733e55ee', 'Make ULTRA Great Again'],
      ['5ae448f286f77448d73c0131', 'Fuel Crisis'],
      ['5ae449c386f7744bde357697', 'Pathfinder'],
    ]],
    [tour + '-15', [ // Skier
      ['657315e270bb0b8dba00cc48', 'Burning Rubber'],
      ['596b36c586f77450d6045ad2', 'Supplier'],
    ]],
    [tour + '-16', [ // Mechanic
      ['657315e4a6af4ab4b50f3459', 'Saving the Mole'],
      ['5ac23c6186f7741247042bad', 'Gunsmith - MP-133'],
      ['5d2495a886f77425cd51e403', 'Introduction'],
      ['675c1570526ff496850895d9', 'Passion for Ergonomics'],
    ]],
    [tour + '-0c', [ // Port intercom
      ['6afff81825e7cd0e1237ebb5', 'Failed Retreat'],
      ['6afff81825e7cd0e1237ebbb', 'Trails'],
      ['6b15df609298d1d930024d69', "In Beast's Skin"],
      ['6afff81825e7cd0e1237ebd3', 'The Mark'],
      ['6afff81825e7cd0e1237ebe3', 'Blind Ones'],
      ['6afff81825e7cd0e1237ebe4', 'Master of The Dark'],
    ]],
  ])],
  [boreas, new Map([
    [boreas + '-1a', [ // Ask Mechanic to decode the drives
      ['69ce204c8702b378f9091e4b', 'War Never Changes'],
      ['69ce1de03e15cd80bd06f6c9', 'Oil Change'],
      ['69ce21e990144e437802b1e0', 'Fresh Stock'],
      ['69ce1cfb298a6529b30d712b', 'A Wedge Between Us'],
    ]],
  ])],
])

export function storyGoalEvidence(log, chapterId, goalId) {
  const sources = gates.get(chapterId)?.get(goalId)
  if (!sources) return
  let latest
  for (const [id, name] of sources) {
    const event = log[id]
    if (!event?.stamp || !['active', 'done'].includes(event.status)) continue
    if (!latest || event.stamp > latest.stamp) latest = { name, stamp: event.stamp }
  }
  return latest
}

export function taskLog(log, id) {
  if (!id.startsWith('manual-')) return log[id]
  const template = chapterTemplates.get(id)
  if (!template) return
  const direct = log[template]
  if (direct) return direct
  let latest
  for (const goalId of gates.get(id)?.keys() || []) {
    const evidence = storyGoalEvidence(log, id, goalId)
    if (evidence && (!latest || evidence.stamp > latest.stamp)) {
      latest = { status: 'active', stamp: evidence.stamp, inferredFrom: evidence.name }
    }
  }
  return latest
}
