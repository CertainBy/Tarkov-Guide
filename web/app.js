import { locations } from './landmarks.js'
import { deriveGuideImageUrl, guideImageFallbackUrl, collectTaskDetailGuides, matchTaskGuide, normalizeTaskGuidesIndex } from './task-guides.js'
import { referenceView } from './reference-view.js'
import { folderControls, logFolderControls } from './folder-controls.js'
import {
  FLOOR_NAMES,
  SELF_LEGEND_SVG,
  createMapCanvas,
  ensureTerminalStoryExit,
  floorLabelList,
  getMapFloors,
  getMapLandmarks,
  goalInfo,
} from './map-canvas.js'
import {
  mapKey,
  parseShotDetail,
  headingFromQuaternion,
  bearingLabel,
  matchFloor,
  setProgress,
  statusOf,
  mergeLog,
  countPendingLogChanges,
  localStamp,
} from './core.js'

const $ = (id) => document.getElementById(id)
const json = async (p) => {
  const r = await fetch(p)
  if (!r.ok) throw Error(p)
  return r.json()
}
const bridge = window.tarkovGuide
let initialized = false
let taskGuides = normalizeTaskGuidesIndex()
async function loadTaskGuides() {
  try {
    const r = await fetch('task-guides/index.json')
    if (!r.ok) return
    taskGuides = normalizeTaskGuidesIndex(await r.json())
  } catch {
    return
  }
  if (!initialized || !taskGuides.entries.length) return
  paint()
  if (bubbleQuest) showBubble(bubbleQuest)
  if (dlg.open && $('taskstate')) {
    if (document.activeElement === $('note')) detailNeedsRefresh = true
    else detail(expanded, true)
  }
}
void loadTaskGuides()
let queuedCatalog = null
let queuedStatus = null
let queuedPriceUpdate = null
bridge.onTaskCatalogChanged?.((catalog) => {
  if (!initialized) {
    if (!queuedCatalog || (catalog?.revision || 0) >= (queuedCatalog.revision || 0)) queuedCatalog = catalog
    return
  }
  applyTaskCatalog(catalog)
})
bridge.onStatusUpdated?.((envelope) => {
  if (!initialized) {
    queuedStatus = envelope
    return
  }
  applyStatus(envelope)
})
bridge.onPricesUpdated?.((payload) => {
  if (!initialized) {
    queuedPriceUpdate = payload
    return
  }
  applyPriceUpdate(payload)
})
const [maps, icons, boot] = await Promise.all([
  ...['maps.json', 'icons.json'].map(json),
  bridge.bootstrap(),
])
let initialCatalog = boot?.taskCatalog
if (!initialCatalog?.tasks || !initialCatalog?.items) {
  const [fallbackTasks, fallbackItems] = await Promise.all(['tasks.json', 'items.json'].map(json))
  initialCatalog = { tasks: fallbackTasks, items: fallbackItems, source: 'bundle', updatedAt: null, revision: 0 }
}
let tasks = initialCatalog.tasks
let items = initialCatalog.items
let byId = new Map(tasks.map((t) => [t.id, t]))
let taskCatalogMeta = {
  source: initialCatalog.source === 'cache' ? 'cache' : 'bundle',
  updatedAt: Number.isFinite(initialCatalog.updatedAt) ? initialCatalog.updatedAt : null,
  revision: Number.isFinite(initialCatalog.revision) ? initialCatalog.revision : 0,
}
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  )
const icon = (n, w = 18) =>
  '<svg aria-hidden="true" width="' +
  w +
  '" height="' +
  w +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[n] || '') +
  '</svg>'
const btn = (a, body, c = '', label = '', extraAttrs = '') =>
  '<button data-act="' +
  esc(a) +
  '" class="' +
  c +
  '" ' +
  (label ? 'aria-label="' + esc(label) + '" title="' + esc(label) + '"' : '') +
  extraAttrs +
  '>' +
  body +
  '</button>'
const tool = (a, i, l, c = '', extraAttrs = '') => btn(a, icon(i, 19), 'square ' + c, l, extraAttrs)
const defaultLocate = () => ({ heading: true, trail: true, autoFloor: true })
const defaults = () => ({
  manual: {},
  log: {},
  pins: [],
  custom: [],
  layers: { labels: true, exits: true, danger: true, tasks: true, switches: false },
  locate: defaultLocate(),
  follow: true,
})
const desktopMeta = {
  version: boot?.version || '0.1.0',
  dataDir: boot?.dataDir || '',
  dataDirSource: boot?.dataDirSource || 'portable',
}
let desktopPrefs = Object.assign(
  {
    onlineTaskGuides: false,
    alwaysOnTop: false,
    closeToTray: false,
    hotkeyEnabled: true,
    hotkey: 'Alt+M',
    taskLogAutoRefresh: true,
    taskCatalogAutoUpdate: false,
    priceAutoRefresh: true,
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
const isOnlineGuidesEnabled = () => Boolean(desktopPrefs.onlineTaskGuides)
let overlayVisible = Boolean(boot?.overlayVisible)
let priceStatus = Object.assign(
  {
    enabled: desktopPrefs.priceAutoRefresh !== false,
    updating: false,
    asOf: null,
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastError: '',
    lastTrigger: '',
    nextRefreshAt: null,
  },
  boot?.priceStatus || {},
)
let hotkeyStatus = boot?.hotkeyStatus || {
  enabled: Boolean(desktopPrefs.hotkeyEnabled),
  hotkey: desktopPrefs.hotkey || 'Alt+M',
  registered: false,
  error: '',
}
let updateState = { busy: false, result: null }
let recordingHotkey = ''
let hotkeyCaptureHandler = null
let syncFrozen = false
let saveError = ''
let saveSeq = 0
let lastStatusSeq = 0
let initialTaskLogSynced = Boolean(boot?.initialTaskLogSynced)
let pendingTaskLogCount = 0
let lastTaskLogSyncAt = 0
let taskLogBusy = false
let taskLogNotice = { text: '', cls: 'muted' }
let taskCatalogBusy = false
let taskCatalogResetting = false
let taskCatalogNotice = { text: '', cls: 'muted' }
let lastSyncNoticeSource = ''
let detailNeedsRefresh = false
let state = Object.assign(defaults(), boot?.state && typeof boot.state === 'object' ? boot.state : {})
state.locate = Object.assign(defaultLocate(), state.locate)
delete state.learned
delete state.hideout
function setSaveError(message) {
  if (saveError === message) return
  saveError = message
  topbar()
  if (dlg.open && $('desktopPrefsBox')) settings()
}
function save() {
  if (syncFrozen || boot?.readError) return
  const seq = ++saveSeq
  void bridge
    .saveState(state)
    .then((res) => {
      if (seq !== saveSeq) return
      if (res && res.ok === false) setSaveError(res.error || '本地存档保存失败。')
      else setSaveError('')
    })
    .catch((err) => {
      if (seq !== saveSeq) return
      setSaveError(err?.message || '本地存档保存失败。')
    })
}
async function saveNow(nextState = state) {
  const res = await bridge.saveStateNow(nextState)
  if (!res?.ok) throw new Error(res?.error || '写入本地存档失败。')
  saveSeq++
  setSaveError('')
}
const status = (id) => statusOf(state, id)
const statusNames = { idle: '未接取', active: '进行中', done: '已完成', failed: '失败' }
const manual = (id) => (state.manual[id] ??= { ticks: {} })
const repeatable = {
  '616041eb031af660100c9967': '重复任务 · 探索',
  '61604635c725987e815b1a46': '重复任务 · 寻找并上交',
}
const allTasks = () => [
  ...state.custom,
  ...Object.keys(state.log)
    .filter((id) => !byId.has(id))
    .map((id) => ({
      id,
      name: repeatable[id] || '未收录任务 · ' + id.slice(-7),
      trader: '日志',
      en: repeatable[id] ? '仅保留该模板的最近状态' : id,
      maps: [],
      goals: [],
    })),
  ...tasks,
]
const task = (id) => byId.get(id) || allTasks().find((t) => t.id === id)
const pinned = (t) => state.pins.includes(t.id)
const checked = (t, g) => {
  if (status(t.id) === 'done') return g.n
  const raw = state.manual[t.id]?.ticks?.[g.id]
  return Number.isSafeInteger(raw) && raw >= 0 ? raw : 0
}
const count = (t) => t.goals.filter((g) => checked(t, g) >= g.n).length
const grid = $('map'),
  dlg = $('dialog'),
  promptDlg = $('promptDialog'),
  lightbox = $('lightbox')
let key = Object.hasOwn(locations, state.map) ? state.map : 'ground-zero',
  tab = 'exits',
  side = 'pmc',
  floor = 0
let focusExit = -1,
  position = null,
  trail = [],
  trailCutoff = 0,
  trailMode = '',
  result = null,
  lastShot = 0,
  lastRaid = '',
  syncTimer,
  requestId = 0,
  toastTimer,
  filter = 'active',
  q = '',
  taskMap = '',
  expanded = '',
  returnTo = ''
const current = () => maps[key]
const folders = folderControls({ $, btn, icon, esc, sync, bridge })
const logFoldersUi = logFolderControls({ $, btn, icon, esc, sync, maps, mapKey, bridge })
const reference = referenceView({
  $,
  json,
  esc,
  btn,
  icon,
  modal,
  bridge,
  items: () => items,
  getPriceStatus: () => priceStatus,
})
const onMap = (t) => t.maps.includes(key)
const visibleGoals = () =>
  allTasks()
    .filter((t) => pinned(t) || status(t.id) === 'active')
    .filter((t) => status(t.id) !== 'done')
const floorNames = FLOOR_NAMES
const floors = () => getMapFloors(current())
ensureTerminalStoryExit(maps)
const mapCanvas = createMapCanvas({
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
  matchGuide: (quest) => matchTaskGuide(taskGuides, { ...quest, onlineEnabled: isOnlineGuidesEnabled() }),
  onViewportChange: () => hideBubble(),
})
function toast(t) {
  $('toast').hidden = false
  $('toast').textContent = t
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3600)
}
let promptResolver = null
function closePrompt(answer) {
  if (promptDlg.open) promptDlg.close()
  const resolve = promptResolver
  promptResolver = null
  if (resolve) resolve(answer)
}
function showPrompt({ title, message, confirmText = '确定', cancelText = '取消', alertOnly = false, danger = false }) {
  if (promptResolver) closePrompt(false)
  const previousFocus = document.activeElement
  return new Promise((resolve) => {
    promptResolver = (answer) => {
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus()
      }
      resolve(answer)
    }
    promptDlg.innerHTML =
      '<div class="modalhead"><h2>' +
      esc(title) +
      '</h2><button type="button" class="square" data-prompt="cancel" aria-label="关闭" title="关闭">' +
      icon('x', 19) +
      '</button></div><div class="prompt-body"><p>' +
      esc(message) +
      '</p><div class="formactions">' +
      (alertOnly
        ? ''
        : '<button type="button" class="secondary" data-prompt="cancel">' + esc(cancelText) + '</button>') +
      '<button type="button" class="' +
      (danger ? 'primary danger-btn' : 'primary') +
      '" data-prompt="confirm">' +
      esc(confirmText) +
      '</button></div></div>'
    promptDlg.showModal()
    promptDlg.querySelector('[data-prompt="confirm"]')?.focus()
  })
}
function appConfirm(message, options = {}) {
  return showPrompt({
    title: options.title || '请确认',
    message,
    confirmText: options.confirmText || '确定',
    cancelText: options.cancelText || '取消',
    danger: Boolean(options.danger),
    alertOnly: false,
  })
}
function appAlert(message, options = {}) {
  return showPrompt({
    title: options.title || '提示',
    message,
    confirmText: options.okText || '知道了',
    alertOnly: true,
  })
}
promptDlg.addEventListener('cancel', (e) => {
  e.preventDefault()
  closePrompt(false)
})
promptDlg.addEventListener('click', (e) => {
  const trigger = e.target.closest('[data-prompt]')
  if (trigger) {
    closePrompt(trigger.dataset.prompt === 'confirm')
    return
  }
  if (e.target === promptDlg) {
    const r = promptDlg.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      closePrompt(false)
    }
  }
})
function stopHotkeyCapture() {
  recordingHotkey = ''
  if (hotkeyCaptureHandler) {
    window.removeEventListener('keydown', hotkeyCaptureHandler, true)
    hotkeyCaptureHandler = null
  }
}
dlg.addEventListener('close', () => {
  stopHotkeyCapture()
  detailNeedsRefresh = false
})
function updatePinButton() {
  const pinBtn = $('pinWindow')
  if (!pinBtn) return
  const pinnedNow = Boolean(desktopPrefs?.alwaysOnTop)
  pinBtn.innerHTML = icon('pin', 19)
  pinBtn.classList.toggle('pinned', pinnedNow)
  pinBtn.setAttribute('aria-pressed', String(pinnedNow))
  const label = pinnedNow ? '取消窗口置顶' : '窗口置顶'
  pinBtn.title = label
  pinBtn.setAttribute('aria-label', label)
}
function updateOverlayButton() {
  const ovBtn = $('toggleOverlay')
  if (!ovBtn) return
  const active = Boolean(overlayVisible)
  ovBtn.innerHTML = icon('picture-in-picture-2', 19)
  ovBtn.classList.toggle('pinned', active)
  ovBtn.setAttribute('aria-pressed', String(active))
  const hk = desktopPrefs?.overlayHotkey || 'Alt+N'
  const label = active ? '隐藏悬浮地图小窗 (' + hk + ')' : '打开悬浮地图小窗 (' + hk + ')'
  ovBtn.title = label
  ovBtn.setAttribute('aria-label', label)
}
bridge.onPrefsChanged(({ prefs, hotkeyStatus: nextStatus }) => {
  const prevAuto = desktopPrefs?.taskLogAutoRefresh !== false
  if (prefs) desktopPrefs = Object.assign({}, desktopPrefs, prefs)
  if (nextStatus) hotkeyStatus = nextStatus
  updatePinButton()
  updateOverlayButton()
  updateTaskManualSyncBar()
  if (initialized && prefs && Object.hasOwn(prefs, 'onlineTaskGuides')) refreshTaskGuideViews()
  if (dlg.open && $('desktopPrefsBox') && !recordingHotkey && document.activeElement?.id !== 'settingsOverlayOpacity') {
    settings()
  }
  if (!prevAuto && desktopPrefs.taskLogAutoRefresh !== false && initialized) {
    void sync({ forceTasks: true })
  }
})
bridge.onOverlayStateChanged?.((ov) => {
  if (typeof ov?.visible === 'boolean') overlayVisible = ov.visible
  if (typeof ov?.clickThrough === 'boolean') desktopPrefs.overlayClickThrough = ov.clickThrough
  if (Number.isFinite(ov?.opacity)) desktopPrefs.overlayOpacity = ov.opacity
  updateOverlayButton()
  if (dlg.open && $('desktopPrefsBox') && !recordingHotkey && document.activeElement?.id !== 'settingsOverlayOpacity') {
    settings()
  }
})
function modal(title, html, cls = '', scope = '') {
  stopHotkeyCapture()
  dlg.className = cls
  if (scope) {
    dlg.dataset.scope = scope
    dlg.dataset.map = scope === 'map' ? key : ''
  } else {
    delete dlg.dataset.scope
    delete dlg.dataset.map
  }
  dlg.innerHTML =
    '<div class="modalhead"><h2>' +
    title +
    '</h2>' +
    tool('close', 'x', '关闭') +
    '</div><div id="inside">' +
    html +
    '</div>'
  if (!dlg.open) dlg.showModal()
}
function recentRaid(raid) {
  return raid && Date.now() - Date.parse(raid.stamp.replace(' ', 'T')) < 3600000
}
function topbar() {
  const nav = (action, symbol, name, short, extra = '') =>
    btn(
      action,
      icon(symbol) +
        '<span class="nav-full">' +
        name +
        '</span><span class="nav-short">' +
        short +
        '</span>' +
        extra,
      action === 'home' ? 'active' : '',
    )
  $('navigation').innerHTML =
    nav('home', 'map', '战术地图', '地图') +
    nav(
      'tasks',
      'clipboard-list',
      '任务手册',
      '任务',
      '<span class="badge">' + allTasks().filter((t) => status(t.id) === 'active').length + '</span>',
    ) +
    nav('market', 'coins', '物品价值', '估价') +
    nav('equipment', 'shield', '弹药与护甲', '装备')
  $('settings').innerHTML = icon('settings', 20)
  updateOverlayButton()
  updatePinButton()
  $('status').classList.toggle('unsaved', Boolean(saveError))
  $('status').title = saveError
    ? '本地存档保存失败，点击查看设置并导出备份'
    : result?.count
      ? '本机 PvE 日志已连接，点击管理日志与同步设置'
      : result?.logsFound
        ? '已找到日志目录，等待 PvE 战局记录；点击管理设置'
        : '未找到游戏日志目录，点击前往设置手动选择'
  $('status').innerHTML = saveError
    ? '<i class="led warn"></i>存档未保存'
    : '<i class="led ' +
      (result?.count ? 'ok' : '') +
      '"></i>' +
      (result?.count
        ? recentRaid(result.raid) && result.mode === 'pve'
          ? '日志已连接'
          : '已读取历史日志'
        : result?.logsFound
          ? '等待 PvE 日志'
          : '日志未连接')
}
function left() {
  const m = current()
  $('area').style.setProperty(
    '--photo',
    'url("' +
      (key === 'ground-zero'
        ? 'sky.webp'
        : m.ground
          ? 'maps/' + key + '.svg'
          : 'maps/' + m.layers[0] + '.webp') +
      '")',
  )
  $('area').className = 'hero ' + (key === 'ground-zero' ? 'city' : '')
  $('area').innerHTML =
    '<span><small>' +
    esc(m.en.toUpperCase()) +
    '</small><strong>' +
    esc(m.name) +
    '</strong></span><span class="switcher">切换地图 ' +
    icon('chevron-down', 15) +
    '</span>'
  const local = visibleGoals().filter((t) => onMap(t) || pinned(t))
  const goalBadge = local.length ? '<span class="tab-count">' + local.length + '</span>' : ''
  $('tabs').innerHTML = [
    ['exits', 'log-out', '撤离点', ''],
    ['goals', 'flag', '本局任务', goalBadge],
  ]
    .map(([k, i, s, extra]) => btn('tab:' + k, icon(i, 16) + '<span>' + s + '</span>' + extra, tab === k ? 'active' : ''))
    .join('')
  const panel = $('panel'),
    act = $('action')
  act.innerHTML = ''
  if (tab === 'exits') {
    const exits = m.exits.map((e, i) => ({ ...e, i })).filter((e) => e.side === 'shared' || e.side === side)
    panel.innerHTML =
      '<div class="segment">' +
      ['pmc', 'scav']
        .map((s) => btn('side:' + s, s === 'pmc' ? 'PMC' : 'Scav', s === side ? 'active' : ''))
        .join('') +
      '</div><p class="muted">双击 O，以本局清单为准。选中出口查看条件和位置。</p>' +
      (exits
        .map((e) =>
          btn(
            'exit:' + e.i,
            '<span class="exitico">' +
              icon('log-out', 16) +
              '</span><div><strong>' +
              esc(e.name) +
              '</strong><small>' +
              esc(e.en) +
              '</small>' +
              (focusExit === e.i ? '<p>' + esc(e.note) + '</p>' : '') +
              '</div>' +
              icon('chevron-right', 15),
            'row ' + (focusExit === e.i ? 'chosen' : ''),
          ),
        )
        .join('') || '<p class="empty">这张地图没有单列的 Scav 出口记录。</p>')
    act.innerHTML = btn('landmarks', icon('map-pin') + '选择地标定位', 'secondary')
  } else {
    const pendingBadge = pendingTaskLogCount > 0 ? '<i class="pending-dot" aria-hidden="true"></i>' : ''
    const refreshTip =
      '立即刷新本机任务进度' +
      (pendingTaskLogCount > 0 ? '（发现 ' + pendingTaskLogCount + ' 项待同步）' : '')
    panel.innerHTML =
      '<div class="eyeline"><span>已固定与本图进行中</span><span class="eyeline-tools"><span>' +
      local.length +
      ' 项</span>' +
      btn(
        'refresh-task-logs:sidebar',
        icon('refresh-cw', 14) + pendingBadge,
        'inline-icon' + (taskLogBusy ? ' busy' : '') + (pendingTaskLogCount > 0 ? ' has-pending' : ''),
        refreshTip,
        taskLogBusy ? ' disabled' : '',
      ) +
      '</span></div>' +
      (local
        .map((t) =>
          btn(
            'detail:' + t.id,
            '<div><strong>' +
              esc(t.name) +
              '</strong><small>' +
              esc(t.trader) +
              ' · ' +
              count(t) +
              ' / ' +
              t.goals.length +
              '</small></div>' +
              icon(pinned(t) ? 'pin' : 'chevron-right', 17),
            'row',
          ),
        )
        .join('') ||
        '<div class="empty">' +
          icon('flag', 32) +
          '<h3>暂无本局任务</h3><p>还没有固定任务。在任务手册里选择要做的任务，带坐标的目标会标在地图上。</p></div>') +
      '<div class="eyeline"><span>本图任务</span>' +
      btn('maptasks', '查看全部', 'textlink') +
      '</div>' +
      tasks
        .filter((t) => onMap(t) && !local.includes(t))
        .sort((a, b) => a.level - b.level)
        .slice(0, 6)
        .map((t) =>
          btn(
            'detail:' + t.id,
            '<div>' +
              esc(t.name) +
              '<small>' +
              esc(t.trader) +
              '</small></div><small>' +
              statusNames[status(t.id)] +
              '</small>',
            'row',
          ),
        )
        .join('')
    act.innerHTML = btn('tasks', icon('clipboard-list') + '打开任务手册', 'primary')
  }
}
function mapList() {
  modal(
    '切换地图',
    '<p class="muted">共 13 张地图。夜间工厂、21+ 中心区与特殊实验室共用基础布局，具体条件请看局内提示。</p><div class="maplist">' +
      Object.keys(locations)
        .map((k, i) =>
          btn(
            'map:' + k,
            '<em>' +
              String(i + 1).padStart(2, '0') +
              '</em><div><strong>' +
              maps[k].name +
              '</strong><small>' +
              maps[k].en +
              '</small></div>' +
              icon(k === key ? 'check' : 'chevron-right', 16),
            k === key ? 'chosen' : '',
          ),
        )
        .join('') +
      '</div>',
    'wide',
  )
}
function mapLandmarks(k = key) {
  return getMapLandmarks(locations, k)
}
function activeBearing(pos = position) {
  return pos?.heading && state.locate.heading ? bearingLabel(pos.heading.bearing) : null
}
function collectMapQuests(targetMap = null) {
  const list = []
  for (const t of visibleGoals()) {
    for (const g of t.goals) {
      if (checked(t, g) >= g.n) continue
      for (const [k, a, b, alt] of g.points) {
        if (targetMap && k !== targetMap) continue
        list.push({
          map: k,
          at: [a, b],
          alt,
          taskId: t.id,
          goalId: g.id,
          title: t.name,
          info: goalInfo(g, alt),
        })
      }
    }
  }
  return list
}
function buildOverlaySnapshot({ explicit = false, focusAt = null, focusZoom = null } = {}) {
  return {
    map: key,
    floor,
    side,
    focusExit,
    position,
    trail,
    layers: { ...state.layers },
    locate: { ...state.locate },
    quests: collectMapQuests(),
    explicit,
    focusAt,
    focusZoom,
  }
}
let overlaySyncTimer = null
function scheduleOverlayContextSync() {
  if (!initialized || typeof bridge.syncOverlayContext !== 'function') return
  clearTimeout(overlaySyncTimer)
  overlaySyncTimer = setTimeout(() => {
    void bridge.syncOverlayContext(buildOverlaySnapshot({ explicit: false })).catch(() => {})
  }, 60)
}
function mapTools() {
  const bearing = activeBearing()
  const xyzText = position?.xyz
    ? position.xyz + (bearing ? '  ·  朝向 ' + bearing.text : '')
    : ''
  $('mapTools').innerHTML =
    '<div class="maptop">' +
    btn('layers', icon('layers', 18) + '图层 ' + icon('chevron-down', 14), 'floating') +
    (floors().length > 1
      ? btn(
          'floor',
          icon('building-2', 17) + floorNames[floors()[floor]] + ' ' + icon('chevron-down', 14),
          'floating',
        )
      : '') +
    btn(
      'send-overlay',
      icon('picture-in-picture-2', 16) + '发到小窗',
      'floating send-overlay-btn',
      '将当前地图、楼层与标记发送到置顶悬浮小窗',
    ) +
    '</div>' +
    '<div class="compass" style="--angle:' +
    mapCanvas.getRegion().north +
    'deg"><span>N</span><svg width="24" height="37" viewBox="0 0 24 38"><path fill="#f6c758" d="M12 1 22 22 12 17 2 22Z"/><path fill="#83928d" d="M12 37 22 22 12 26 2 22Z"/></svg></div>' +
    '<div class="mapright">' +
    tool('fit', 'scan', '适应窗口') +
    tool('zoom:1', 'plus', '放大') +
    tool('zoom:-1', 'minus', '缩小') +
    tool('full', 'maximize', '切换全屏') +
    '</div>' +
    btn(
      'position',
      icon('locate-fixed', 19) + (position ? esc(position.name) : '截图定位'),
      'floating loc ' + (position ? 'set' : ''),
    ) +
    (xyzText ? '<output id="xyz" aria-label="截图坐标">' + esc(xyzText) + '</output>' : '')
  $('legend').innerHTML =
    '<span class="blue">' +
    SELF_LEGEND_SVG +
    '我的位置</span><span class="green">' +
    icon('log-out', 16) +
    '撤离点</span><span class="orange">' +
    icon('flag', 15) +
    '任务</span><span class="red">' +
    icon('triangle-alert', 16) +
    '危险区</span>'
}

function drawBase() {
  void mapCanvas.drawBase(state.layers.danger)
}
function contours() {
  mapCanvas.drawContours()
}
function fit() {
  mapCanvas.fit(currentCanvasSnapshot())
}
function screen(p) {
  return mapCanvas.screen(p)
}
function zoom(rate, x = grid.clientWidth / 2, y = grid.clientHeight / 2) {
  mapCanvas.zoom(rate, x, y)
}
function center(p, amount = 1.55) {
  mapCanvas.center(p, amount, currentCanvasSnapshot())
}
function currentCanvasSnapshot() {
  return {
    layers: state.layers,
    locate: state.locate,
    side,
    focusExit,
    position,
    trail,
    quests: collectMapQuests(key),
  }
}
function paint() {
  mapCanvas.paint(currentCanvasSnapshot())
}
function refreshTaskGuideViews() {
  paint()
  if (bubbleQuest) showBubble(bubbleQuest)
  if (dlg.open && $('taskstate')) {
    if (document.activeElement === $('note')) detailNeedsRefresh = true
    else detail(expanded, true)
  } else if (dlg.open && $('desktopPrefsBox')) settings()
}
let bubbleQuest = null
function hideBubble() {
  bubbleQuest = null
  $('bubble').hidden = true
}
function showBubble(o) {
  const box = $('bubble')
  bubbleQuest = o.quest ? o : null
  const entry = o.quest && matchTaskGuide(taskGuides, { ...o.quest, onlineEnabled: isOnlineGuidesEnabled() })?.entry
  const subtitle = (entry && [entry.title, entry.floorHint].filter(Boolean).join(' · ')) || o.sub
  box.classList.toggle('has-guide', Boolean(entry))
  box.hidden = false
  box.scrollTop = 0
  const act = o.action.split(':')[0]
  const call = { detail: '查看任务', exit: '查看撤离点', land: '标记我在这里', position: '重新定位' }[act]
  box.innerHTML =
    '<strong>' +
    esc(o.title) +
    '</strong>' +
    (subtitle ? '<small class="bubble-sub">' + esc(subtitle) + '</small>' : '') +
    tool('hide', 'x', '关闭') +
    '<p>' +
    esc(o.info) +
    '</p>' +
    (entry ? bubblePreview(entry) + '<div class="bubble-actions">' : '') +
    (call ? btn(o.action, call + ' ' + icon('arrow-right', 14), 'textlink') : '') +
    (entry ? btn('open-guide', icon('expand', 14) + '全屏实景图', 'textlink') + '</div>' : '')
  positionBubble(o.at)
}
function positionBubble(at) {
  const box = $('bubble')
  const [x, y] = screen(at)
  const { width, height } = box.getBoundingClientRect()
  const maxLeft = grid.clientWidth - width - 8
  const maxTop = grid.clientHeight - height - 8
  let left = x - width / 2
  let top = y - height - 26
  if (top < 8) {
    top = y + 28
    // Keep the flag visible beside tall previews when neither vertical direction fits.
    if (top > maxTop && (x + 26 <= maxLeft || x - 26 - width >= 8)) {
      left = x + 26 <= maxLeft ? x + 26 : x - 26 - width
      top = y - height / 2
    }
  }
  box.style.left = Math.max(8, Math.min(maxLeft, left)) + 'px'
  box.style.top = Math.max(8, Math.min(maxTop, top)) + 'px'
}
function wikiButton(t, label) {
  const url = t?.wikiLink
  if (typeof url !== 'string' || !/^https:\/\/[^/?#\\\s]+/i.test(url) || /[\\\s]/.test(url) || !URL.canParse(url)) return ''
  const parsed = new URL(url)
  if (parsed.username || parsed.password) return ''
  return btn('ext', icon('external-link', 14) + label, 'textlink', '', ' data-url="' + esc(url) + '"')
}
function guideImageMarkup(image, alt, { variant = 'thumb', lazy = true, wikiUrl = '', actions = true } = {}) {
  const primaryUrl = deriveGuideImageUrl(image, { variant, onlineEnabled: isOnlineGuidesEnabled() })
  const fallbackUrl = guideImageFallbackUrl(image, { onlineEnabled: isOnlineGuidesEnabled() })
  return `<div class="guide-media is-loading"><span class="guide-skeleton" aria-hidden="true">加载中…</span><img class="guide-image" src="${esc(primaryUrl)}" data-primary-url="${esc(primaryUrl)}" data-fallback-url="${esc(fallbackUrl)}" alt="${esc(image.caption || alt)}" decoding="async" referrerpolicy="no-referrer" ${lazy ? 'loading="lazy"' : ''}><div class="guide-error-box" hidden><span class="guide-unavailable">图片加载失败</span>${actions ? '<div class="guide-error-actions"><button type="button" class="guide-retry-btn" data-act="retry-guide-img">重试</button>' + (wikiUrl ? '<button type="button" class="guide-wiki-btn" data-act="ext" data-url="' + esc(wikiUrl) + '">查看 Wiki</button>' : '') + '</div>' : ''}</div></div>`
}
document.addEventListener('load', (e) => {
  const img = e.target
  if (!img.matches?.('img.guide-image')) return
  const media = img.closest('.guide-media')
  media?.classList.remove('is-loading')
  media?.classList.add('is-loaded')
  const errorBox = media?.querySelector('.guide-error-box')
  if (errorBox) errorBox.hidden = true
}, true)
document.addEventListener('error', (e) => {
  const img = e.target
  if (!img.matches?.('img.guide-image')) return
  if (img.dataset.fallbackUrl && !img.dataset.triedFallback) {
    img.dataset.triedFallback = '1'
    img.src = img.dataset.fallbackUrl
    return
  }
  img.hidden = true
  const media = img.closest('.guide-media')
  media?.classList.remove('is-loading')
  media?.classList.add('is-failed')
  const errorBox = media?.querySelector('.guide-error-box')
  if (errorBox) errorBox.hidden = false
}, true)

function bubblePreview(entry) {
  const count = entry.images.length
  return `<div class="bubble-guide-box"><div class="guide-card-media">${guideImageMarkup(entry.images[0], entry.title || '点位实景图', { wikiUrl: task(bubbleQuest?.quest?.taskId)?.wikiLink || '' })}<button type="button" class="guide-open-btn" data-act="open-guide" aria-label="放大查看实景图"><span class="guide-badge">${count > 1 ? '1 / ' + count : '实景图'} ${icon('expand', 14)}</span></button></div></div>` +
    (entry.summary ? '<p>' + esc(entry.summary) + '</p>' : '') +
    (entry.tips ? '<p class="guide-tips">' + icon('lightbulb', 14) + ' ' + esc(entry.tips) + '</p>' : '')
}

function renderGuideCards(slides, scope, goalId = '', wikiUrl = '') {
  const layout = slides.length === 1 ? 'single' : 'multi'
  return `<div class="goal-guides ${layout}">${slides.map(({ entry, image }, i) => `<figure class="guide-card"><div class="guide-card-media">${guideImageMarkup(image, entry.title || '任务实景图', { wikiUrl })}<button type="button" class="guide-open-btn" data-act="open-guide" data-guide-scope="${scope}" ${goalId ? 'data-goal-id="' + esc(goalId) + '"' : ''} data-slide-index="${i}" aria-label="打开第 ${i + 1} 张实景图"><span class="guide-badge">${i + 1} ${icon('expand', 14)}</span></button></div><figcaption class="guide-card-caption">${esc(image.caption || entry.title || '任务实景图')}</figcaption></figure>`).join('')}</div>`
}
let slides = []
let slideIndex = 0
let lightboxReturnFocus = null
let lightboxTask = null
const expandedDoneGoals = new Set()
function openGuide(trigger) {
  let t, entries, startIndex = Number(trigger.dataset.slideIndex) || 0
  if (trigger.closest('#bubble')) {
    const quest = bubbleQuest?.quest
    const match = quest && matchTaskGuide(taskGuides, { ...quest, onlineEnabled: isOnlineGuidesEnabled() })
    if (!match) return
    t = task(quest.taskId)
    entries = [match.entry]
    startIndex = 0
  } else {
    t = task(expanded)
    const detailGuides = collectTaskDetailGuides(taskGuides, t, { onlineEnabled: isOnlineGuidesEnabled() })
    if (trigger.dataset.guideScope === 'task') entries = detailGuides.taskLevel
    else entries = detailGuides.byGoalId.get(trigger.dataset.goalId) || []
  }
  lightboxReturnFocus = trigger
  lightboxTask = t
  slides = entries.flatMap((entry) => entry.images.map((image) => ({ entry, image })))
  if (!slides.length) return
  const multiple = slides.length > 1
  lightbox.innerHTML = `
    <div class="lb-head">
      <div class="lb-heading">
        <small>${esc(t?.name || bubbleQuest?.title)}</small>
        <strong id="lbTitle"></strong> <span id="lbFloor"></span>
      </div>
      <span id="lbPage" aria-live="polite"></span>
      <button class="square" data-lb="close" aria-label="关闭实景图" autofocus>${icon('x', 22)}</button>
    </div>
    <div class="lb-stage">
      <div id="lbImage"></div>
      ${multiple ? `<button data-lb="prev" aria-label="上一张">${icon('chevron-left', 24)}</button>
        <button data-lb="next" aria-label="下一张">${icon('chevron-right', 24)}</button>` : ''}
    </div>
    <div class="lb-info">
      <div id="lbDetails" aria-live="polite"></div>
      ${wikiButton(t, '查看 Wiki')}
    </div>
      ${multiple ? `<div class="lb-thumbs">${slides.map(({ image, entry }, i) =>
      `<button data-lb-idx="${i}" aria-label="第 ${i + 1} 张 · ${esc(image.caption || entry.title)}">
        ${guideImageMarkup(image, entry.title, { actions: false })}
      </button>`).join('')}</div>` : ''}`
  showSlide(startIndex)
  lightbox.showModal()
}
function showSlide(index) {
  slideIndex = (index + slides.length) % slides.length
  const { entry, image } = slides[slideIndex]
  $('lbTitle').textContent = entry.title || '点位实景图'
  $('lbFloor').textContent = entry.floorHint
  $('lbPage').textContent = slideIndex + 1 + ' / ' + slides.length
  $('lbImage').innerHTML = guideImageMarkup(image, entry.title || '点位实景图', { variant: 'full', lazy: false, wikiUrl: lightboxTask?.wikiLink || '' })
  $('lbDetails').innerHTML =
    (image.caption ? '<strong>' + esc(image.caption) + '</strong>' : '') +
    (entry.summary ? '<p>' + esc(entry.summary) + '</p>' : '') +
    (entry.tips ? '<p class="guide-tips">' + icon('lightbulb', 15) + ' ' + esc(entry.tips) + '</p>' : '')
  $('lbDetails').parentElement.scrollTop = 0
  lightbox.querySelector('[aria-current]')?.removeAttribute('aria-current')
  const thumb = lightbox.querySelector('[data-lb-idx="' + slideIndex + '"]')
  thumb?.setAttribute('aria-current', 'true')
  thumb?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
lightbox.addEventListener('click', (e) => {
  const button = e.target.closest('button')
  if (e.target === lightbox) {
    const r = lightbox.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lightbox.close()
  } else if (button?.dataset.lb === 'close') lightbox.close()
  else if (button?.dataset.lb === 'prev') showSlide(slideIndex - 1)
  else if (button?.dataset.lb === 'next') showSlide(slideIndex + 1)
  else if (button?.dataset.lbIdx !== undefined) showSlide(+button.dataset.lbIdx)
})
lightbox.addEventListener('cancel', (e) => {
  e.preventDefault()
  lightbox.close()
})
lightbox.addEventListener('close', () => {
  if (lightbox.open) return
  slides = []
  lightboxTask = null
  lightbox.replaceChildren()
  lightboxReturnFocus?.focus?.()
  lightboxReturnFocus = null
})
function inMap(at) {
  return mapCanvas.inMap(at)
}
function setMap(k, persist = true) {
  key = k
  state.map = k
  if (persist) save()
  floor = 0
  position = null
  trail = []
  trailCutoff = 0
  trailMode = ''
  focusExit = -1
  side = 'pmc'
  if (dlg.open && dlg.dataset.scope === 'map') dlg.close()
  hideBubble()
  mapCanvas.setMap(k, { floorIndex: 0, fitView: true, snapshot: currentCanvasSnapshot() })
  mapTools()
  left()
  scheduleOverlayContextSync()
}
function pushTrail(at, time = Date.now()) {
  const prev = trail.at(-1)
  if (prev && Math.hypot(prev.at[0] - at[0], prev.at[1] - at[1]) < 0.5) return
  trail.push({ at, time })
  if (trail.length > 10) trail = trail.slice(-10)
}
function syncTrail(shots) {
  const next = []
  for (const s of shots) {
    const at = [s.x, s.z]
    if (!inMap(at)) continue
    const prev = next.at(-1)
    if (prev && Math.hypot(prev.at[0] - at[0], prev.at[1] - at[1]) < 0.5) continue
    next.push({ at, time: s.time })
  }
  trail = next.slice(-10)
}
function nearestLandmark(at) {
  const curFloor = floors()[floor]
  const pool = mapLandmarks(key).filter((l) => l.tier <= 2 && (!l.floors || l.floors.includes(curFloor)))
  if (!pool.length) return null
  return [...pool].sort(
    (a, b) => Math.hypot(a.at[0] - at[0], a.at[1] - at[1]) - Math.hypot(b.at[0] - at[0], b.at[1] - at[1]),
  )[0]
}
function setPosition(at, name, desc, xyz = '', automatic = false, heading = null, zoomAmount = 1.35, extraToast = '') {
  if (!inMap(at)) {
    toast('坐标超出当前地图，请先核对地图名称。')
    return false
  }
  position = { at, name, desc, xyz, automatic, heading }
  hideBubble()
  mapTools()
  center(at, zoomAmount)
  const near = nearestLandmark(at)
  const bearing = activeBearing()
  const parts = [name]
  if (extraToast) parts.push(extraToast)
  if (bearing) parts.push('朝向 ' + bearing.text)
  if (near) parts.push('附近参考点为「' + near.name + '」')
  toast(parts.join(' · '))
  return true
}
function setShotPosition([x, y, z], source, automatic = false, q = null, fromBatch = false) {
  const at = [x, z]
  if (!inMap(at)) {
    toast('坐标超出当前地图，请先核对地图名称。')
    return false
  }
  let switchedFloor = ''
  if (state.locate.autoFloor && floors().length > 1) {
    const targetFloor = matchFloor(current(), floors(), x, y, z)
    if (targetFloor >= 0 && targetFloor !== floor) {
      floor = targetFloor
      mapCanvas.setFloor(targetFloor)
      switchedFloor = '已切至「' + (floorNames[floors()[floor]] || floors()[floor]) + '」'
    }
  }
  if (!fromBatch) pushTrail(at)
  const heading = q ? headingFromQuaternion(mapCanvas.getRegion(), q) : null
  const xyz = 'X ' + x + '   Y ' + y + '   Z ' + z
  const ok = setPosition(at, '截图位置', source + ' · ' + xyz, xyz, automatic, heading, 1.35, switchedFloor)
  if (ok) scheduleOverlayContextSync()
  return ok
}
function renderLandmarkResults(term = '') {
  const box = $('landResults')
  if (!box) return
  const all = mapLandmarks(key)
  const tokens = term.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) {
    const core = all.filter((l) => l.tier === 1)
    const list = core.length ? core : all
    box.innerHTML =
      '<div class="eyeline"><span>常用核心地标</span><span>共 ' +
      all.length +
      ' 处建筑/区域</span></div><div class="taglist">' +
      list
        .map((l) =>
          btn(
            'land:' + l.index,
            esc(l.name) +
              (l.floors && !l.floors.includes(floors()[floor])
                ? ' <em class="floor-chip">' + esc(floorLabelList(l.floors)) + '</em>'
                : ''),
          ),
        )
        .join('') +
      '</div>'
    return
  }
  const matches = all.filter((l) => {
    const hay = [l.name, l.en, ...l.alias, l.note, floorLabelList(l.floors)].join(' ').toLowerCase()
    return tokens.every((t) => hay.includes(t))
  })
  box.innerHTML =
    '<div class="eyeline"><span>搜索结果</span><span>' +
    matches.length +
    ' 处</span></div>' +
    (matches
      .slice(0, 80)
      .map((l) => {
        const sub = [l.en, l.floors ? floorLabelList(l.floors) : '', l.note].filter(Boolean).join(' · ')
        return btn(
          'land:' + l.index,
          '<div><strong>' +
            esc(l.name) +
            '</strong>' +
            (sub ? '<small>' + esc(sub) + '</small>' : '') +
            '</div>' +
            icon('chevron-right', 15),
          'row',
        )
      })
      .join('') || '<p class="empty">没有找到匹配的建筑、商铺或街道。</p>')
}
function landmarks() {
  modal(
    current().name + ' · 地标定位',
    '<div class="bar"><input id="landSearch" placeholder="搜索中文/英文建筑、商铺或街道名…" aria-label="搜索建筑或地标">' +
      btn('position', icon('locate-fixed') + '截图定位', 'secondary') +
      '</div><div id="landResults"></div>',
    '',
    'map',
  )
  renderLandmarkResults('')
  $('landSearch').oninput = (e) => renderLandmarkResults(e.target.value)
}
function shotStatus() {
  if (position) {
    const bearing = activeBearing()
    return position.name + ' · ' + position.desc + (bearing ? ' · 朝向 ' + bearing.text : '')
  }
  if (!result) return '正在读取本机战局状态'
  if (!result.logsFound) return '未找到游戏日志，请手动选择地图并粘贴文件名'
  if (result.mode !== 'pve' || !recentRaid(result.raid)) return '等待新的 PvE 战局'
  const raidMap = mapKey(result.raid.key)
  if (!raidMap) return '未识别本局地图，请手动选择地图并粘贴文件名'
  if (raidMap !== key) return '本局在' + maps[raidMap].name + '，请切换地图'
  return '等待本局带坐标的游戏截图'
}
function renderLocateToggles() {
  const el = $('locateOpts')
  if (!el) return
  const items = [
    ['heading', '显示截图朝向与方位', '解析截图视角四元数并显示方向尖角与方位角'],
    ['trail', '显示连续截图移动轨迹', '保留本局最近 10 个拍照点与淡化虚线轨迹'],
    ['autoFloor', '按截图高度自动切换楼层', '多层地图根据 Y 高度自动切层，可随时手动切回'],
  ]
  el.innerHTML = items
    .map(([k, title, desc]) =>
      btn(
        'locopt:' + k,
        '<div><strong>' +
          title +
          '</strong><small>' +
          desc +
          '</small></div>' +
          icon(state.locate[k] ? 'square-check' : 'square', 19),
        'row locate-opt ' + (state.locate[k] ? 'on' : ''),
      ),
    )
    .join('')
}
function updateShotDialog() {
  if (!dlg.open || !$('shotStatus')) return
  const status = current().name + ' · ' + shotStatus()
  if ($('shotStatus').textContent !== status) $('shotStatus').textContent = status
  folders.update(result)
  renderLocateToggles()
  $('shotClear').hidden = !position
}
function locateDialog() {
  modal(
    '截图定位',
    '<p>进战局后按塔科夫的截图键，截图生成后位置会立刻更新，每 5 秒兜底检查一次。蓝点标出拍照点，带视角数据时尖角指向朝向，移动后再截一张就能接上轨迹。</p>' +
      '<div class="shot-info"><div class="shot-title">' +
      icon('locate-fixed') +
      '<strong id="shotStatus" role="status"></strong></div><div id="shotFolders"></div></div>' +
      folders.html +
      '<p class="muted">选择游戏原图所在的文件夹。第三方工具或系统自带截图通常没有坐标，向导也会检查游戏默认目录。</p>' +
      '<p class="muted">此处仅用于配置截图定位目录；如需设置游戏任务/战局日志目录，请前往 ' +
      btn('settings', '同步与设置 ' + icon('arrow-right', 14), 'textlink') +
      '</p>' +
      '<h3>定位显示与联动</h3><div id="locateOpts"></div>' +
      '<label for="shot">手动定位</label><input id="shot" placeholder="粘贴游戏截图原文件名或 X, Y, Z" aria-label="截图文件名或坐标"><div class="formactions">' +
      btn('landmarks', '选择地标', 'secondary') +
      btn('paste', '在图上定位', 'primary') +
      '</div><p id="shotHint" role="alert" class="red"></p><div id="shotClear">' +
      btn('clearpos', '清除位置', 'textlink') +
      '</div>',
  )
  updateShotDialog()
  $('shot').oninput = () => ($('shotHint').textContent = '')
  $('shot').onkeydown = (e) => {
    if (!e.isComposing && e.key === 'Enter') dispatch('paste')
  }
}

function formatDateTime(ts) {
  if (!Number.isFinite(ts)) return ''
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
function formatClock(ts) {
  if (!Number.isFinite(ts)) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
function taskCatalogSummaryText() {
  if (taskCatalogMeta.source === 'cache' && taskCatalogMeta.updatedAt) {
    return '在线缓存（' + tasks.length + ' 项）· 更新于 ' + formatDateTime(taskCatalogMeta.updatedAt)
  }
  return '内置任务资料（' + tasks.length + ' 项）'
}
function renderTaskManualStatusText() {
  if (taskCatalogBusy) return { cls: 'muted', text: '正在从 Tarkov.dev 更新任务资料…' }
  if (taskLogBusy) return { cls: 'muted', text: '正在同步本机任务进度…' }
  if (taskCatalogNotice.cls === 'red' && taskLogNotice.cls !== 'red') return taskCatalogNotice
  if (taskLogNotice.cls === 'red' && taskCatalogNotice.cls !== 'red') return taskLogNotice
  if (lastSyncNoticeSource === 'catalog' && taskCatalogNotice.text) return taskCatalogNotice
  if (lastSyncNoticeSource === 'log' && taskLogNotice.text) return taskLogNotice
  if (taskCatalogNotice.text) return taskCatalogNotice
  if (taskLogNotice.text) return taskLogNotice
  const modeText = desktopPrefs.taskLogAutoRefresh !== false ? '日志自动同步' : '日志手动同步'
  const pendingText = pendingTaskLogCount > 0 ? ' · 有 ' + pendingTaskLogCount + ' 项待同步' : ''
  return { cls: pendingTaskLogCount > 0 ? 'gold' : 'muted', text: modeText + pendingText + ' · ' + taskCatalogSummaryText() }
}
function ensureTaskManualSyncBarDom() {
  const bar = $('taskSyncBar')
  if (!bar || $('taskSyncAutoBtn')) return bar
  bar.innerHTML =
    '<div class="task-sync-actions">' +
    btn(
      'pref:taskLogAutoRefresh',
      '<span class="sync-ico"></span><span class="btn-label"></span>',
      'sync-chip',
      '切换本机任务日志自动或手动刷新',
      ' id="taskSyncAutoBtn"',
    ) +
    btn(
      'refresh-task-logs:modal',
      icon('refresh-cw', 14) + '<span class="btn-label">刷新进度</span><i class="pending-dot" aria-hidden="true" hidden></i>',
      'sync-chip',
      '立即读取本机游戏日志并同步任务进度',
      ' id="taskSyncLogBtn"',
    ) +
    btn(
      'update-task-catalog',
      icon('download', 14) + '<span class="btn-label">更新资料</span>',
      'sync-chip',
      '从 Tarkov.dev 联网更新 PvE 任务资料库',
      ' id="taskSyncCatalogBtn"',
    ) +
    '</div><p id="taskSyncStatus" class="task-sync-status muted" role="status"></p>'
  return bar
}
function updateTaskManualSyncBar() {
  const bar = ensureTaskManualSyncBarDom()
  if (!bar) return
  const autoOn = desktopPrefs.taskLogAutoRefresh !== false
  const autoBtn = $('taskSyncAutoBtn')
  if (autoBtn) {
    autoBtn.className = 'sync-chip' + (autoOn ? ' on' : '')
    autoBtn.setAttribute('aria-pressed', String(autoOn))
    const ico = autoBtn.querySelector('.sync-ico')
    const wantIcon = autoOn ? 'square-check' : 'square'
    if (ico && ico.dataset.ico !== wantIcon) {
      ico.dataset.ico = wantIcon
      ico.innerHTML = icon(wantIcon, 15)
    }
    const lbl = autoBtn.querySelector('.btn-label')
    if (lbl) lbl.textContent = autoOn ? '日志自动刷新' : '日志手动刷新'
  }
  const logBtn = $('taskSyncLogBtn')
  if (logBtn) {
    logBtn.disabled = taskLogBusy
    logBtn.className = 'sync-chip' + (pendingTaskLogCount > 0 ? ' has-pending' : '')
    const lbl = logBtn.querySelector('.btn-label')
    if (lbl) {
      lbl.textContent = taskLogBusy
        ? '同步中…'
        : '刷新进度' + (pendingTaskLogCount > 0 ? ' (' + pendingTaskLogCount + ')' : '')
    }
    const dot = logBtn.querySelector('.pending-dot')
    if (dot) dot.hidden = pendingTaskLogCount <= 0
  }
  const catBtn = $('taskSyncCatalogBtn')
  if (catBtn) {
    catBtn.disabled = taskCatalogBusy
    const lbl = catBtn.querySelector('.btn-label')
    if (lbl) lbl.textContent = taskCatalogBusy ? '更新中…' : '更新资料'
  }
  const statusEl = $('taskSyncStatus')
  if (statusEl) {
    const statusInfo = renderTaskManualStatusText()
    statusEl.className = 'task-sync-status ' + statusInfo.cls
    statusEl.textContent = statusInfo.text
  }
}
function updateSettingsSyncSection() {
  logFoldersUi.update(result)
  const logStatusEl = $('settingsTaskLogStatus')
  if (logStatusEl) {
    const info = taskLogBusy
      ? { cls: 'muted', text: '正在读取本机游戏日志…' }
      : taskLogNotice.text
        ? taskLogNotice
        : {
            cls: pendingTaskLogCount > 0 ? 'gold' : 'muted',
            text:
              pendingTaskLogCount > 0
                ? '检测到 ' + pendingTaskLogCount + ' 项任务进度待同步，可点击右侧按钮立即刷新。'
                : lastTaskLogSyncAt
                  ? '最近同步 · ' + formatClock(lastTaskLogSyncAt)
                  : '等待读取本机 PvE 任务日志。',
          }
    logStatusEl.className = 'sync-inline-status ' + info.cls
    logStatusEl.textContent = info.text
  }
  const logBtn = $('settingsTaskLogBtn')
  if (logBtn) {
    logBtn.disabled = taskLogBusy
    const lbl = logBtn.querySelector('.btn-label')
    if (lbl) lbl.textContent = taskLogBusy ? '同步中…' : '刷新任务进度'
    const dot = logBtn.querySelector('.pending-dot')
    if (dot) dot.hidden = pendingTaskLogCount <= 0
  }
  const catalogMetaEl = $('taskCatalogSummary')
  if (catalogMetaEl) catalogMetaEl.textContent = taskCatalogSummaryText()
  const catalogStatusEl = $('settingsTaskCatalogStatus')
  if (catalogStatusEl) {
    const info = taskCatalogBusy
      ? { cls: 'muted', text: '正在从 Tarkov.dev 获取最新 PvE 任务资料…' }
      : taskCatalogNotice.text
        ? taskCatalogNotice
        : {
            cls: 'muted',
            text: desktopPrefs.taskCatalogAutoUpdate
              ? '已开启启动自动检查（每 24 小时最多联网一次），也可随时手动更新。'
              : '默认不静默联网，仅点击「更新资料」或开启自动检查时访问 Tarkov.dev。',
          }
    catalogStatusEl.className = 'sync-inline-status ' + info.cls
    catalogStatusEl.textContent = info.text
  }
  const updateBtn = $('settingsTaskCatalogUpdate')
  if (updateBtn) {
    updateBtn.disabled = taskCatalogBusy
    const lbl = updateBtn.querySelector('.btn-label')
    if (lbl) lbl.textContent = taskCatalogBusy ? '更新中…' : '更新资料'
  }
  const resetBtn = $('settingsTaskCatalogReset')
  if (resetBtn) {
    resetBtn.hidden = taskCatalogMeta.source !== 'cache'
    resetBtn.disabled = taskCatalogResetting
  }
  updateSettingsPriceSection()
}
function priceSummaryText() {
  if (Number.isFinite(priceStatus?.asOf)) {
    return '本地报价 · 最新扫描 ' + formatDateTime(priceStatus.asOf)
  }
  return '本地 PvE 报价缓存'
}
function updateSettingsPriceSection() {
  const summaryEl = $('priceCatalogSummary')
  if (summaryEl) summaryEl.textContent = priceSummaryText()
  const btnEl = $('settingsPriceUpdate')
  if (btnEl) {
    btnEl.disabled = Boolean(priceStatus?.updating)
    const lbl = btnEl.querySelector('.btn-label')
    if (lbl) lbl.textContent = priceStatus?.updating ? '更新中…' : '立即更新报价'
  }
  const statusEl = $('settingsPriceStatus')
  if (!statusEl) return
  let info
  if (priceStatus?.updating) {
    info = { cls: 'muted', text: '正在从 Tarkov.dev 获取最新 PvE 报价…' }
  } else if (priceStatus?.lastError) {
    const cachedText = Number.isFinite(priceStatus?.asOf)
      ? ' · 已保留本地缓存（' + formatDateTime(priceStatus.asOf) + '）'
      : ' · 已保留本地缓存'
    const attemptText = Number.isFinite(priceStatus?.lastAttemptAt)
      ? ' · 尝试于 ' + formatClock(priceStatus.lastAttemptAt)
      : ''
    info = {
      cls: 'red',
      text: '自动/手动更新失败：' + priceStatus.lastError + cachedText + attemptText,
    }
  } else if (Number.isFinite(priceStatus?.lastSuccessAt)) {
    const nextText =
      desktopPrefs.priceAutoRefresh !== false && Number.isFinite(priceStatus?.nextRefreshAt)
        ? ' · 下次自动刷新 ' + formatClock(priceStatus.nextRefreshAt)
        : ''
    info = {
      cls: 'green',
      text: '已更新（' + formatClock(priceStatus.lastSuccessAt) + '）' + nextText,
    }
  } else if (desktopPrefs.priceAutoRefresh !== false) {
    const nextText = Number.isFinite(priceStatus?.nextRefreshAt)
      ? '，下次自动刷新 ' + formatClock(priceStatus.nextRefreshAt)
      : ''
    info = {
      cls: 'muted',
      text: '已开启自动更新（启动异步刷新一次，之后每 2 小时及休眠唤醒到期后刷新' + nextText + '）。',
    }
  } else {
    info = {
      cls: 'muted',
      text: '自动更新已关闭，仅在手动点击「更新报价」时联网。',
    }
  }
  statusEl.className = 'sync-inline-status ' + info.cls
  statusEl.textContent = info.text
}
function applyPriceUpdate(payload) {
  if (payload?.status) {
    priceStatus = Object.assign({}, priceStatus, payload.status)
  }
  reference.applyPriceUpdate(payload)
  if (dlg.open && $('desktopPrefsBox')) {
    updateSettingsPriceSection()
  }
}
function applyTaskCatalog(catalog) {
  if (!catalog || !Array.isArray(catalog.tasks) || !catalog.items || typeof catalog.items !== 'object') return false
  const nextRev = Number.isFinite(catalog.revision) ? catalog.revision : 0
  if (nextRev > 0 && nextRev <= taskCatalogMeta.revision) return false
  tasks = catalog.tasks
  items = catalog.items
  byId = new Map(tasks.map((t) => [t.id, t]))
  taskCatalogMeta = {
    source: catalog.source === 'cache' ? 'cache' : 'bundle',
    updatedAt: Number.isFinite(catalog.updatedAt) ? catalog.updatedAt : null,
    revision: nextRev || taskCatalogMeta.revision + 1,
  }
  reference.updateCatalog()
  renderApp()
  if (dlg.open) {
    if ($('taskrows')) {
      renderRows()
      updateTaskManualSyncBar()
    } else if ($('taskstate') && expanded) {
      if (document.activeElement === $('note')) {
        detailNeedsRefresh = true
      } else if (task(expanded)) {
        detail(expanded, true)
      } else {
        taskList()
      }
    } else if ($('desktopPrefsBox') && !recordingHotkey) {
      updateSettingsSyncSection()
    }
  }
  return true
}
function taskList() {
  expanded = ''
  modal(
    '任务手册',
    '<div class="bar"><input id="query" placeholder="搜索任务、商人或目标…" aria-label="搜索任务" value="' +
      esc(q) +
      '"><select id="taskmap" aria-label="按地图筛选"><option value="">全部地图</option>' +
      Object.keys(locations)
        .map(
          (k) =>
            '<option value="' +
            k +
            '" ' +
            (k === taskMap ? 'selected' : '') +
            '>' +
            maps[k].name +
            '</option>',
        )
        .join('') +
      '</select>' +
      btn('newtask', icon('plus', 16) + '自建任务', 'primary') +
      '</div><div id="taskSyncBar" class="task-sync-bar"></div><div class="filters" id="filters"></div><div id="taskrows"></div>',
    'wide tasks',
  )
  $('query').oninput = (e) => {
    q = e.target.value
    renderRows()
  }
  $('taskmap').onchange = (e) => {
    taskMap = e.target.value
    renderRows()
  }
  updateTaskManualSyncBar()
  renderRows()
}
function renderRows() {
  const any = allTasks()
  const matches = any.filter(
    (t) =>
      (!taskMap || t.maps.includes(taskMap)) &&
      (!q.trim() ||
        [t.name, t.en, t.trader, ...t.goals.map((g) => g.name)]
          .join(' ')
          .toLowerCase()
          .includes(q.toLowerCase().trim())),
  )
  const test = (t, k) => k === 'all' || (k === 'pins' ? pinned(t) : status(t.id) === k)
  $('filters').innerHTML = Object.entries({
    active: '进行中',
    pins: '已固定',
    done: '已完成',
    failed: '失败',
    all: '全部',
  })
    .map(([k, v]) =>
      btn('filter:' + k, v + ' ' + matches.filter((t) => test(t, k)).length, k === filter ? 'active' : ''),
    )
    .join('')
  const list = matches
    .filter((t) => test(t, filter))
    .sort((a, b) => Number(pinned(b)) - Number(pinned(a)) || a.level - b.level)
  $('taskrows').innerHTML =
    list
      .map((t) => {
        const st = status(t.id)
        const line = t.goals.length ? count(t) + ' / ' + t.goals.length : ''
        return btn(
          'open:' + t.id,
          '<div><strong>' +
            (pinned(t) ? icon('pin', 14) + ' ' : '') +
            esc(t.name) +
            '</strong><small>' +
            esc(t.trader) +
            ' · ' +
            (t.maps.map((m) => maps[m].name).join(' / ') || '不限地图') +
            '</small></div><span class="muted">' +
            line +
            '</span><span class="state ' +
            st +
            '">' +
            statusNames[st] +
            '</span>' +
            icon('chevron-right', 16),
          'row',
        )
      })
      .join('') ||
    '<div class="empty"><p>当前筛选下没有任务。</p>' +
      btn('filter:all', '查找全部任务', 'textlink') +
      '</div>'
}
function neededKeys(t) {
  if (!Array.isArray(t.neededKeys)) return ''
  const rows = t.neededKeys.map((group) => {
    if (!Array.isArray(group?.keys) || !group.keys.length) return ''
    const label = group.map ? '<small>' + esc(maps[group.map]?.name || group.map) + '</small>' : ''
    const keys = group.keys.map((id) =>
      '<span>' + icon('key-round', 15) + esc(items[id]?.name || id) + '</span>').join('')
    return '<div class="needed-keys">' + label + keys + '</div>'
  }).join('')
  return rows ? '<h3>所需钥匙</h3>' + rows : ''
}
function detail(id, keep = false) {
  const t = task(id)
  if (!t) return
  const detailGuides = collectTaskDetailGuides(taskGuides, t, { onlineEnabled: isOnlineGuidesEnabled() })
  expanded = id
  detailNeedsRefresh = false
  const old = keep ? $('inside')?.scrollTop : 0,
    st = status(id)
  const stamp = state.log[id]?.stamp
  modal(
    esc(t.name),
    '<p class="muted">' +
      [t.trader, t.en].filter(Boolean).map(esc).join(' · ') +
      '</p><div class="bar">' +
      btn(
        'pin:' + id,
        icon(pinned(t) ? 'pin-off' : 'pin', 16) + (pinned(t) ? '取消固定' : '固定到本局'),
        'secondary',
      ) +
      '<select id="taskstate" aria-label="任务状态">' +
      Object.entries(statusNames)
        .map(([v, n]) => '<option value="' + v + '" ' + (v === st ? 'selected' : '') + '>' + n + '</option>')
        .join('') +
      '</select>' +
      wikiButton(t, 'Wiki 攻略') +
      '</div>' +
      '<p class="muted">' +
      (state.manual[id]?.status
        ? '手动标记'
        : typeof stamp === 'string' && stamp
          ? '来自 PvE 日志 · ' + esc(stamp.slice(0, 16))
          : '未找到接取记录') +
      '。小目标手动记录，交付后再标为完成。</p>' +
      neededKeys(t) +
      '<h3>任务目标　' +
      count(t) +
      ' / ' +
      t.goals.length +
      '</h3>' +
      t.goals
        .map((g, i) => {
          const val = checked(t, g),
            full = val >= g.n
          const dots = [...new Set((g.points || []).map((a) => a[0]))]
          const goalAttr = ' data-goal-id="' + esc(g.id) + '"'
          const entries = detailGuides.byGoalId.get(g.id) || []
          const goalSlides = entries.flatMap((entry) => entry.images.map((image) => ({ entry, image })))
          const guideMarkup = goalSlides.length
            ? checked(t, g) >= g.n && !expandedDoneGoals.has(`${t.id}:${g.id}`)
              ? `<button type="button" class="goal-guides-toggle" data-act="toggle-goal-guides" data-task-id="${esc(t.id)}" data-goal-id="${esc(g.id)}">展开实景图（${goalSlides.length} 张）</button>`
              : renderGuideCards(goalSlides, 'goal', g.id, t.wikiLink || '') + (checked(t, g) >= g.n ? `<button type="button" class="goal-guides-toggle" data-act="toggle-goal-guides" data-task-id="${esc(t.id)}" data-goal-id="${esc(g.id)}">收起实景图（${goalSlides.length} 张）</button>` : '')
            : ''
          return (
            '<div class="goal"><div>' +
            btn(
              'tick:' + i,
              icon(full ? 'square-check' : 'square', 20) +
                '<span>' +
                (g.optional ? '[可选] ' : '') +
                esc(g.name) +
                '</span>',
              full ? 'checked' : '',
              '',
              goalAttr,
            ) +
            (g.n > 1
              ? '<div class="counter">' +
                tool('change:' + i + ':-1', 'minus', '减少', '', goalAttr) +
                '<span>' +
                esc(val) +
                ' / ' +
                esc(g.n) +
                '</span>' +
                tool('change:' + i + ':1', 'plus', '增加', '', goalAttr) +
                '</div>'
              : '') +
            '</div>' +
            dots
              .map((k) =>
                btn(
                  'showgoal:' + i + ':' + k,
                  icon('map-pin', 14) +
                    maps[k].name +
                    ' · ' +
                    g.points.filter((p) => p[0] === k).length +
                    ' 个位置',
                  'textlink',
                  '',
                  goalAttr,
                ),
              )
              .join('') +
            guideMarkup +
            '</div>'
          )
        })
        .join('') +
      (t.goals.length ? '' : '<p class="muted">此任务暂时没有小目标，可在笔记里补充。</p>') +
      (detailGuides.taskLevel.length ? '<section class="task-level-guides"><h3>任务实景参考（共 ' + detailGuides.taskLevel.reduce((sum, entry) => sum + entry.images.length, 0) + ' 张）</h3>' + renderGuideCards(detailGuides.taskLevel.flatMap((entry) => entry.images.map((image) => ({ entry, image }))), 'task', '', t.wikiLink || '') + '</section>' : '') +
      (t.needs?.length
        ? '<h3>已知前置</h3>' +
          t.needs
            .map((k) =>
              byId.has(k)
                ? btn('related:' + k, esc(task(k).name) + ' · ' + statusNames[status(k)], 'textlink')
                : '',
            )
            .join(' ')
        : '') +
      '<h3>我的笔记</h3><textarea id="note" rows="3" placeholder="记录钥匙、剩余物品或地点…" aria-label="我的笔记">' +
      esc(state.manual[id]?.note) +
      '</textarea><div class="formactions">' +
      btn(
        'backlist',
        returnTo === 'panel' ? '回到地图' : '返回列表',
        'secondary',
      ) +
      btn(
        'complete',
        st === 'done' ? '改回进行中' : '已交付，标为完成',
        'primary',
        '',
        ' data-next-status="' + (st === 'done' ? 'active' : 'done') + '"',
      ) +
      '</div>' +
      (t.custom ? btn('removetask', '删除自建任务', 'textlink red') : ''),
    detailGuides.hasAny ? 'wide task-detail-modal' : '',
  )
  $('note').oninput = (e) => {
    manual(id).note = e.target.value
    save()
  }
  $('note').onblur = () => {
    if (!detailNeedsRefresh || !dlg.open || !$('taskstate') || expanded !== id) return
    detailNeedsRefresh = false
    if (task(id)) detail(id, true)
    else taskList()
  }
  $('taskstate').onchange = (e) => setStatus(id, e.target.value)
  $('inside').scrollTop = old || 0
}
function renderApp() {
  left()
  paint()
  topbar()
  scheduleOverlayContextSync()
}
function refresh() {
  save()
  renderApp()
}
function setStatus(id, st) {
  const entry = manual(id)
  entry.status = st
  entry.at = localStamp()
  if (st === 'done') state.pins = state.pins.filter((i) => i !== id)
  refresh()
  detail(id, true)
}
function resolveGoal(t, index, goalId) {
  if (!t) return null
  if (goalId) return t.goals.find((g) => g.id === goalId) || null
  return t.goals[index] || null
}
function tick(i, delta, goalId = '') {
  const t = task(expanded)
  if (!t) return
  const g = resolveGoal(t, i, goalId)
  if (!g) {
    detail(t.id, true)
    return
  }
  const m = manual(t.id)
  const v = checked(t, g)
  setProgress(m, g, delta === 0 ? (v === g.n ? 0 : g.n) : v + delta)
  if (status(t.id) !== 'active') {
    m.status = 'active'
    m.at = localStamp()
  }
  refresh()
  detail(t.id, true)
}
function addTask() {
  modal(
    '自建任务',
    '<p>可补记日常、剧情或未收录任务。每行填写一个目标。</p><input id="customname" maxlength="80" placeholder="任务名称" aria-label="任务名称"><select id="custommap" aria-label="选择地图">' +
      Object.keys(locations)
        .map(
          (k) =>
            '<option value="' + k + '" ' + (k === key ? 'selected' : '') + '>' + maps[k].name + '</option>',
        )
        .join('') +
      '<option value="">不限地图</option></select><textarea id="customgoals" rows="5" placeholder="每行一个小目标" aria-label="任务目标"></textarea><div class="formactions">' +
      btn('tasks', '取消', 'secondary') +
      btn('create', '保存任务', 'primary') +
      '</div>',
  )
}
function dataDirSourceLabel(source) {
  if (source === 'portable') return '同级 data\\'
  if (source === 'appdata') return 'AppData 回退'
  return '自定义目录'
}
function eventToAccelerator(e) {
  const mods = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  const ignore = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
  ])
  if (ignore.has(e.code)) return null
  let keyToken = ''
  if (/^Key([A-Z])$/.test(e.code)) keyToken = e.code.slice(3)
  else if (/^Digit([0-9])$/.test(e.code)) keyToken = e.code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) keyToken = e.code
  else {
    const special = {
      Space: 'Space',
      Tab: 'Tab',
      Insert: 'Insert',
      Delete: 'Delete',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
    }
    keyToken = special[e.code] || ''
  }
  if (!keyToken) return null
  const isFn = /^F([1-9]|1[0-9]|2[0-4])$/.test(keyToken)
  if (!mods.length && !isFn) return null
  return [...mods, keyToken].join('+')
}
const HOTKEY_SLOTS = {
  main: {
    prefKey: 'hotkey',
    enabledKey: 'hotkeyEnabled',
    defaultKey: 'Alt+M',
    hintId: 'hotkeyHint',
    action: 'hotkey-record',
    label: '主窗口显隐',
  },
  overlay: {
    prefKey: 'overlayHotkey',
    enabledKey: 'overlayHotkeyEnabled',
    defaultKey: 'Alt+N',
    hintId: 'overlayHotkeyHint',
    action: 'hotkey-record:overlay',
    label: '悬浮小窗显隐',
  },
  overlayLock: {
    prefKey: 'overlayLockHotkey',
    enabledKey: 'overlayLockHotkeyEnabled',
    defaultKey: 'Alt+L',
    hintId: 'overlayLockHotkeyHint',
    action: 'hotkey-record:overlayLock',
    label: '悬浮小窗穿透切换',
  },
}
function hotkeySlotStatus(slot) {
  const cfg = HOTKEY_SLOTS[slot]
  const entry = hotkeyStatus?.[slot] || (slot === 'main' ? hotkeyStatus : null)
  const enabled = Boolean(desktopPrefs[cfg.enabledKey])
  const accel = desktopPrefs[cfg.prefKey] || cfg.defaultKey
  if (!enabled) return { cls: 'muted', text: cfg.label + '快捷键已关闭。' }
  if (entry?.registered) return { cls: 'green', text: '已生效：按 ' + accel + ' 可随时切换' + cfg.label + '。' }
  return {
    cls: 'red',
    text: entry?.error || '快捷键 ' + accel + ' 注册失败，请更换组合键。',
  }
}
function startHotkeyCapture(slot = 'main') {
  const cfg = HOTKEY_SLOTS[slot] || HOTKEY_SLOTS.main
  stopHotkeyCapture()
  recordingHotkey = slot
  const statusEl = $(cfg.hintId)
  const recBtn = document.querySelector('[data-act="' + cfg.action + '"]')
  if (recBtn) {
    recBtn.classList.add('hotkey-recording')
    recBtn.textContent = '请按下新快捷键（Esc 取消）'
  }
  if (statusEl) {
    statusEl.className = 'muted'
    statusEl.textContent = '请按下组合键（如 ' + cfg.defaultKey + '、Ctrl+Shift+M）或 F1-F12 功能键…'
  }
  hotkeyCaptureHandler = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.code === 'Escape') {
      stopHotkeyCapture()
      settings()
      return
    }
    const accel = eventToAccelerator(e)
    if (!accel) return
    stopHotkeyCapture()
    const res = await bridge.updatePrefs({ [cfg.prefKey]: accel, [cfg.enabledKey]: true })
    if (res?.prefs) desktopPrefs = res.prefs
    if (res?.hotkeyStatus) hotkeyStatus = res.hotkeyStatus
    settings()
    if (res && !res.ok && $(cfg.hintId)) {
      $(cfg.hintId).className = 'red'
      $(cfg.hintId).textContent = res.error || '快捷键设置失败。'
    }
  }
  window.addEventListener('keydown', hotkeyCaptureHandler, true)
}
function renderUpdateStatus() {
  if (updateState.busy) return '<span class="muted">正在查询 GitHub Releases…</span>'
  const r = updateState.result
  if (!r) return '<span class="muted">平时不会静默联网，只有点这里才检查新版本。</span>'
  if (r.status === 'update-available') {
    return (
      '<span class="green">发现新版本 v' +
      esc(r.version) +
      '</span> ' +
      '<button class="textlink" data-act="ext" data-url="' +
      esc(r.url) +
      '">前往下载 ' +
      icon('external-link', 14) +
      '</button>'
    )
  }
  if (r.status === 'up-to-date') {
    return '<span class="green">当前已是最新版本（v' + esc(desktopMeta.version) + '）。</span>'
  }
  if (r.status === 'no-release') {
    return '<span class="muted">仓库暂未发布正式版本，当前版本为 v' + esc(desktopMeta.version) + '。</span>'
  }
  return '<span class="red">' + esc(r.error || '检查更新失败，请稍后重试。') + '</span>'
}
function settings() {
  const alreadyOpen = dlg.open && Boolean($('desktopPrefsBox'))
  const prevScrollTop = alreadyOpen ? $('inside')?.scrollTop || 0 : 0
  const activeEl = alreadyOpen && dlg.contains(document.activeElement) ? document.activeElement : null
  const activeAct = activeEl?.dataset?.act || ''
  const activeId = activeEl?.id || ''
  const logEditorOpen = alreadyOpen && $('logFolderEditor') ? !$('logFolderEditor').hidden : false
  const logInputVal = logEditorOpen ? $('logFolderPath')?.value || '' : ''
  const last = result?.raid
  const hkHint = hotkeySlotStatus('main')
  const ovHkHint = hotkeySlotStatus('overlay')
  const lockHkHint = hotkeySlotStatus('overlayLock')
  const ovOpacityPct = Math.round(Math.max(0.5, Math.min(1, Number(desktopPrefs.overlayOpacity) || 0.9)) * 100)
  modal(
    '同步与设置',
    '<h3>本机 PvE 日志</h3>' +
      logFoldersUi.html +
      '<p class="muted">支持直接选择游戏根目录（会自动识别其中的 Logs 或 build\\Logs）。' +
      btn('position', '截图文件夹与定位设置 ' + icon('arrow-right', 14), 'textlink') +
      '</p>' +
      '<p>监听本机游戏日志和截图目录变化，每 5 秒兜底扫描一次，按 PvE 模式和时间识别任务接取、完成和失败。手动改过的状态会保留，直到游戏写入更新的事件。</p>' +
      btn(
        'follow',
        '<span>新战局开始时自动切换 PvE 地图</span>' + icon(state.follow ? 'square-check' : 'square', 19),
        'row locate-opt ' + (state.follow ? 'on' : ''),
      ) +
      btn(
        'pref:taskLogAutoRefresh',
        '<div><strong>自动同步本机任务进度</strong><small>关闭后只在启动时同步一次，中途点「刷新进度」手动同步；战局切图和截图定位不受影响</small></div>' +
          icon(desktopPrefs.taskLogAutoRefresh !== false ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.taskLogAutoRefresh !== false ? 'on' : ''),
      ) +
      '<div class="update-row"><div><strong>本机任务进度</strong><small id="settingsTaskLogStatus" class="sync-inline-status muted" role="status"></small></div>' +
      btn(
        'refresh-task-logs:settings',
        icon('refresh-cw', 15) + '<span class="btn-label">刷新任务进度</span><i class="pending-dot" aria-hidden="true" hidden></i>',
        'secondary',
        '',
        ' id="settingsTaskLogBtn"',
      ) +
      '</div>' +
      '<h3>任务资料库（Tarkov.dev）</h3>' +
      '<div class="update-row"><div><strong>PvE 任务与任务物品</strong><small id="taskCatalogSummary">' +
      esc(taskCatalogSummaryText()) +
      '</small></div><div class="update-actions">' +
      btn(
        'update-task-catalog',
        icon('download', 15) + '<span class="btn-label">更新资料</span>',
        'secondary',
        '',
        ' id="settingsTaskCatalogUpdate"',
      ) +
      btn(
        'reset-task-catalog',
        '恢复内置',
        'textlink',
        '恢复应用内置的任务资料',
        ' id="settingsTaskCatalogReset"' + (taskCatalogMeta.source !== 'cache' ? ' hidden' : ''),
      ) +
      '</div></div>' +
      btn(
        'pref:taskCatalogAutoUpdate',
        '<div><strong>启动时自动检查更新任务资料</strong><small>默认关闭。开启后，启动时距离上次更新满 24 小时才会联网</small></div>' +
          icon(desktopPrefs.taskCatalogAutoUpdate ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.taskCatalogAutoUpdate ? 'on' : ''),
      ) +
      '<p id="settingsTaskCatalogStatus" class="sync-inline-status muted" role="status"></p>' +
      '<h3>物品报价（Tarkov.dev）</h3>' +
      '<div class="update-row"><div><strong>PvE 物品报价</strong><small id="priceCatalogSummary">' +
      esc(priceSummaryText()) +
      '</small></div>' +
      btn(
        'update-prices-settings',
        icon('refresh-cw', 15) + '<span class="btn-label">立即更新报价</span>',
        'secondary',
        '',
        ' id="settingsPriceUpdate"',
      ) +
      '</div>' +
      btn(
        'pref:priceAutoRefresh',
        '<div><strong>自动更新 PvE 物品报价</strong><small>默认开启。启动时后台刷一次，之后每 2 小时或休眠唤醒到期补刷；失败时保留本地缓存</small></div>' +
          icon(desktopPrefs.priceAutoRefresh !== false ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.priceAutoRefresh !== false ? 'on' : ''),
      ) +
      '<p id="settingsPriceStatus" class="sync-inline-status muted" role="status"></p>' +
      '<h3>桌面窗口与快捷键</h3><div id="desktopPrefsBox">' +
      btn(
        'pref:alwaysOnTop',
        '<span>窗口置顶（始终保持在最前）</span>' +
          icon(desktopPrefs.alwaysOnTop ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.alwaysOnTop ? 'on' : ''),
      ) +
      btn(
        'pref:closeToTray',
        '<span>关闭窗口时最小化到系统托盘</span>' +
          icon(desktopPrefs.closeToTray ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.closeToTray ? 'on' : ''),
      ) +
      btn(
        'pref:hotkeyEnabled',
        '<span>启用全局显隐快捷键</span>' +
          icon(desktopPrefs.hotkeyEnabled ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.hotkeyEnabled ? 'on' : ''),
      ) +
      '<div class="hotkey-row">' +
      '<span class="hotkey-key" id="hotkeyValue">' +
      esc(desktopPrefs.hotkey || 'Alt+M') +
      '</span>' +
      btn('hotkey-record', icon('keyboard', 16) + '修改快捷键', 'secondary') +
      (desktopPrefs.hotkey !== 'Alt+M' ? btn('hotkey-reset', '恢复 Alt+M', 'textlink') : '') +
      '</div><p id="hotkeyHint" class="' +
      hkHint.cls +
      '" role="status">' +
      esc(hkHint.text) +
      '</p>' +
      '<h3>独立悬浮地图小窗</h3>' +
      '<div class="update-row"><div><strong>纯看图置顶悬浮窗</strong><small>' +
      (overlayVisible ? '当前已显示，可自由拖动和缩放，不抢游戏焦点' : '当前已隐藏，按 ' + esc(desktopPrefs.overlayHotkey || 'Alt+N') + ' 或点右侧即可打开') +
      '</small></div><div class="update-actions">' +
      btn(
        'toggle-overlay',
        icon('picture-in-picture-2', 15) + (overlayVisible ? '隐藏小窗' : '打开小窗'),
        'secondary',
      ) +
      btn('reset-overlay-bounds', '重置位置', 'textlink', '将悬浮小窗放回主屏默认位置并解锁穿透') +
      '</div></div>' +
      '<div class="opacity-row"><label for="settingsOverlayOpacity"><strong>悬浮窗透明度</strong><small>50%–100%，默认 90%</small></label>' +
      '<div class="opacity-control"><input id="settingsOverlayOpacity" type="range" min="50" max="100" step="5" value="' +
      ovOpacityPct +
      '" aria-label="悬浮窗透明度"><output id="settingsOverlayOpacityVal">' +
      ovOpacityPct +
      '%</output></div></div>' +
      btn(
        'pref:overlayFollowRaid',
        '<div><strong>悬浮窗跟随 PvE 战局与截图</strong><small>新战局自动切图并同步截图定位；也可以随时在主窗点「发到小窗」手动推送</small></div>' +
          icon(desktopPrefs.overlayFollowRaid !== false ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.overlayFollowRaid !== false ? 'on' : ''),
      ) +
      btn(
        'pref:overlayClickThrough',
        '<div><strong>鼠标穿透</strong><small>开启后点击直接穿过小窗落到游戏里；按 ' +
          esc(desktopPrefs.overlayLockHotkey || 'Alt+L') +
          ' 或右键托盘图标即可解锁</small></div>' +
          icon(desktopPrefs.overlayClickThrough ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.overlayClickThrough ? 'on' : ''),
      ) +
      btn(
        'pref:overlayHotkeyEnabled',
        '<span>启用悬浮窗显隐快捷键</span>' +
          icon(desktopPrefs.overlayHotkeyEnabled !== false ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.overlayHotkeyEnabled !== false ? 'on' : ''),
      ) +
      '<div class="hotkey-row">' +
      '<span class="hotkey-key" id="overlayHotkeyValue">' +
      esc(desktopPrefs.overlayHotkey || 'Alt+N') +
      '</span>' +
      btn('hotkey-record:overlay', icon('keyboard', 16) + '修改快捷键', 'secondary') +
      (desktopPrefs.overlayHotkey !== 'Alt+N' ? btn('hotkey-reset:overlay', '恢复 Alt+N', 'textlink') : '') +
      '</div><p id="overlayHotkeyHint" class="' +
      ovHkHint.cls +
      '" role="status">' +
      esc(ovHkHint.text) +
      '</p>' +
      btn(
        'pref:overlayLockHotkeyEnabled',
        '<span>启用鼠标穿透切换快捷键</span>' +
          icon(desktopPrefs.overlayLockHotkeyEnabled !== false ? 'square-check' : 'square', 19),
        'row locate-opt ' + (desktopPrefs.overlayLockHotkeyEnabled !== false ? 'on' : ''),
      ) +
      '<div class="hotkey-row">' +
      '<span class="hotkey-key" id="overlayLockHotkeyValue">' +
      esc(desktopPrefs.overlayLockHotkey || 'Alt+L') +
      '</span>' +
      btn('hotkey-record:overlayLock', icon('keyboard', 16) + '修改快捷键', 'secondary') +
      (desktopPrefs.overlayLockHotkey !== 'Alt+L' ? btn('hotkey-reset:overlayLock', '恢复 Alt+L', 'textlink') : '') +
      '</div><p id="overlayLockHotkeyHint" class="' +
      lockHkHint.cls +
      '" role="status">' +
      esc(lockHkHint.text) +
      '</p></div>' +
      '<h3>本地存档与数据目录</h3>' +
      (boot?.readError
        ? '<div class="warn-banner" role="alert">读取 state.json 失败（' +
          esc(boot.readError) +
          '），已暂停自动保存以免覆盖原档。解除文件占用或权限问题后可重新读取，或导入备份覆盖。<div class="warn-actions">' +
          btn('reload-state', '重新读取存档', 'textlink') +
          btn('open-data-dir', '打开数据文件夹', 'textlink') +
          '</div></div>'
        : '') +
      (!boot?.readError && saveError
        ? '<div class="warn-banner" id="saveErrorBanner" role="alert">本次修改尚未写入硬盘（' +
          esc(saveError) +
          '）。建议先导出一份备份，或检查目录权限后重试。<div class="warn-actions">' +
          btn('retry-save', '重试保存', 'textlink') +
          btn('export', '立即导出备份', 'textlink') +
          '</div></div>'
        : '') +
      '<div class="desktop-path"><div><span class="path-tag">' +
      esc(dataDirSourceLabel(desktopMeta.dataDirSource)) +
      '</span><code id="dataDirPath">' +
      esc(desktopMeta.dataDir) +
      '</code></div>' +
      btn('open-data-dir', icon('folder-open', 16) + '打开数据文件夹', 'secondary') +
      '</div>' +
      '<p>进度自动保存在本机 state.json，兼容旧网页版导出的第 1 版 JSON 备份。' +
      (typeof state.since === 'string' && state.since
        ? '只同步 ' + esc(state.since.slice(0, 16)) + ' 后的新记录。'
        : '默认读取所有可用 PvE 历史。') +
      '</p>' +
      '<div class="formactions">' +
      btn('export', icon('download') + '导出备份', 'secondary') +
      btn('import', icon('upload') + '导入备份', 'secondary') +
      '</div>' +
      btn('reset', '从新档开始记录', 'textlink') +
      '<h3>版本与更新</h3><div class="update-row"><div><strong>Tarkov-Guide</strong><small id="appVersion">当前版本 v' +
      esc(desktopMeta.version) +
      '</small></div>' +
      btn('check-update', icon('refresh-cw', 16) + '检查更新', 'secondary') +
      '</div><p id="updateStatus" role="status">' +
      renderUpdateStatus() +
      '</p>' +
      btn('credits', '数据来源与许可说明', 'textlink'),
  )
  updateSettingsSyncSection()
  if (logEditorOpen && $('logFolderEditor')) {
    $('logFolderEditor').hidden = false
    if ($('logFolderPath')) $('logFolderPath').value = logInputVal
  }
  const opacitySlider = $('settingsOverlayOpacity')
  if (opacitySlider) {
    opacitySlider.oninput = (e) => {
      const pct = Math.max(50, Math.min(100, Math.round(Number(e.target.value) || 90)))
      if ($('settingsOverlayOpacityVal')) $('settingsOverlayOpacityVal').textContent = pct + '%'
      desktopPrefs.overlayOpacity = pct / 100
      void bridge.updatePrefs({ overlayOpacity: desktopPrefs.overlayOpacity })
    }
  }
  if (alreadyOpen && $('inside')) {
    $('inside').scrollTop = prevScrollTop
    const nextFocus =
      (activeId && $(activeId)) ||
      (activeAct && dlg.querySelector('[data-act="' + CSS.escape(activeAct) + '"]')) ||
      null
    if (nextFocus && typeof nextFocus.focus === 'function') {
      nextFocus.focus({ preventScroll: true })
    }
    $('inside').scrollTop = prevScrollTop
  }
}
function credits() {
  const links = [
    ['Tarkov.dev · PvE 地图与撤离数据', 'https://json.tarkov.dev/pve/maps'],
    ['Tarkov.dev · PvE 商人任务', 'https://json.tarkov.dev/pve/tasks'],
    ['交互地图 · Shebuka 与地图项目贡献者', 'https://github.com/the-hideout/tarkov-dev-svg-maps'],
    ['地图许可 CC BY-NC-SA 4.0', 'https://creativecommons.org/licenses/by-nc-sa/4.0/'],
    ['地图坐标与分层 · Tarkov.dev', 'https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json'],
    ['日志事件参考 · TarkovMonitor', 'https://github.com/the-hideout/TarkovMonitor'],
    ['Tarkov.dev · 物品名称与缩略图', 'https://tarkov.dev/items'],
    ['Tarkov.dev · PvE 报价、弹药与护甲', 'https://json.tarkov.dev/pve/items'],
    ['进度记录参考 · TarkovTracker', 'https://tarkovtracker.org/'],
    ['中文地图参考 · Tarkov Task Map', 'https://tarkovtaskmap.github.io/zh/'],
    [
      '中心区配图 · GGRecon / Battlestate Games',
      'https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/',
    ],
    ['撤离点参考 · Tarkov.help', 'https://tarkov.help/en/map/' + key],
    ['Lucide 图标许可', 'lucide.txt'],
    ['Tarkov.dev 代码许可', 'tarkov-dev.txt'],
  ]
  modal(
    '数据来源与说明',
    '<p>非官方中文地图与任务工具。仅供个人非商业使用。地图做了中文标注、配色、转向和楼层显示调整，SVG 衍生图沿用 CC BY-NC-SA 4.0。实验室与迷宫底图来自 Tarkov.dev，破冰船来自 TarkovBOT.eu。</p><p>任务是 PvE 数据快照，未包含全部剧情分支与随机任务。危险区标注可能不全。每局请以游戏内的出口、条件和倒计时为准。</p>' +
      links
        .map(([name, url]) =>
          url.startsWith('https://')
            ? '<button class="row" data-act="ext" data-url="' +
              esc(url) +
              '">' +
              esc(name) +
              icon('external-link', 15) +
              '</button>'
            : btn('license:' + url, esc(name) + icon('file-text', 15), 'row'),
        )
        .join(''),
  )
}

function dispatch(a, triggerEl = null) {
  const [cmd, id, arg] = a.split(':')
  if (cmd === 'open-guide') return openGuide(triggerEl)
  if (cmd === 'retry-guide-img') {
    const media = triggerEl?.closest('.guide-media')
    const img = media?.querySelector('img.guide-image')
    if (!img) return
    img.hidden = false
    delete img.dataset.triedFallback
    media.classList.remove('is-failed', 'is-loaded')
    media.classList.add('is-loading')
    const url = img.dataset.primaryUrl || ''
    if (/^https?:\/\//i.test(url)) {
      const retry = new URL(url)
      retry.searchParams.set('_retry', String(Date.now()))
      img.src = retry.toString()
    } else img.src = url
    const errorBox = media.querySelector('.guide-error-box')
    if (errorBox) errorBox.hidden = true
    return
  }
  if (cmd === 'toggle-goal-guides') {
    const key = `${triggerEl?.dataset.taskId}:${triggerEl?.dataset.goalId}`
    if (expandedDoneGoals.has(key)) expandedDoneGoals.delete(key)
    else expandedDoneGoals.add(key)
    const scrollTop = $('inside')?.scrollTop || 0
    detail(expanded, true)
    if ($('inside')) $('inside').scrollTop = scrollTop
    return
  }
  if (!lightbox.open && !(cmd === 'pref' && id === 'onlineTaskGuides')) hideBubble()
  if (cmd === 'folder') return folders.action(id)
  if (cmd === 'logfolder') return logFoldersUi.action(id)
  if (cmd === 'ref') return reference.action(...a.split(':').slice(1))
  switch (cmd) {
    case 'hide':
      break
    case 'close':
      dlg.close()
      break
    case 'home':
      dlg.close()
      dispatch('tab:exits')
      fit()
      break
    case 'maps':
      mapList()
      break
    case 'map':
      dlg.close()
      setMap(id)
      break
    case 'tab':
      tab = id
      focusExit = -1
      left()
      $('panel').scrollTop = 0
      paint()
      break
    case 'side':
      side = id
      focusExit = -1
      left()
      paint()
      break
    case 'exit': {
      tab = 'exits'
      focusExit = +id
      const e = current().exits[focusExit]
      if (e.side !== 'shared') side = e.side
      left()
      center(e.at)
      $('panel').querySelector('.chosen')?.scrollIntoView({ block: 'nearest' })
      showBubble({ at: e.at, title: e.name, info: e.note, action: '' })
      break
    }
    case 'landmarks':
      landmarks()
      break
    case 'land': {
      const stale = dlg.open && dlg.dataset.map && dlg.dataset.map !== key
      dlg.close()
      if (stale) break
      const idx = +id
      const list = mapLandmarks(key)
      if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) break
      const l = list[idx]
      let switchedFloor = ''
      if (l.floors && !l.floors.includes(floors()[floor])) {
        const nextFloor = floors().indexOf(l.floors[0])
        if (nextFloor >= 0) {
          floor = nextFloor
          mapCanvas.setFloor(nextFloor)
          switchedFloor = '已切至「' + (floorNames[floors()[floor]] || floors()[floor]) + '」'
        }
      }
      trail = []
      trailMode = ''
      trailCutoff = Math.max(lastShot, result?.shot?.time || 0)
      const labelDesc = l.en ? l.name + ' (' + l.en + ')' : l.name
      setPosition(l.at, '手选位置', labelDesc, '', false, null, l.tier >= 2 ? 1.8 : 1.35, switchedFloor)
      scheduleOverlayContextSync()
      break
    }
    case 'position':
      locateDialog()
      break
    case 'locopt':
      if (Object.hasOwn(state.locate, id)) {
        state.locate[id] = !state.locate[id]
        save()
        mapTools()
        paint()
        updateShotDialog()
        $('locateOpts')?.querySelector('[data-act="locopt:' + id + '"]')?.focus()
      }
      break
    case 'paste': {
      const v = parseShotDetail($('shot').value)
      if (!v) {
        $('shotHint').textContent =
          '未识别到坐标。请粘贴游戏截图的原文件名，或填写 X, Y, Z。第三方工具或系统自带截图无法定位。'
        break
      }
      dlg.close()
      if (trailMode === 'auto') trail = []
      if (setShotPosition([v.x, v.y, v.z], '手动输入', false, v.q || null, false)) trailMode = 'manual'
      break
    }
    case 'clearpos':
      dlg.close()
      position = null
      trail = []
      trailMode = ''
      trailCutoff = Math.max(lastShot, result?.shot?.time || 0)
      mapTools()
      fit()
      break
    case 'layers':
      modal(
        '地图图层',
        Object.entries({
          labels: '建筑与地标',
          exits: '撤离点',
          tasks: '任务目标',
          danger: '已知危险区',
          switches: '开关位置',
        })
          .map(([k, v]) => btn('layer:' + k, v + icon(state.layers[k] ? 'square-check' : 'square'), 'row'))
          .join('') + '<p class="muted">选中出口时会保留该标记。主建筑优先显示，放大后逐步展开次级建筑与街道。</p>',
      )
      break
    case 'layer':
      state.layers[id] = !state.layers[id]
      save()
      if (id === 'danger') drawBase()
      paint()
      scheduleOverlayContextSync()
      dispatch('layers')
      break
    case 'floor':
      modal(
        '选择楼层',
        floors()
          .map((f, i) =>
            btn('level:' + i, floorNames[f] + icon(i === floor ? 'check' : 'chevron-right'), 'row'),
          )
          .join('') + '<p>室内房间与商铺名称会随当前楼层切换，查看目标时请核对所在楼层。</p>',
        '',
        'map',
      )
      break
    case 'level': {
      const stale = dlg.open && dlg.dataset.map && dlg.dataset.map !== key
      dlg.close()
      if (stale) break
      const nextFloor = +id
      if (!Number.isInteger(nextFloor) || nextFloor < 0 || nextFloor >= floors().length) break
      floor = nextFloor
      hideBubble()
      mapCanvas.setFloor(nextFloor)
      mapTools()
      paint()
      scheduleOverlayContextSync()
      break
    }
    case 'fit':
      fit()
      break
    case 'zoom':
      zoom(+id > 0 ? 1.3 : 1 / 1.3)
      break
    case 'full':
      if (document.fullscreenElement) document.exitFullscreen()
      else document.documentElement.requestFullscreen().catch(() => toast('可按 F11 开启全屏'))
      break
    case 'tasks':
      filter = allTasks().some((t) => status(t.id) === 'active') ? 'active' : 'all'
      q = taskMap = ''
      taskList()
      break
    case 'maptasks':
      filter = 'all'
      taskMap = key
      q = ''
      taskList()
      break
    case 'filter':
      filter = id
      renderRows()
      break
    case 'open':
    case 'detail':
      returnTo = cmd === 'open' ? 'list' : 'panel'
      detail(id)
      break
    case 'related':
      detail(id)
      break
    case 'backlist':
      if (returnTo === 'panel') dlg.close()
      else taskList()
      break
    case 'newtask':
      addTask()
      break
    case 'create': {
      const name = $('customname').value.trim(),
        area = $('custommap').value
      if (!name) {
        $('customname').focus()
        break
      }
      const tid = 'manual-' + crypto.randomUUID()
      const goals = $('customgoals')
        .value.split('\n')
        .map((v) => v.trim())
        .filter(Boolean)
        .map((name, i) => ({ id: 'g' + i, name, n: 1, points: [] }))
      state.custom.unshift({
        name,
        goals,
        id: tid,
        trader: '我的任务',
        en: '',
        level: 0,
        maps: area ? [area] : [],
        custom: true,
      })
      returnTo = 'list'
      q = taskMap = ''
      filter = 'active'
      setStatus(tid, 'active')
      break
    }
    case 'removetask': {
      const targetId = expanded
      void (async () => {
        const ok = await appConfirm('删除这条自建任务及笔记？', {
          title: '删除自建任务',
          confirmText: '删除',
          danger: true,
        })
        if (!ok) return
        state.custom = state.custom.filter((t) => t.id !== targetId)
        delete state.manual[targetId]
        state.pins = state.pins.filter((k) => k !== targetId)
        refresh()
        taskList()
      })()
      break
    }
    case 'pin':
      state.pins = state.pins.includes(id) ? state.pins.filter((v) => v !== id) : [id, ...state.pins]
      refresh()
      detail(id, true)
      break
    case 'tick':
      tick(+id, 0, triggerEl?.dataset.goalId || '')
      break
    case 'change':
      tick(+id, +arg, triggerEl?.dataset.goalId || '')
      break
    case 'complete': {
      const nextStatus = triggerEl?.dataset.nextStatus
      const target = nextStatus === 'done' || nextStatus === 'active'
        ? nextStatus
        : status(expanded) === 'done'
          ? 'active'
          : 'done'
      setStatus(expanded, target)
      break
    }
    case 'showgoal': {
      const t = task(expanded),
        g = resolveGoal(t, +id, triggerEl?.dataset.goalId || '')
      if (!t || !g) {
        if (t) detail(t.id, true)
        break
      }
      const points = g.points.filter((p) => p[0] === arg)
      if (!points.length) {
        detail(t.id, true)
        break
      }
      if (!pinned(t)) state.pins.push(t.id)
      state.layers.tasks = true
      dlg.close()
      if (arg !== key) setMap(arg)
      tab = 'goals'
      refresh()
      const p = points[0].slice(1, 3)
      center(p, 2)
      showBubble({
        at: p,
        title: t.name,
        info: goalInfo(g, points[0][3]),
        quest: { taskId: t.id, goalId: g.id, map: arg, point: points[0].slice(1, 4) },
        action: 'detail:' + t.id,
      })
      break
    }
    case 'refresh-task-logs':
      void manualRefreshTaskLogs(id || 'modal')
      break
    case 'update-task-catalog':
      void triggerTaskCatalogUpdate()
      break
    case 'reset-task-catalog':
      void triggerTaskCatalogReset()
      break
    case 'update-prices-settings':
      void bridge.updatePrices().catch(() => {})
      break
    case 'market':
    case 'equipment':
      reference.show(cmd)
      break
    case 'settings':
      settings()
      break
    case 'toggle-overlay':
      void (async () => {
        const res = await bridge.toggleOverlay?.()
        if (typeof res?.visible === 'boolean') overlayVisible = res.visible
        updateOverlayButton()
        if (dlg.open && $('desktopPrefsBox')) settings()
        toast(overlayVisible ? '已打开悬浮地图小窗' : '已隐藏悬浮地图小窗')
      })()
      break
    case 'send-overlay':
      void (async () => {
        const focusAt =
          position?.at ||
          (focusExit >= 0 && current().exits[focusExit] ? current().exits[focusExit].at : null)
        const res = await bridge.sendToOverlay?.(
          buildOverlaySnapshot({ explicit: true, focusAt, focusZoom: focusAt ? 1.45 : null }),
        )
        if (typeof res?.visible === 'boolean') overlayVisible = res.visible
        updateOverlayButton()
        toast('已发送到悬浮小窗')
      })()
      break
    case 'reset-overlay-bounds':
      void (async () => {
        const res = await bridge.resetOverlayBounds?.()
        if (res?.prefs) desktopPrefs = Object.assign({}, desktopPrefs, res.prefs)
        if (dlg.open && $('desktopPrefsBox')) settings()
        toast('悬浮小窗已回到默认位置并解锁穿透')
      })()
      break
    case 'toggle-pin':
      void (async () => {
        const res = await bridge.updatePrefs({ alwaysOnTop: !desktopPrefs.alwaysOnTop })
        if (res?.prefs) desktopPrefs = res.prefs
        if (res?.hotkeyStatus) hotkeyStatus = res.hotkeyStatus
        updatePinButton()
        toast(desktopPrefs.alwaysOnTop ? '已开启窗口置顶' : '已取消窗口置顶')
      })()
      break
    case 'pref':
      void (async () => {
        if (
          ![
            'alwaysOnTop',
            'closeToTray',
            'hotkeyEnabled',
            'taskLogAutoRefresh',
            'taskCatalogAutoUpdate',
            'priceAutoRefresh',
            'onlineTaskGuides',
            'overlayClickThrough',
            'overlayFollowRaid',
            'overlayHotkeyEnabled',
            'overlayLockHotkeyEnabled',
          ].includes(id)
        )
          return
        const defaultTrue = [
          'taskLogAutoRefresh',
          'priceAutoRefresh',
          'overlayFollowRaid',
          'overlayHotkeyEnabled',
          'overlayLockHotkeyEnabled',
        ].includes(id)
        const nextVal = !(defaultTrue ? desktopPrefs[id] !== false : desktopPrefs[id])
        const res = await bridge.updatePrefs({ [id]: nextVal })
        if (res?.prefs) desktopPrefs = Object.assign({}, desktopPrefs, res.prefs)
        if (res?.hotkeyStatus) hotkeyStatus = res.hotkeyStatus
        updatePinButton()
        updateOverlayButton()
        if (id === 'onlineTaskGuides') {
          refreshTaskGuideViews()
        } else if (id === 'taskLogAutoRefresh') {
          lastSyncNoticeSource = 'log'
          taskLogNotice = {
            text: nextVal ? '已切换为日志自动同步' : '已切换为日志手动刷新（启动时同步一次）',
            cls: 'muted',
          }
          if (nextVal) void sync({ forceTasks: true })
          else {
            updateTaskManualSyncBar()
            if (dlg.open && $('desktopPrefsBox')) settings()
          }
        } else if (dlg.open && $('desktopPrefsBox')) {
          settings()
        }
      })()
      break
    case 'hotkey-record': {
      const slot = id && HOTKEY_SLOTS[id] ? id : 'main'
      if (recordingHotkey === slot) {
        stopHotkeyCapture()
        settings()
      } else {
        startHotkeyCapture(slot)
      }
      break
    }
    case 'hotkey-reset': {
      const slot = id && HOTKEY_SLOTS[id] ? id : 'main'
      const cfg = HOTKEY_SLOTS[slot]
      void (async () => {
        const res = await bridge.updatePrefs({ [cfg.prefKey]: cfg.defaultKey, [cfg.enabledKey]: true })
        if (res?.prefs) desktopPrefs = res.prefs
        if (res?.hotkeyStatus) hotkeyStatus = res.hotkeyStatus
        if (dlg.open && $('desktopPrefsBox')) settings()
      })()
      break
    }
    case 'open-data-dir':
      void (async () => {
        const res = await bridge.openDataDir()
        if (res && !res.ok) toast('无法打开数据文件夹：' + res.error)
      })()
      break
    case 'check-update':
      void (async () => {
        if (updateState.busy) return
        updateState = { busy: true, result: null }
        if ($('updateStatus')) $('updateStatus').innerHTML = renderUpdateStatus()
        try {
          const res = await bridge.checkUpdate()
          updateState = { busy: false, result: res }
        } catch {
          updateState = {
            busy: false,
            result: { status: 'error', version: '', url: '', error: '检查更新失败，请检查网络连接。' },
          }
        }
        if ($('updateStatus')) $('updateStatus').innerHTML = renderUpdateStatus()
      })()
      break
    case 'ext': {
      const targetUrl = triggerEl?.dataset.url
      if (targetUrl) void bridge.openExternal(targetUrl)
      break
    }
    case 'license':
      void (async () => {
        try {
          const res = await bridge.readLicense(id)
          modal(
            btn('credits', icon('arrow-left'), 'square', '返回说明') + esc(res.name),
            '<pre class="license-text">' + esc(res.text) + '</pre>',
            'wide',
          )
        } catch {
          toast('无法读取许可文件。')
        }
      })()
      break
    case 'follow':
      state.follow = !state.follow
      save()
      settings()
      break
    case 'reload-state':
      void (async () => {
        syncFrozen = true
        clearTimeout(syncTimer)
        requestId++
        try {
          const res = await bridge.reloadState()
          if (res?.ok) {
            location.reload()
            return
          }
          syncFrozen = false
          void sync()
          await appAlert(res?.error || '仍无法读取 state.json，请检查文件占用或权限。', { title: '读取失败' })
        } catch (err) {
          syncFrozen = false
          void sync()
          await appAlert(err?.message || '仍无法读取 state.json，请检查文件占用或权限。', { title: '读取失败' })
        }
      })()
      break
    case 'retry-save':
      void (async () => {
        if (boot?.readError) return
        try {
          const saved = await bridge.saveState(state)
          if (!saved?.ok) {
            setSaveError(saved?.error || '写入本地存档失败。')
            return
          }
          const flushed = await bridge.flushState()
          if (!flushed?.ok) {
            setSaveError(flushed?.error || '写入本地存档失败。')
            return
          }
          saveSeq++
          setSaveError('')
          toast('本地存档已保存')
        } catch (err) {
          setSaveError(err?.message || '写入本地存档失败。')
        }
      })()
      break
    case 'export':
      void (async () => {
        try {
          const res = await bridge.exportBackup(state)
          if (res?.cancelled) return
          if (res && res.ok === false) {
            await appAlert(res.error || '导出备份失败，请检查目标目录写入权限。', { title: '导出失败' })
            return
          }
          toast('已导出备份文件')
        } catch {
          await appAlert('导出备份失败，请检查目标目录写入权限。', { title: '导出失败' })
        }
      })()
      break
    case 'import':
      void (async () => {
        let froze = false
        try {
          const res = await bridge.importBackup()
          if (!res || res.cancelled) return
          if (!res.ok) {
            await appAlert(res.error || '备份无效，请选择本工具导出的 JSON 文件。', { title: '备份无效' })
            return
          }
          const ok = await appConfirm('用此备份覆盖当前本机进度？', {
            title: '确认导入备份',
            confirmText: '覆盖并恢复',
          })
          if (!ok) return
          const nextState = { ...defaults(), ...res.state }
          nextState.locate = Object.assign(defaultLocate(), res.state.locate || {})
          delete nextState.learned
          delete nextState.hideout
          syncFrozen = true
          froze = true
          clearTimeout(syncTimer)
          requestId++
          await saveNow(nextState)
          state = nextState
          location.reload()
        } catch (err) {
          if (froze) {
            syncFrozen = false
            void sync()
            await appAlert(err?.message || '写入本地存档失败，原存档未被修改。', { title: '导入失败' })
          } else {
            await appAlert('备份无效，请选择本工具导出的 JSON 文件。', { title: '备份无效' })
          }
        }
      })()
      break
    case 'reset':
      void (async () => {
        const ok = await appConfirm(
          '从现在开始记录？这将清除本机保存的进度、笔记和自建任务，并忽略此刻之前的日志。建议先导出备份。',
          { title: '从新档开始记录', confirmText: '确认重置', danger: true },
        )
        if (!ok) return
        const nextState = { ...defaults(), since: localStamp() }
        syncFrozen = true
        clearTimeout(syncTimer)
        requestId++
        try {
          await saveNow(nextState)
          state = nextState
          location.reload()
        } catch (err) {
          syncFrozen = false
          void sync()
          await appAlert(err?.message || '写入本地存档失败，原存档未被修改。', { title: '重置失败' })
        }
      })()
      break
    case 'credits':
      credits()
      break
  }
}
document.addEventListener('click', (e) => {
  if (mapCanvas.isStopClick()) return
  const b = e.target.closest('button')
  if (b?.dataset.act) dispatch(b.dataset.act, b)
  else if (b?.dataset.mark !== undefined) {
    const mark = mapCanvas.getMarks()[+b.dataset.mark]
    if (!mark) return
    if (mark.action.startsWith('exit:') && tab === 'exits') dispatch(mark.action)
    else showBubble(mark)
  } else if (e.target === dlg) {
    const r = dlg.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close()
  }
})
document.addEventListener('keydown', (e) => {
  if (lightbox.open) {
    if (e.key === 'Escape') {
      e.preventDefault()
      lightbox.close()
    } else if (slides.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      showSlide(slideIndex + (e.key === 'ArrowLeft' ? -1 : 1))
    }
    return
  }
  if (dlg.open) return
  if (e.key === 'Escape') hideBubble()
})
function applyTaskEventsFrom(data, { explicitFeedback = false, feedbackSource = '' } = {}) {
  const prevPending = pendingTaskLogCount
  const mergedCount = countPendingLogChanges(state, data?.tasks)
  const changed = mergeLog(state, data?.tasks || {})
  pendingTaskLogCount = 0
  lastTaskLogSyncAt = Date.now()
  if (!initialTaskLogSynced) {
    initialTaskLogSynced = true
    void bridge.markInitialTaskSync?.().catch(() => {})
  }
  if (changed) {
    state.pins = state.pins.filter((id) => status(id) !== 'done')
    refresh()
    if (dlg.open && $('taskrows')) renderRows()
    if (dlg.open && $('refList')) reference.sync()
    if (dlg.open && $('taskstate')) {
      if (document.activeElement === $('note')) {
        detailNeedsRefresh = true
      } else if (task(expanded)) {
        detail(expanded, true)
      }
    }
  } else if (prevPending > 0 && tab === 'goals') {
    left()
  }
  if (explicitFeedback) {
    let msg, cls
    if (!data?.logsFound) {
      msg = '未找到游戏日志目录，无法读取任务进度'
      cls = 'red'
    } else if (mergedCount > 0) {
      msg = '已同步 ' + mergedCount + ' 项任务进度'
      cls = 'green'
    } else if (data.unreadable > 0) {
      msg = '任务进度已是最新（有 ' + data.unreadable + ' 组日志无法读取）'
      cls = 'gold'
    } else {
      msg = '任务进度已是最新'
      cls = 'muted'
    }
    lastSyncNoticeSource = 'log'
    taskLogNotice = {
      text: msg + ' · ' + formatClock(lastTaskLogSyncAt),
      cls,
    }
    if (feedbackSource === 'sidebar' && !dlg.open) toast(msg)
  }
}

function applyStatus(envelope, { forceTasks = false, feedbackSource = '' } = {}) {
  if (syncFrozen || !envelope) return
  const seq = Number.isFinite(envelope?.seq) ? envelope.seq : 0
  const data = envelope && Object.hasOwn(envelope, 'data') ? envelope.data : envelope
  if (!data) return
  if (seq > 0 && seq < lastStatusSeq) {
    if (forceTasks && result) {
      applyTaskEventsFrom(result, { explicitFeedback: true, feedbackSource })
      topbar()
      updateTaskManualSyncBar()
      updateSettingsSyncSection()
    }
    return
  }
  if (seq > lastStatusSeq) lastStatusSeq = seq

  const newFolder = result && data.shotConfig?.custom !== result.shotConfig?.custom
  if (!lightbox.open && (newFolder || (lastRaid && !data.raid))) {
    lastShot = 0
    trailCutoff = 0
    if (!data.raid) lastRaid = ''
    let changedView = false
    if (position?.automatic) {
      position = null
      changedView = true
    }
    if (trail.length && (newFolder || trailMode === 'auto' || !data.raid)) {
      trail = []
      trailMode = ''
      changedView = true
    }
    if (changedView) {
      hideBubble()
      mapTools()
      paint()
    }
  }
  // Keep the last map snapshot for the next poll while still syncing task progress.
  if (!lightbox.open) result = data

  const autoEnabled = desktopPrefs.taskLogAutoRefresh !== false
  const isStartupFirstSync = !initialTaskLogSynced
  if (forceTasks || autoEnabled || isStartupFirstSync) {
    applyTaskEventsFrom(data, { explicitFeedback: forceTasks, feedbackSource })
  } else {
    const prevPending = pendingTaskLogCount
    pendingTaskLogCount = countPendingLogChanges(state, data.tasks)
    if (prevPending !== pendingTaskLogCount && tab === 'goals') left()
  }

  if (lightbox.open) return
  const raid = data.raid,
    k = mapKey(raid?.key),
    isFresh = recentRaid(raid)
  if (lastRaid !== raid?.stamp && raid && data.mode === 'pve') {
    lastShot = 0
    trailCutoff = 0
    if (isFresh && state.follow && k) setMap(k)
    else if (lastRaid && (position || trail.length)) {
      position = null
      trail = []
      trailMode = ''
      mapTools()
      paint()
    }
    lastRaid = raid.stamp
  }
  if (data.shot && data.shot.time > lastShot && key === k && isFresh && data.mode === 'pve') {
    lastShot = data.shot.time
    const batch = Array.isArray(data.shots) && data.shots.length ? data.shots : [data.shot]
    const valid = batch.filter((s) => s.time > trailCutoff && inMap([s.x, s.z]))
    const endpoint = valid.at(-1)
    if (endpoint) {
      const useBatch = Array.isArray(data.shots) && data.shots.length > 0
      if (useBatch) syncTrail(valid)
      else if (trailMode === 'manual') trail = []
      trailMode = 'auto'
      setShotPosition(
        [endpoint.x, endpoint.y, endpoint.z],
        new Date(endpoint.time).toLocaleTimeString('zh-CN'),
        true,
        endpoint.q || null,
        useBatch,
      )
      if (dlg.open && $('shotHint')) $('shotHint').textContent = ''
    } else if (data.shot.time > trailCutoff) {
      toast('坐标超出当前地图，请先核对地图名称。')
    }
  }
  topbar()
  updateShotDialog()
  updateTaskManualSyncBar()
  updateSettingsSyncSection()
  const opacitySlider = $('settingsOverlayOpacity')
  if (opacitySlider) {
    opacitySlider.oninput = (e) => {
      const pct = Math.max(50, Math.min(100, Math.round(Number(e.target.value) || 90)))
      if ($('settingsOverlayOpacityVal')) $('settingsOverlayOpacityVal').textContent = pct + '%'
      desktopPrefs.overlayOpacity = pct / 100
      void bridge.updatePrefs({ overlayOpacity: desktopPrefs.overlayOpacity })
    }
  }
}

async function manualRefreshTaskLogs(source = 'modal') {
  if (syncFrozen || taskLogBusy) return
  taskLogBusy = true
  if (tab === 'goals') left()
  updateTaskManualSyncBar()
  updateSettingsSyncSection()
  try {
    const envelope = await bridge.getStatus()
    if (syncFrozen) return
    applyStatus(envelope, { forceTasks: true, feedbackSource: source })
  } catch {
    lastSyncNoticeSource = 'log'
    taskLogNotice = { text: '读取本机游戏日志失败，请稍后重试。', cls: 'red' }
    if (source === 'sidebar' && !dlg.open) toast(taskLogNotice.text)
  } finally {
    taskLogBusy = false
    if (tab === 'goals') left()
    updateTaskManualSyncBar()
    updateSettingsSyncSection()
  }
}

async function triggerTaskCatalogUpdate() {
  if (taskCatalogBusy) return
  taskCatalogBusy = true
  lastSyncNoticeSource = 'catalog'
  taskCatalogNotice = { text: '正在从 Tarkov.dev 更新任务资料…', cls: 'muted' }
  updateTaskManualSyncBar()
  updateSettingsSyncSection()
  try {
    const res = await bridge.updateTaskCatalog()
    if (!res?.ok) {
      if (res?.code === 'RESET_SUPERSEDED') {
        taskCatalogNotice = {
          text: taskCatalogMeta.source === 'bundle' ? '已恢复内置任务资料，本次更新已取消。' : '本次任务资料更新已取消。',
          cls: 'muted',
        }
      } else {
        taskCatalogNotice = {
          text: (res?.error || '更新失败，保留本地任务资料') + ' · ' + taskCatalogSummaryText(),
          cls: 'red',
        }
      }
      return
    }
    if (res.catalog) applyTaskCatalog(res.catalog)
    taskCatalogNotice = {
      text: '任务资料已更新（' + tasks.length + ' 项）· ' + formatClock(Date.now()),
      cls: 'green',
    }
  } catch {
    taskCatalogNotice = {
      text: '更新失败，保留本地任务资料 · ' + taskCatalogSummaryText(),
      cls: 'red',
    }
  } finally {
    taskCatalogBusy = false
    updateTaskManualSyncBar()
    updateSettingsSyncSection()
  }
}

async function triggerTaskCatalogReset() {
  if (taskCatalogResetting) return
  const ok = await appConfirm('恢复为应用内置的任务资料？本地任务进度、笔记、固定与自建任务不受影响。', {
    title: '恢复内置任务资料',
    confirmText: '恢复内置',
  })
  if (!ok) return
  taskCatalogResetting = true
  lastSyncNoticeSource = 'catalog'
  updateTaskManualSyncBar()
  updateSettingsSyncSection()
  try {
    const res = await bridge.resetTaskCatalog()
    if (!res?.ok) {
      taskCatalogNotice = { text: res?.error || '恢复内置任务资料失败。', cls: 'red' }
      return
    }
    if (res.catalog) applyTaskCatalog(res.catalog)
    taskCatalogNotice = {
      text: '已恢复内置任务资料（' + tasks.length + ' 项）',
      cls: 'green',
    }
  } catch {
    taskCatalogNotice = { text: '恢复内置任务资料失败。', cls: 'red' }
  } finally {
    taskCatalogResetting = false
    updateTaskManualSyncBar()
    updateSettingsSyncSection()
  }
}

async function sync({ forceTasks = false } = {}) {
  if (syncFrozen) return
  clearTimeout(syncTimer)
  const id = ++requestId
  try {
    const envelope = await bridge.getStatus()
    if (syncFrozen || id !== requestId) return
    applyStatus(envelope, { forceTasks })
  } catch (err) {
    if (id !== requestId) return
    result = null
    console.warn('同步暂不可用', err)
    topbar()
    updateShotDialog()
  }
  if (!syncFrozen) syncTimer = setTimeout(() => void sync(), 5000)
}
initialized = true
setMap(key, false)
topbar()
if (queuedCatalog) {
  applyTaskCatalog(queuedCatalog)
  queuedCatalog = null
}
if (queuedStatus) {
  applyStatus(queuedStatus)
  queuedStatus = null
}
if (queuedPriceUpdate) {
  applyPriceUpdate(queuedPriceUpdate)
  queuedPriceUpdate = null
}
new ResizeObserver(() => {
  contours()
  if (lightbox.open) {
    if (bubbleQuest) positionBubble(bubbleQuest.at)
    return
  }
  fit()
  hideBubble()
}).observe(grid)
sync()
if (boot?.corruptBackup) {
  void appAlert(
    '检测到本地存档 state.json 已损坏，原文件已保留为「' +
      boot.corruptBackup +
      '」。当前已以空进度启动，可在设置中打开数据目录查看或导入历史备份。',
    { title: '本地存档已保护隔离' },
  )
} else if (boot?.readError) {
  void appAlert(
    '无法读取本地存档 state.json（' +
      boot.readError +
      '）。为防止覆盖原文件，本次已暂停自动保存，请检查数据目录权限。',
    { title: '存档读取受限' },
  )
}
