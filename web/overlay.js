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
    if (snapshot.explicit || !queuedSnapshot?.explicit) queuedSnapshot = snapshot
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
    overlayFollowRaid: desktopDefaults.overlayFollowRaid,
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
let lastRaid = ''
let lastShot = null
let hasExplicitPin = false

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
  const floorBtn = $('ovFloorBtn')
  if (floors.length > 1) {
    const label = floorLabel(curFloorId)
    floorPill.hidden = true
    floorBtn.hidden = false
    floorBtn.innerHTML = icon('building-2', 14) + '<span>' + esc(label) + '</span>'
    floorBtn.title = '切换楼层（当前：' + label + '）'
    floorBtn.setAttribute('aria-label', '切换楼层，当前' + label)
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

  document.querySelector('[data-ov="smaller"]').innerHTML = icon('shrink', 15)
  document.querySelector('[data-ov="larger"]').innerHTML = icon('expand', 15)

  const zoomBtns = $('ovZoom').querySelectorAll('button')
  if (zoomBtns[0]) zoomBtns[0].innerHTML = icon('scan', 14)
  if (zoomBtns[1]) zoomBtns[1].innerHTML = icon('plus', 14)
  if (zoomBtns[2]) zoomBtns[2].innerHTML = icon('minus', 14)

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

function switchMap(nextKey, { floorIndex = 0, resetDynamic = true, fitView = true } = {}) {
  if (!Object.hasOwn(locations, nextKey)) return
  closeDetail()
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
    snapshot: canvasSnapshot(),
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

  if (selected?.kind === 'quest' && (!state.layers.tasks || !state.quests.some((q) =>
    q.map === state.map && q.at[0] === selected.at[0] && q.at[1] === selected.at[1] &&
    q.taskId === selected.quest?.taskId && q.goalId === selected.quest?.goalId &&
    (q.title || '任务目标') === selected.title && (q.info || '') === selected.info))) closeDetail()
  if (selected?.kind === 'exit' && !state.layers.exits && state.focusExit < 0) closeDetail()

  if (snapshot.explicit) {
    hasExplicitPin = true
    const targetMap = Object.hasOwn(locations, snapshot.map) ? snapshot.map : state.map
    const targetFloor = Number.isInteger(snapshot.floor) ? snapshot.floor : 0
    const automatic = snapshot.position?.automatic
    state.focusExit = Number.isInteger(snapshot.focusExit) ? snapshot.focusExit : -1
    state.position = automatic ? null : snapshot.position || null
    state.trail = !automatic && Array.isArray(snapshot.trail) ? snapshot.trail : []
    switchMap(targetMap, { floorIndex: targetFloor, resetDynamic: false, fitView: true })
    // A delayed explicit send can outlive its raid. Only the latest scan owns the automatic marker.
    const data = latestStatus?.data
    const raid = data && activeRaid(data)
    const track = raid?.map === targetMap ? raidTrack(data, raid, canvas.inMap) : null
    lastShot = track?.endpoint || null
    if (automatic && lastShot) placeShot(lastShot, track.trail, false)
    const focus = maps[targetMap].exits[state.focusExit]?.at ?? (automatic ? state.position?.at : snapshot.focusAt)
    if (Array.isArray(focus) && focus.length === 2 && canvas.inMap(focus)) {
      canvas.center(focus, Number(snapshot.focusZoom) > 0 ? Number(snapshot.focusZoom) : 1.45)
    } else if (state.position?.at && canvas.inMap(state.position.at)) {
      canvas.center(state.position.at, 1.35)
    }
    return
  }

  // A passive main-window paint never moves a paused view or replaces an explicit pin.
  if (prefs.overlayFollowRaid && !hasExplicitPin && !lastRaid) {
    if (snapshot.map !== state.map && Object.hasOwn(locations, snapshot.map)) {
      switchMap(snapshot.map, { floorIndex: snapshot.floor ?? 0 })
    }
    if (snapshot.map === state.map && !snapshot.position?.automatic) {
      state.focusExit = snapshot.focusExit ?? -1
      state.position = snapshot.position || null
      state.trail = snapshot.trail || []
    }
  }
  if (prevDanger !== state.layers.danger) void canvas.drawBase(state.layers.danger)
  paintOverlay()
}

function clearAutomaticPosition() {
  if (!state.position?.automatic) return
  state.position = null
  state.trail = []
  paintOverlay()
}

function applyStatus(envelope, resume = false) {
  if (!envelope?.data || envelope.seq < (latestStatus?.seq ?? 0)) return
  latestStatus = envelope
  const raid = activeRaid(envelope.data)
  if (!raid) {
    lastRaid = ''
    lastShot = null
    clearAutomaticPosition()
    return
  }
  if (!prefs.overlayFollowRaid) {
    if (lastRaid !== raid.id) {
      lastRaid = raid.id
      lastShot = null
      clearAutomaticPosition()
    }
    return
  }
  if (lastRaid !== raid.id || resume) {
    lastRaid = raid.id
    lastShot = null
    hasExplicitPin = false
    switchMap(raid.map)
  }
  if (state.map !== raid.map) return
  const { endpoint, trail } = raidTrack(envelope.data, raid, canvas.inMap)
  if (!endpoint) {
    lastShot = null
    clearAutomaticPosition()
    return
  }
  if (sameShot(endpoint, lastShot)) {
    if (state.position?.automatic && JSON.stringify(state.trail) !== JSON.stringify(trail)) {
      state.trail = trail
      paintOverlay()
    }
    return
  }
  lastShot = endpoint
  placeShot(endpoint, trail, state.locate.autoFloor)
  if (!hasExplicitPin || state.focusExit < 0) canvas.center(state.position.at, 1.35)
}

function placeShot(endpoint, trail, autoFloor) {
  const { at, xyz, heading, floor } = shotPlacement(endpoint, {
    map: maps[state.map], floors: canvas.getFloors(), region: canvas.getRegion(), autoFloor,
  })
  if (floor >= 0 && floor !== canvas.getFloor()) {
    canvas.setFloor(floor)
    state.floor = floor
  }
  state.position = { at, xyz, heading, name: '截图位置', automatic: true }
  state.trail = trail
  paintOverlay()
}

function applyPrefs(payload) {
  const wasFollowing = prefs.overlayFollowRaid
  prefs = { ...prefs, ...payload?.prefs }
  if (!wasFollowing && prefs.overlayFollowRaid) applyStatus(latestStatus, true)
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
      void bridge.updatePrefs({ overlayFollowRaid: !prefs.overlayFollowRaid })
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
    case 'smaller':
    case 'larger':
      void bridge.sizeStep(btn.dataset.ov === 'larger' ? 1 : -1)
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
switchMap(state.map, { floorIndex: state.floor, resetDynamic: false, fitView: true })
if (queuedPrefs) applyPrefs(queuedPrefs)
applyStatus(queuedStatus?.seq > (boot?.statusEnvelope?.seq ?? 0) ? queuedStatus : boot?.statusEnvelope)
if (boot?.snapshot?.explicit) applySnapshot(boot.snapshot)
if (queuedSnapshot) applySnapshot(queuedSnapshot)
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
