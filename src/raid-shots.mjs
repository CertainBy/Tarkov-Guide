import { geometry, withinMap } from '../web/core.js'
import { trailGroups } from '../web/raid.js'
import maps from '../web/maps.json' with { type: 'json' }

export function recentShots(ordered, map) {
  const region = Object.hasOwn(maps, map) ? geometry(map, maps[map]) : null
  const { groups, last } = trailGroups(ordered, (at) => !region || withinMap(region, at))
  const shots = groups.map(({ first, latest }) => first === latest ? first : { ...first, latest })
  // Keep one out-of-bounds sample if it is the only information for the UI.
  return { shot: groups.at(-1)?.latest ?? last ?? null, shots }
}
