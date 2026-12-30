import { locations } from './landmarks.js'
import { desktopDefaults, opacityPercent } from './desktop-defaults.js'
import { bearingLabel } from './core.js'
import { activeRaid, raidTrack, sameShot, shotPlacement } from './raid.js'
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
    overlayOpacity: desktopDefaults.overlayOpacity,
    overlayClickThrough: desktopDefaults.overlayClickThrough,
    overlayHotkey: '',
    overlayLockHotkey: '',
  },
  boot?.prefs || {},
)

const state = {
  map: Object.hasOwn(locations, boot?.snapshot?.map) ? boot.snapshot.map : 'ground-zero',
  floor: Number.isInteger(boot?.snapshot?.floor) ? boot.snapshot.floor : 0,
  side: boot?.snapshot?.side === 'scav' ? 'scav' : 'pmc',
  focusExit: Number.isInteger(boot?.snapshot?.focusExit) ? boot.snapshot.focusExit : -1,
  position: boot?.snapshot?.position?.automatic ? null : boot?.snapshot?.position || null,
  trail: boot?.snapshot?.position?.automatic ? [] : boot?.snapshot?.trail || [],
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

let latestStatus = null
let automatic = false
let lastShot = null

let selected = null
let winDrag = null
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
  interactiveMarkers: (action) => /^(quest|exit):\d+$/.test(action),
  onPaint: followDetail,
  ignorePointerSelector: 'button,input,label,.overlay-bar,.ov-zoom',
})

function canvasSnapshot() {
  const { layers, locate, side, focusExit, position, trail, quests } = state
  return {
    layers, locate, side, focusExit, position, trail,
    quests: quests.map((point, index) => ({
      ...point, title: point.title || '任务目标', action: 'quest:' + index,
    })),
  }
}

function closeDetail() {
  if (selected) void bridge.detail(null)
  selected = null
}

bridge.onDetailClosed(() => { selected = null })

function anchorY(at) {
  return Math.round(grid.offsetTop + Math.max(0, Math.min(grid.clientHeight, canvas.screen(at)[1])))
}

function followDetail() {
  if (!selected) return
  const y = anchorY(selected.at)
  if (selected.y !== y) {
    selected.y = y
    void bridge.detail({ y })
  }
}

$('markers').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-mark]')
  if (!button || prefs.overlayClickThrough || canvas.isStopClick()) return
  const mark = canvas.getMarks()[Number(button.dataset.mark)]
  if (!mark) return
  const [kind, index] = mark.action.split(':')
  const y = anchorY(mark.at)
  selected = { kind, at: mark.at, y, title: mark.title, info: mark.info, quest: mark.quest }
  void bridge.detail({ kind, index: Number(index), map: state.map, y })
})

function paintOverlay() {
  canvas.paint(canvasSnapshot())
  updateHud()
}

function updateHud() {
  const m = maps[state.map]
  const floors = canvas.getFloors()
  const curFloorId = floors[canvas.getFloor()] || ''
  $('overlayMapName').textContent = m?.name || state.map
  const floorPill = $('overlayFloorPill')
  floorPill.hidden = floors.length <= 1
  floorPill.textContent = floors.length > 1 ? floorLabel(curFloorId) : ''
  floorPill.title = floorPill.textContent

  const compass = $('ovCompass')
  if (compass) {
    compass.style.setProperty('--angle', canvas.getRegion().north + 'deg')
  }


  const pct = opacityPercent(prefs.overlayOpacity)
  const slider = $('ovOpacity')
  if (document.activeElement !== slider) slider.value = String(pct)
  $('ovOpacityVal').textContent = pct + '%'

  const locked = Boolean(prefs.overlayClickThrough)
  document.body.classList.toggle('is-locked', locked)
  $('markers').inert = locked
  if (locked) cancelDrag()
  const lockKey = prefs.overlayLockHotkey
  const hideKey = prefs.overlayHotkey
  const unlock = lockKey ? '按 ' + lockKey + ' 解锁' : '右键托盘图标解锁'
  const lockBtn = $('ovLockBtn')
  lockBtn.innerHTML = icon(locked ? 'lock' : 'lock-open', 14)
  lockBtn.classList.toggle('is-locked', locked)
  lockBtn.setAttribute('aria-pressed', String(locked))
  lockBtn.title = locked ? '鼠标穿透已开，' + unlock : '开启鼠标穿透（' + unlock + '）'

  $('ovMainBtn').innerHTML = icon('square-arrow-out-up-right', 14)
  $('ovHideBtn').innerHTML = icon('x', 14)
  $('ovHideBtn').title = '隐藏悬浮窗' + (hideKey ? '（' + hideKey + '）' : '')

  const banner = $('ovLockBanner')
  banner.hidden = !locked
  if (locked) {
    banner.innerHTML = icon('lock', 13) + '<span>穿透中 · ' + esc(unlock) + '</span>'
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

function applySnapshot(snapshot, initial = false) {
  if (!snapshot || typeof snapshot !== 'object') return
  const map = Object.hasOwn(locations, snapshot.map) ? snapshot.map : state.map
  const floor = snapshot.floor ?? 0
  const changedMap = initial || map !== state.map
  const changedFloor = floor !== state.floor
  const changedExit = changedMap || state.focusExit !== (snapshot.focusExit ?? -1)
  const previous = state.position
  if (changedMap || changedFloor) closeDetail()
  state.map = map
  state.focusExit = snapshot.focusExit ?? -1
  automatic = snapshot.position?.automatic === true
  if (!automatic || changedMap) {
    lastShot = null
    state.position = automatic ? null : snapshot.position || null
    state.trail = automatic ? [] : snapshot.trail || []
  }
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

  if (selected?.kind === 'quest' && (!state.layers.tasks || !state.quests.some((q) =>
    q.map === state.map && q.at[0] === selected.at[0] && q.at[1] === selected.at[1] &&
    q.taskId === selected.quest?.taskId && q.goalId === selected.quest?.goalId &&
    (q.title || '任务目标') === selected.title && (q.info || '') === selected.info))) closeDetail()
  if (selected?.kind === 'exit' && !state.layers.exits && state.focusExit < 0) closeDetail()

  // The main window owns map and floor, including manual corrections during a raid.
  if (changedMap) {
    canvas.setMap(map, { floorIndex: floor, snapshot: canvasSnapshot() })
  } else {
    if (changedFloor) canvas.setFloor(floor)
    if (prevDanger !== state.layers.danger) void canvas.drawBase(state.layers.danger)
  }
  state.floor = canvas.getFloor()
  const newShot = automatic && updateAutomaticPosition()
  paintOverlay()
  const exit = changedExit && maps[map].exits[state.focusExit]?.at
  const manualMoved = !automatic && state.position && (changedMap || previous?.automatic ||
    previous?.at[0] !== state.position.at[0] || previous?.at[1] !== state.position.at[1])
  const focus = snapshot.focusAt || exit || (manualMoved && state.position.at)
  if (focus && canvas.inMap(focus)) canvas.center(focus, snapshot.focusZoom || 1.45)
  else if (newShot && state.position && state.focusExit < 0) canvas.center(state.position.at, 1.35)
}

// Only the live scanner can supply an automatic fix. A late context cannot
// resurrect an expired raid, or override the floor selected in the main window.
function updateAutomaticPosition() {
  const data = latestStatus?.data
  const raid = data && activeRaid(data)
  const track = raid?.map === state.map ? raidTrack(data, raid, canvas.inMap) : null
  const endpoint = track?.endpoint || null
  const changed = !sameShot(endpoint, lastShot)
  lastShot = endpoint
  if (!endpoint) {
    const hadPosition = !!state.position
    state.position = null
    state.trail = []
    return hadPosition
  }
  if (!changed && JSON.stringify(state.trail) === JSON.stringify(track.trail)) return false
  const { at, xyz, heading } = shotPlacement(endpoint, {
    map: maps[state.map], floors: canvas.getFloors(), region: canvas.getRegion(), autoFloor: false,
  })
  state.position = { at, xyz, heading, name: '截图位置', automatic: true }
  state.trail = track.trail
  return changed
}

function applyStatus(envelope) {
  if (!envelope?.data || envelope.seq < (latestStatus?.seq ?? 0)) return
  latestStatus = envelope
  if (!automatic) return
  const previousTrail = state.trail
  const changed = updateAutomaticPosition()
  if (changed || previousTrail !== state.trail) paintOverlay()
  if (changed && state.position && state.focusExit < 0) canvas.center(state.position.at, 1.35)
}

function applyPrefs(payload) {
  prefs = { ...prefs, ...payload?.prefs }
  updateHud()
}

// Pointer capture keeps drags alive outside this non-activating window.
// Send displacement from the original screen point, never window-relative deltas.
for (const edge of ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']) {
  const handle = document.createElement('div')
  handle.dataset.edge = edge
  handle.style.cursor = edge + '-resize'
  handle.title = '拖动调整窗口大小'
  if (edge.length === 2) handle.className = 'corner'
  $('ovEdges').append(handle)
}

function cancelDrag() {
  if (!winDrag) return
  const { handle, id } = winDrag
  winDrag = null
  handle.classList.remove('dragging')
  if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
}

document.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('#overlayDrag, [data-edge]')
  if (!handle || winDrag || e.button !== 0 || prefs.overlayClickThrough) return
  handle.setPointerCapture(e.pointerId)
  winDrag = { handle, id: e.pointerId, x: e.screenX, y: e.screenY, dx: 0, dy: 0 }
  handle.classList.add('dragging')
  void bridge.startDrag(handle.dataset.edge || 'move')
})

function updateDrag(e) {
  if (!winDrag || e.pointerId !== winDrag.id) return
  const end = e.type !== 'pointermove' || !(e.buttons & 1)
  if (e.type === 'pointermove') {
    const dx = Math.round(e.screenX - winDrag.x)
    const dy = Math.round(e.screenY - winDrag.y)
    if (!end && dx === winDrag.dx && dy === winDrag.dy) return
    winDrag.dx = dx
    winDrag.dy = dy
  }
  void bridge.drag(winDrag.dx, winDrag.dy, end)
  if (end) cancelDrag()
}

for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
  document.addEventListener(type, updateDrag)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelDrag()
})

document.querySelector('[data-ov="fit"]').innerHTML = icon('scan', 14)
document.querySelector('[data-ov="zoom-in"]').innerHTML = icon('plus', 16)
document.querySelector('[data-ov="zoom-out"]').innerHTML = icon('minus', 16)

$('ovOpacity').addEventListener('input', (e) => {
  const pct = opacityPercent(e.target.valueAsNumber / 100)
  $('ovOpacityVal').textContent = pct + '%'
  prefs.overlayOpacity = pct / 100
  void bridge.updatePrefs({ overlayOpacity: prefs.overlayOpacity })
})

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ov]')
  if (!btn || prefs.overlayClickThrough) return
  switch (btn.dataset.ov) {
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

initialized = true
canvas.drawContours()
if (queuedPrefs) prefs = { ...prefs, ...queuedPrefs.prefs }
latestStatus = queuedStatus?.seq > (boot?.statusEnvelope?.seq ?? 0) ? queuedStatus : boot?.statusEnvelope
applySnapshot(queuedSnapshot || boot?.snapshot || {}, true)
queuedPrefs = queuedStatus = queuedSnapshot = null

let lastGridWidth = grid.clientWidth
let lastGridHeight = grid.clientHeight
new ResizeObserver(() => {
  const width = grid.clientWidth
  const height = grid.clientHeight
  if (width <= 0 || height <= 0) return
  if (width === lastGridWidth && height === lastGridHeight) return
  canvas.drawContours()
  canvas.resize(lastGridWidth, lastGridHeight)
  lastGridWidth = width
  lastGridHeight = height
}).observe(grid)
