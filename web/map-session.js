import { activeRaid, appendTrail, raidTrack, sameShot } from './raid.js'

// Own the main map's location and trail. Manual pins survive the end of a raid.
export function createMapSession({ getMap, setMap, inMap }) {
  let position = null, trail = [], cutoff = 0
  let lastRaid = '', lastShot = null, lastOutside = null
  let logs, screenshots

  function clear(time) {
    position = null
    trail = []
    cutoff = Math.max(lastShot?.time || 0, time || 0)
  }

  function resetMap() {
    lastShot = lastOutside = null
    clear(0)
  }

  function place(next) {
    if (!next.automatic && next.xyz) {
      if (position?.automatic) trail = []
      appendTrail(trail, next.at, Date.now())
    }
    position = next
  }

  function observe(data, follow) {
    const raid = activeRaid(data)
    const changedRaid = lastRaid !== (raid?.id || '')
    const changedSource = logs !== data.logPath || screenshots !== data.shotConfig?.custom
    logs = data.logPath
    screenshots = data.shotConfig?.custom
    let redraw = false
    if (changedSource || changedRaid) {
      lastShot = lastOutside = null
      cutoff = 0
      lastRaid = raid?.id || ''
      if (raid && follow && changedRaid) setMap(raid.map)
      else if (position?.automatic) {
        clear(0)
        redraw = true
      }
    }
    if (!raid || raid.map !== getMap()) return { redraw }

    const track = raidTrack(data, raid, inMap, cutoff)
    if (!track.endpoint) {
      const outside = track.outside && !sameShot(data.shot, lastOutside)
      lastOutside = track.outside ? data.shot : null
      lastShot = null
      if (position?.automatic) {
        clear(0)
        redraw = true
      }
      return { redraw, outside }
    }
    lastOutside = null
    if (sameShot(track.endpoint, lastShot)) {
      if (position?.automatic && JSON.stringify(trail) !== JSON.stringify(track.trail)) {
        trail = track.trail
        redraw = true
      }
      return { redraw }
    }
    lastShot = track.endpoint
    trail = track.trail
    return { shot: lastShot }
  }

  return {
    clear, resetMap, place, observe,
    get position() { return position },
    get trail() { return trail },
  }
}
