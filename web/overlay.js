import { locations } from './landmarks.js'
import { bearingLabel, headingFromQuaternion, mapKey, matchFloor } from './core.js'
import { createMapCanvas, floorLabel } from './map-canvas.js'

const $ = (id) => document.getElementById(id)
const json = async (p) => {
  const r = await fetch(p)
  if (!r.ok) throw Error(p)
  return r.json()
}
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  )

const bridge = window.tarkovOverlay
let initialized = false
let queuedSnapshot = null
let queuedPrefs = null
let queuedStatus = null

const [maps, icons, boot] = await Promise.all([
  ...['maps.json', 'icons.json'].map(json),
  bridge.bootstrap(),
])

const icon = (n, w = 16) =>
  '<svg aria-hidden="true" width="' +
  w +
  '" height="' +
  w +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[n] || '') +
  '</svg>'

let prefs = Object.assign(
  {
    overlayOpacity: 0.9,
    overlayClickThrough: false,
    overlayFollowRaid: true,
    overlayHotkeyEnabled: true,
    overlayHotkey: 'Alt+N',
    overlayLockHotkeyEnabled: true,
    overlayLockHotkey: 'Alt+L',
  },
  boot?.prefs || {},
)

const state = {
  map: Object.hasOwn(locations, boot?.snapshot?.map) ? boot.snapshot.map : 'ground-zero',
  floor: Number.isInteger(boot?.snapshot?.floor) ? boot.snapshot.floor : 0,
  side: boot?.snapshot?.side === 'scav' ? 'scav' : 'pmc',
  focusExit: Number.isInteger(boot?.snapshot?.focusExit) ? boot.snapshot.focusExit : -1,
  position: boot?.snapshot?.position || null,
  trail: Array.isArray(boot?.snapshot?.trail) ? boot.snapshot.trail : [],
  layers: Object.assign(
    { labels: true, exits: true, danger: true, tasks: true, switches: false },
    boot?.snapshot?.layers || {},
  ),
  locate: Object.assign(
    { heading: true, trail: true, autoFloor: true },
    boot?.snapshot?.locate || {},
  ),
  quests: Array.isArray(boot?.snapshot?.quests) ? boot.snapshot.quests : [],
}

let lastStatusSeq = 0
let lastRaid = ''
let lastShot = 0
let hasExplicitPin = false

const grid = $('map')
const canvas = createMapCanvas({
  container: grid,
  terrainCanvas: $('terrain'),
  fieldEl: $('field'),
  baseEl: $('base'),
  linesEl: $('lines'),
  markersEl: $('markers'),
  scaleEl: $('scale'),
  maps,
  locations,
  icon,
  esc,
  compact: true,
  interactiveMarkers: false,
  ignorePointerSelector: 'button,input,label,.overlay-bar,.ov-zoom',
})

function recentRaid(raid) {
  return raid && Date.now() - Date.parse(raid.stamp.replace(' ', 'T')) < 3600000
}

function paintOverlay() {
  canvas.paint({
    layers: state.layers,
    locate: state.locate,
    side: state.side,
    focusExit: state.focusExit,
    position: state.position,
    trail: state.trail,
    quests: state.quests,
  })
  updateHud()
}

function updateHud() {
  const m = maps[state.map]
  const floors = canvas.getFloors()
  const curFloorId = floors[canvas.getFloor()] || ''
  $('overlayMapName').textContent = m?.name || state.map
  const floorPill = $('overlayFloorPill')
  const floorBtn = $('ovFloorBtn')
  if (floors.length > 1) {
    const label = floorLabel(curFloorId)
    floorPill.hidden = false
    floorPill.textContent = label
    floorBtn.hidden = false
    floorBtn.innerHTML = icon('building-2', 14) + '<span>' + esc(label) + '</span>'
    floorBtn.title = '切换楼层（当前：' + label + '）'
  } else {
    floorPill.hidden = true
    floorBtn.hidden = true
  }

  const compass = $('ovCompass')
  if (compass) {
    compass.style.setProperty('--angle', canvas.getRegion().north + 'deg')
  }

  const followOn = prefs.overlayFollowRaid !== false
  const followBtn = $('ovFollowBtn')
  followBtn.innerHTML = icon('radio', 14)
  followBtn.classList.toggle('is-active', followOn)
  followBtn.setAttribute('aria-pressed', String(followOn))
  followBtn.title = followOn ? '战局自动跟随：开（点此暂停）' : '战局自动跟随：关（点此开启）'

  const pct = Math.round(Math.max(0.5, Math.min(1, Number(prefs.overlayOpacity) || 0.9)) * 100)
  const slider = $('ovOpacity')
  if (document.activeElement !== slider) slider.value = String(pct)
  $('ovOpacityVal').textContent = pct + '%'

  const locked = Boolean(prefs.overlayClickThrough)
  document.body.classList.toggle('is-locked', locked)
  const lockKey = prefs.overlayLockHotkey || 'Alt+L'
  const hideKey = prefs.overlayHotkey || 'Alt+N'
  const lockBtn = $('ovLockBtn')
  lockBtn.innerHTML = icon(locked ? 'lock' : 'lock-open', 14)
  lockBtn.classList.toggle('is-locked', locked)
  lockBtn.setAttribute('aria-pressed', String(locked))
  lockBtn.title = locked ? '鼠标穿透已开，按 ' + lockKey + ' 解锁' : '开启鼠标穿透（' + lockKey + '）'

  $('ovMainBtn').innerHTML = icon('square-arrow-out-up-right', 14)
  $('ovHideBtn').innerHTML = icon('x', 14)
  $('ovHideBtn').title = '隐藏悬浮窗（' + hideKey + '）'

  const zoomBtns = $('ovZoom').querySelectorAll('button')
  if (zoomBtns[0]) zoomBtns[0].innerHTML = icon('scan', 14)
  if (zoomBtns[1]) zoomBtns[1].innerHTML = icon('plus', 14)
  if (zoomBtns[2]) zoomBtns[2].innerHTML = icon('minus', 14)

  const banner = $('ovLockBanner')
  banner.hidden = !locked
  if (locked) {
    banner.innerHTML = icon('lock', 13) + '<span>穿透中 · ' + esc(lockKey) + ' 解锁</span>'
  } else {
    banner.textContent = ''
  }

  const coords = $('ovCoords')
  if (state.position?.xyz) {
    const bearing = state.position.heading && state.locate.heading ? bearingLabel(state.position.heading.bearing) : null
    coords.hidden = false
    coords.textContent = state.position.xyz + (bearing ? ' · ' + bearing.text : '')
  } else if (state.position?.name) {
    coords.hidden = false
    coords.textContent = state.position.name + (state.position.desc ? ' · ' + state.position.desc : '')
  } else {
    coords.hidden = true
    coords.textContent = ''
  }
}

function switchMap(nextKey, { floorIndex = 0, resetDynamic = true, fitView = true } = {}) {
  if (!Object.hasOwn(locations, nextKey)) return
  state.map = nextKey
  state.floor = floorIndex
  if (resetDynamic) {
    state.position = null
    state.trail = []
    state.focusExit = -1
  }
  canvas.setMap(nextKey, {
    floorIndex,
    fitView,
    snapshot: {
      layers: state.layers,
      locate: state.locate,
      side: state.side,
      focusExit: state.focusExit,
      position: state.position,
      trail: state.trail,
      quests: state.quests,
    },
  })
  state.floor = canvas.getFloor()
  updateHud()
}

function applySnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return
  const prevDanger = state.layers.danger
  if (snapshot.layers && typeof snapshot.layers === 'object') {
    state.layers = Object.assign({}, state.layers, snapshot.layers)
  }
  if (snapshot.locate && typeof snapshot.locate === 'object') {
    state.locate = Object.assign({}, state.locate, snapshot.locate)
  }
  if (snapshot.side === 'pmc' || snapshot.side === 'scav') {
    state.side = snapshot.side
  }
  if (Array.isArray(snapshot.quests)) {
    state.quests = snapshot.quests
  }

  if (snapshot.explicit) {
    hasExplicitPin = true
    const targetMap = Object.hasOwn(locations, snapshot.map) ? snapshot.map : state.map
    const targetFloor = Number.isInteger(snapshot.floor) ? snapshot.floor : 0
    state.focusExit = Number.isInteger(snapshot.focusExit) ? snapshot.focusExit : -1
    state.position = snapshot.position || null
    state.trail = Array.isArray(snapshot.trail) ? snapshot.trail : []
    switchMap(targetMap, { floorIndex: targetFloor, resetDynamic: false, fitView: true })
    if (Array.isArray(snapshot.focusAt) && snapshot.focusAt.length === 2 && canvas.inMap(snapshot.focusAt)) {
      canvas.center(snapshot.focusAt, Number(snapshot.focusZoom) > 0 ? Number(snapshot.focusZoom) : 1.45)
    } else if (state.position?.at && canvas.inMap(state.position.at)) {
      canvas.center(state.position.at, 1.35)
    }
    return
  }

  // Passive context sync from main window: keep quests/layers/side fresh; only mirror map/position when matching or uninitialized.
  if (snapshot.map === state.map) {
    if (Number.isInteger(snapshot.focusExit)) state.focusExit = snapshot.focusExit
    if (snapshot.position && !state.position?.automatic) state.position = snapshot.position
    if (Array.isArray(snapshot.trail) && !state.trail.length) state.trail = snapshot.trail
  } else if (!hasExplicitPin && !lastRaid && Object.hasOwn(locations, snapshot.map)) {
    switchMap(snapshot.map, {
      floorIndex: Number.isInteger(snapshot.floor) ? snapshot.floor : 0,
      resetDynamic: false,
      fitView: true,
    })
    return
  }
  if (prevDanger !== state.layers.danger) void canvas.drawBase(state.layers.danger)
  paintOverlay()
}

function syncTrail(shots) {
  const next = []
  for (const s of shots) {
    const at = [s.x, s.z]
    if (!canvas.inMap(at)) continue
    const prev = next.at(-1)
    if (prev && Math.hypot(prev.at[0] - at[0], prev.at[1] - at[1]) < 0.5) continue
    next.push({ at, time: s.time })
  }
  state.trail = next.slice(-10)
}

function applyStatus(envelope) {
  if (!envelope) return
  const seq = Number.isFinite(envelope?.seq) ? envelope.seq : 0
  const data = Object.hasOwn(envelope, 'data') ? envelope.data : envelope
  if (!data) return
  if (seq > 0 && seq < lastStatusSeq) return
  if (seq > lastStatusSeq) lastStatusSeq = seq

  const raid = data.raid
  const k = mapKey(raid?.key)
  const isFresh = recentRaid(raid)
  const followOn = prefs.overlayFollowRaid !== false

  if (lastRaid !== raid?.stamp && raid && data.mode === 'pve') {
    lastShot = 0
    if (isFresh && followOn && k) {
      hasExplicitPin = false
      switchMap(k, { floorIndex: 0, resetDynamic: true, fitView: true })
    } else if (lastRaid && (state.position || state.trail.length)) {
      state.position = null
      state.trail = []
      paintOverlay()
    }
    lastRaid = raid.stamp
  }

  if (data.shot && data.shot.time > lastShot && state.map === k && isFresh && data.mode === 'pve') {
    lastShot = data.shot.time
    const batch = Array.isArray(data.shots) && data.shots.length ? data.shots : [data.shot]
    const valid = batch.filter((s) => canvas.inMap([s.x, s.z]))
    const endpoint = valid.at(-1)
    if (endpoint) {
      syncTrail(valid)
      const floors = canvas.getFloors()
      if (state.locate.autoFloor && floors.length > 1) {
        const targetFloor = matchFloor(maps[state.map], floors, endpoint.x, endpoint.y, endpoint.z)
        if (targetFloor >= 0 && targetFloor !== canvas.getFloor()) {
          canvas.setFloor(targetFloor)
          state.floor = targetFloor
        }
      }
      const heading = endpoint.q ? headingFromQuaternion(canvas.getRegion(), endpoint.q) : null
      const xyz = 'X ' + endpoint.x + '   Y ' + endpoint.y + '   Z ' + endpoint.z
      state.position = {
        at: [endpoint.x, endpoint.z],
        name: '截图位置',
        desc: new Date(endpoint.time).toLocaleTimeString('zh-CN') + ' · ' + xyz,
        xyz,
        automatic: true,
        heading,
      }
      paintOverlay()
      canvas.center(state.position.at, 1.35)
    }
  }
}

function applyPrefs(payload) {
  if (payload?.prefs) {
    prefs = Object.assign({}, prefs, payload.prefs)
  }
  updateHud()
}

// Drag the frameless overlay window via main-process moveBy so focusable:false never loses dragging or steals focus.
const dragHandle = $('overlayDrag')
let winDrag = null
let moveInFlight = false
let pendingDx = 0
let pendingDy = 0
function flushOverlayMove() {
  if (moveInFlight || (pendingDx === 0 && pendingDy === 0)) return
  const dx = pendingDx
  const dy = pendingDy
  pendingDx = 0
  pendingDy = 0
  moveInFlight = true
  void bridge.moveBy(dx, dy).catch(() => {}).finally(() => {
    moveInFlight = false
    if (pendingDx !== 0 || pendingDy !== 0) flushOverlayMove()
  })
}
dragHandle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || prefs.overlayClickThrough) return
  dragHandle.setPointerCapture(e.pointerId)
  winDrag = { x: e.screenX, y: e.screenY }
  dragHandle.classList.add('dragging')
})
dragHandle.addEventListener('pointermove', (e) => {
  if (!winDrag) return
  const dx = Math.round(e.screenX - winDrag.x)
  const dy = Math.round(e.screenY - winDrag.y)
  if (dx === 0 && dy === 0) return
  winDrag.x += dx
  winDrag.y += dy
  pendingDx += dx
  pendingDy += dy
  flushOverlayMove()
})
dragHandle.addEventListener('lostpointercapture', () => {
  winDrag = null
  dragHandle.classList.remove('dragging')
})

$('ovOpacity').addEventListener('input', (e) => {
  const pct = Math.max(50, Math.min(100, Math.round(Number(e.target.value) || 90)))
  $('ovOpacityVal').textContent = pct + '%'
  prefs.overlayOpacity = pct / 100
  void bridge.updatePrefs({ overlayOpacity: prefs.overlayOpacity })
})

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ov]')
  if (!btn || prefs.overlayClickThrough) return
  switch (btn.dataset.ov) {
    case 'floor-next': {
      const floors = canvas.getFloors()
      if (floors.length > 1) {
        const nextFloor = (canvas.getFloor() + 1) % floors.length
        canvas.setFloor(nextFloor)
        state.floor = nextFloor
        updateHud()
      }
      break
    }
    case 'toggle-follow': {
      const next = !(prefs.overlayFollowRaid !== false)
      prefs.overlayFollowRaid = next
      updateHud()
      void bridge.updatePrefs({ overlayFollowRaid: next })
      break
    }
    case 'toggle-lock': {
      const next = !prefs.overlayClickThrough
      prefs.overlayClickThrough = next
      updateHud()
      void bridge.updatePrefs({ overlayClickThrough: next })
      break
    }
    case 'focus-main':
      void bridge.focusMain()
      break
    case 'hide':
      void bridge.hide()
      break
    case 'fit':
      canvas.fit()
      break
    case 'zoom-in':
      canvas.zoom(1.3)
      break
    case 'zoom-out':
      canvas.zoom(1 / 1.3)
      break
  }
})

bridge.onSnapshot?.((snapshot) => {
  if (!initialized) {
    queuedSnapshot = snapshot
    return
  }
  applySnapshot(snapshot)
})
bridge.onPrefsChanged?.((payload) => {
  if (!initialized) {
    queuedPrefs = payload
    return
  }
  applyPrefs(payload)
})
bridge.onStatusUpdated?.((envelope) => {
  if (!initialized) {
    queuedStatus = envelope
    return
  }
  applyStatus(envelope)
})

initialized = true
canvas.drawContours()
switchMap(state.map, { floorIndex: state.floor, resetDynamic: false, fitView: true })
if (boot?.statusEnvelope) applyStatus(boot.statusEnvelope)
if (queuedPrefs) {
  applyPrefs(queuedPrefs)
  queuedPrefs = null
}
if (queuedSnapshot) {
  applySnapshot(queuedSnapshot)
  queuedSnapshot = null
}
if (queuedStatus) {
  applyStatus(queuedStatus)
  queuedStatus = null
}

let lastGridWidth = grid.clientWidth
let lastGridHeight = grid.clientHeight
new ResizeObserver(() => {
  const width = grid.clientWidth
  const height = grid.clientHeight
  if (width <= 0 || height <= 0) return
  if (width === lastGridWidth && height === lastGridHeight) return
  lastGridWidth = width
  lastGridHeight = height
  canvas.drawContours()
  canvas.fit()
}).observe(grid)
