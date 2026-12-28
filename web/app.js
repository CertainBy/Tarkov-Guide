import { createProgressStorage } from './progress-storage.js'
import { desktopDefaults } from './desktop-defaults.js'
import { createTaskManual } from './task-manual.js'
import { storyTasks } from './story-tasks.js'
import { journalTasks, mapTaskGroups, taskIndex } from './task-book.js'
import { createSettingsView, cleanupOption } from './settings-view.js'
import { createTaskProgress } from './task-progress.js'
import { formatClock, formatDateTime } from './time.js'
import { locations } from './landmarks.js'
import { recentRaid, shotPlacement } from './raid.js'
import { createMapSession } from './map-session.js'
import { createGuideGallery } from './guide-gallery.js'
import { getTaskWalkthrough, normalizeTaskWalkthroughs } from './task-walkthroughs.js'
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
  bearingLabel,
  goalProgress,
  statusOf,
} from './core.js'

const $ = (id) => document.getElementById(id)
const json = async (p) => {
  const r = await fetch(p)
  if (!r.ok) throw Error(p)
  return r.json()
}
const bridge = window.tarkovGuide
let initialized = false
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
let byId = taskIndex(tasks, storyTasks)
let taskCatalogMeta = {
  version: initialCatalog.version,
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
const desktopMeta = {
  version: boot?.version,
  dataDir: boot?.dataDir || '',
  dataDirSource: boot?.dataDirSource || 'portable',
}
let desktopPrefs = { ...desktopDefaults, ...boot?.prefs }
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
  hotkey: desktopPrefs.hotkey,
  registered: false,
  error: '',
}
let syncFrozen = false
let saveError = ''
let lastStatusSeq = 0
let deferredMapUpdate = false
const taskProgress = createTaskProgress({
  initialSynced: Boolean(boot?.initialTaskLogSynced),
  markSynced: () => bridge.markInitialTaskSync?.().catch(() => {}),
})
let taskLogBusy = false
let taskLogNotice = { text: '', cls: 'muted' }
let taskCatalogBusy = false
let taskCatalogResetting = false
let taskCatalogNotice = { text: '', cls: 'muted' }
let lastSyncNoticeSource = ''
const storage = createProgressStorage({
  bridge, initial: boot?.state, readError: boot?.readError,
  setSaveError, appAlert, appConfirm, toast,
  pauseSync() {
    syncFrozen = true
    requestId++
  },
  resumeSync() {
    syncFrozen = false
    void sync()
  },
})
const { state, save } = storage
function setSaveError(message) {
  if (saveError === message) return
  saveError = message
  topbar()
  if (dlg.open && $('desktopPrefsBox')) settings()
}
const status = (id) => statusOf(state, id)
const statusNames = { idle: '未接取', active: '进行中', done: '已完成', failed: '失败' }
const manual = (id) => (state.manual[id] ??= { ticks: {} })
const allTasks = () => journalTasks(state, byId)
const task = (id) => byId.get(id) || allTasks().find((t) => t.id === id)
const pinned = (t) => state.pins.includes(t.id)
const checked = (t, g) => goalProgress(state, t.id, g)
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
  result = null,
  requestId = 0,
  toastTimer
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
let generalExpanded = true
const visibleGoals = () =>
  allTasks()
    .filter((t) => pinned(t) || (!desktopPrefs.pinnedTasksOnly && status(t.id) === 'active'))
    .filter((t) => status(t.id) !== 'done')
const floorNames = FLOOR_NAMES
const floors = () => getMapFloors(current())
ensureTerminalStoryExit(maps)
const gallery = createGuideGallery({ $, esc, icon, btn, task, lightbox, isOnlineGuidesEnabled })
void gallery.load().then((loaded) => {
  if (loaded && initialized) refreshTaskGuideViews()
})
let taskWalkthroughs = normalizeTaskWalkthroughs()
const walkthroughOf = (taskId) => getTaskWalkthrough(taskWalkthroughs, taskId)
void fetch('task-walkthroughs.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((raw) => {
    if (!raw) return
    taskWalkthroughs = normalizeTaskWalkthroughs(raw)
    if (taskWalkthroughs.byTaskId.size && initialized) refreshTaskGuideViews()
  })
  .catch(() => {})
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
  matchGuide: gallery.matchGuide,
  onViewportChange: () => hideBubble(),
})
const mapSession = createMapSession({ getMap: () => key, setMap, inMap: mapCanvas.inMap })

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
const ui = { $, btn, icon, esc, tool, modal, dlg }
const getSyncModel = () => ({
  desktopPrefs, taskLogBusy, taskLogNotice, taskCatalogBusy, taskCatalogNotice,
  taskCatalogResetting, taskCatalogMeta, lastSyncNoticeSource,
})
const settingsView = createSettingsView({
  ui, desktopMeta, readError: boot?.readError, bridge, logFoldersUi, taskProgress, taskCatalogSummaryText,
  getModel: () => ({ ...getSyncModel(), state, key, overlayVisible, saveError, priceStatus, result, hotkeyStatus }),
  applyPrefs, toast,
})
const { settings, stopHotkeyCapture, updateSettingsSyncSection, updateSettingsPriceSection } = settingsView

const taskManual = createTaskManual({
  ui, maps, gallery, taskProgress, getSyncModel, taskCatalogSummaryText, walkthroughOf,
  book: { status, statusNames, allTasks, task, manual, pinned, checked, count },
  getModel: () => ({ state, byId, items, key }),
  save, refresh, appConfirm, showGoal,
})
const { updateTaskManualSyncBar } = taskManual
dlg.addEventListener('close', stopHotkeyCapture)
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
  const hk = hotkeyStatus?.overlay
  const label = (active ? '隐藏' : '打开') + '悬浮地图小窗' + (hk?.registered ? ' (' + hk.hotkey + ')' : '')
  ovBtn.title = label
  ovBtn.setAttribute('aria-label', label)
}
function applyDesktopPrefs(prefs) {
  const prevAuto = desktopPrefs?.taskLogAutoRefresh !== false
  const prevOnline = isOnlineGuidesEnabled()
  const prevPinnedOnly = desktopPrefs.pinnedTasksOnly
  if (prefs) desktopPrefs = Object.assign({}, desktopPrefs, prefs)
  if (initialized && prevPinnedOnly !== desktopPrefs.pinnedTasksOnly) {
    updateTaskFilter()
    paint()
    sendOverlayContext()
  }
  if (initialized && prevAuto !== desktopPrefs.taskLogAutoRefresh) {
    lastSyncNoticeSource = 'log'
    taskLogNotice = {
      text: desktopPrefs.taskLogAutoRefresh ? '已切换为日志自动同步' : '已切换为日志手动刷新（启动时同步一次）',
      cls: 'muted',
    }
    if (desktopPrefs.taskLogAutoRefresh) void sync()
  }
  if (initialized && prevOnline !== isOnlineGuidesEnabled()) refreshTaskGuideViews()
}
function applyPrefs({ prefs, hotkeyStatus: nextStatus } = {}) {
  applyDesktopPrefs(prefs)
  renderLocateToggles()
  if (nextStatus) hotkeyStatus = nextStatus
  updatePinButton()
  updateOverlayButton()
  updateTaskManualSyncBar()
}
bridge.onPrefsChanged((event) => {
  applyPrefs(event)
  settingsView.refresh()
})
bridge.onOverlayStateChanged?.((ov) => {
  if (typeof ov?.visible === 'boolean') overlayVisible = ov.visible
  if (typeof ov?.clickThrough === 'boolean') desktopPrefs.overlayClickThrough = ov.clickThrough
  if (Number.isFinite(ov?.opacity)) desktopPrefs.overlayOpacity = ov.opacity
  updateOverlayButton()
  settingsView.refresh()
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
  const groups = mapTaskGroups(allTasks(), key, state.pins, status)
  const total = groups.pinned.length + groups.active.length + groups.general.length
  const goalBadge = total ? '<span class="tab-count">' + total + '</span>' : ''
  $('tabs').innerHTML = [
    ['exits', 'log-out', '撤离点', ''],
    ['goals', 'flag', '本局任务', goalBadge],
  ]
    .map(([k, i, s, extra]) => btn('tab:' + k, icon(i, 16) + '<span>' + s + '</span>' + extra, tab === k ? 'active' : ''))
    .join('')
  const panel = $('panelContent'),
    act = $('action')
  act.innerHTML = ''
  if (tab === 'exits') {
    const exits = m.exits.map((e, i) => ({ ...e, i })).filter((e) => e.side === 'shared' || e.side === side)
    panel.innerHTML =
      '<div class="segment" role="group" aria-label="阵营撤离点">' +
      ['pmc', 'scav']
        .map((s) => btn('side:' + s, s === 'pmc' ? 'PMC' : 'Scav', s === side ? 'active' : '', '', ' aria-pressed="' + (s === side) + '"'))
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
    const pendingBadge = taskProgress.pending > 0 ? '<i class="pending-dot" aria-hidden="true"></i>' : ''
    const refreshTip =
      '立即刷新本机任务进度' +
      (taskProgress.pending > 0 ? '（发现 ' + taskProgress.pending + ' 项待同步）' : '')
    const rows = (list) => list.map((t) => btn(
      'detail:' + t.id,
      '<div><strong>' + esc(t.name) + '</strong><small>' +
        esc(t.trader) + ' · ' + statusNames[status(t.id)] +
        (t.goals.length ? ' · ' + count(t) + ' / ' + t.goals.length : '') +
        '</small></div>' + icon(pinned(t) ? 'pin' : 'chevron-right', 17),
      'row',
    )).join('')
    panel.innerHTML =
      '<div class="eyeline"><span>已固定</span><span class="eyeline-tools"><span>' +
      groups.pinned.length +
      ' 项</span>' +
      btn(
        'refresh-task-logs:sidebar',
        icon('refresh-cw', 14) + pendingBadge,
        'inline-icon' + (taskLogBusy ? ' busy' : '') + (taskProgress.pending > 0 ? ' has-pending' : ''),
        refreshTip,
        taskLogBusy ? ' disabled' : '',
      ) +
      '</span></div>' +
      rows(groups.pinned) +
      '<div class="eyeline"><span>本图进行中</span><span>' + groups.active.length + ' 项</span></div>' +
      rows(groups.active) +
      '<details id="generalTasks"' + (generalExpanded ? ' open' : '') + '>' +
      '<summary>通用进行中 · ' + groups.general.length + ' 项</summary>' + rows(groups.general) + '</details>' +
      (total ? '' : '<p class="muted">暂无本局任务。可在手册里固定任务，或标记为进行中。</p>') +
      '<div class="eyeline"><span>本图其他</span>' +
      btn('maptasks', '查看全部', 'textlink') +
      '</div>' + rows(groups.other)
    $('generalTasks').ontoggle = (e) => {
      if (e.target.isConnected) generalExpanded = e.target.open
    }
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
function activeBearing(pos = mapSession.position) {
  return pos?.heading && state.locate.heading ? bearingLabel(pos.heading.bearing) : null
}
function collectMapQuests({ targetMap } = {}) {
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
    position: mapSession.position,
    trail: mapSession.trail,
    layers: { ...state.layers },
    locate: { ...state.locate },
    quests: collectMapQuests(),
    explicit,
    focusAt,
    focusZoom,
  }
}
let overlaySyncTimer = null
function sendOverlayContext() {
  if (!initialized || typeof bridge.syncOverlayContext !== 'function') return
  clearTimeout(overlaySyncTimer)
  void bridge.syncOverlayContext(buildOverlaySnapshot()).catch(() => {})
}
function scheduleOverlayContextSync() {
  if (!initialized) return
  clearTimeout(overlaySyncTimer)
  overlaySyncTimer = setTimeout(sendOverlayContext, 60)
}
function updateTaskFilter() {
  const only = desktopPrefs.pinnedTasksOnly
  const button = $('taskFilter')
  button.setAttribute('aria-pressed', String(only))
  button.innerHTML = icon(only ? 'square-check' : 'square', 17) + '只看固定任务'
  const hint = $('taskFilterHint')
  let message = ''
  if (only) {
    if (!state.layers.tasks) message = '任务点已隐藏。在「图层」里勾选「任务目标」即可显示。'
    else if (!state.pins.length) message = '还没固定任务。在任务详情中点「固定到本局」。'
    else if (!collectMapQuests({ targetMap: key }).length) message = '本图没有未完成的固定任务点。'
  }
  hint.hidden = !message
  hint.textContent = message
}
function mapTools() {
  const { position } = mapSession
  const bearing = activeBearing()
  const xyzText = position?.xyz
    ? position.xyz + (bearing ? '  ·  朝向 ' + bearing.text : '')
    : ''
  $('mapTools').innerHTML =
    '<div class="maptop">' +
    btn('layers', icon('layers', 18) + '图层 ' + icon('chevron-down', 14), 'floating') +
    btn('pref:pinnedTasksOnly', '', 'floating', '', ' id="taskFilter" title="只筛选主地图和悬浮小窗的任务标记"') +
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
    '<span id="taskFilterHint" role="status" hidden></span>' +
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
  updateTaskFilter()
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
function fit() {
  mapCanvas.fit(currentCanvasSnapshot())
}
function center(p, amount = 1.55) {
  mapCanvas.center(p, amount, currentCanvasSnapshot())
}
function currentCanvasSnapshot() {
  // A preview belongs only to the main map. Keep saved layers and overlay data unchanged.
  let quests = state.layers.tasks ? collectMapQuests({ targetMap: key }) : []
  if (preview?.map === key) {
    const { taskId, goalId } = preview
    quests = quests.filter((q) => q.taskId !== taskId || q.goalId !== goalId)
    quests.push(...preview.markers)
  }
  return {
    layers: preview ? { ...state.layers, tasks: true } : state.layers,
    locate: state.locate,
    side,
    focusExit,
    position: mapSession.position,
    trail: mapSession.trail,
    quests,
  }
}
function paint() {
  mapCanvas.paint(currentCanvasSnapshot())
}
function refreshTaskGuideViews() {
  paint()
  if (bubbleQuest) showBubble(bubbleQuest)
  if ($('taskstate')) taskManual.refreshView()
}
let bubbleQuest = null
let preview = null
function hideBubble() {
  bubbleQuest = null
  $('bubble').hidden = true
  if (preview) {
    preview = null
    paint()
  }
}
function showBubble(o) {
  if (preview && (o.quest?.taskId !== preview.taskId || o.quest?.goalId !== preview.goalId)) hideBubble()
  const box = $('bubble')
  bubbleQuest = o.quest ? o : null
  const entry = o.quest && gallery.matchGuide(o.quest)?.entry
  const tip = o.quest ? walkthroughOf(o.quest.taskId)?.tip : ''
  const tipHtml = tip ? '<p class="bubble-walkthrough-tip">' + icon('compass', 13) + '<span>' + esc(tip) + '</span></p>' : ''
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
    (entry ? gallery.bubblePreview(entry, task(o.quest.taskId)?.wikiLink) + tipHtml + '<div class="bubble-actions">' : tipHtml) +
    (call ? btn(o.action, call + ' ' + icon('arrow-right', 14), 'textlink') : '') +
    (entry ? btn('open-guide', icon('expand', 14) + '全屏实景图', 'textlink') + '</div>' : '')
  positionBubble(o.at)
}
function positionBubble(at) {
  const box = $('bubble')
  const [x, y] = mapCanvas.screen(at)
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
function setMap(k, persist = true) {
  hideBubble()
  key = k
  state.map = k
  if (persist) save()
  floor = 0
  mapSession.resetMap()
  focusExit = -1
  side = 'pmc'
  if (dlg.open && dlg.dataset.scope === 'map') dlg.close()
  mapCanvas.setMap(k, { floorIndex: 0, fitView: true, snapshot: currentCanvasSnapshot() })
  mapTools()
  left()
  scheduleOverlayContextSync()
}
function nearestLandmark(at) {
  const curFloor = floors()[floor]
  const pool = mapLandmarks(key).filter((l) => l.tier <= 2 && (!l.floors || l.floors.includes(curFloor)))
  if (!pool.length) return null
  return [...pool].sort(
    (a, b) => Math.hypot(a.at[0] - at[0], a.at[1] - at[1]) - Math.hypot(b.at[0] - at[0], b.at[1] - at[1]),
  )[0]
}
const outsideMapMessage = '坐标超出当前地图，请先核对地图名称。'
function setPosition({ at, name, desc, xyz = '', automatic = false, heading = null, zoom = 1.35, targetFloor = -1 }) {
  if (!mapCanvas.inMap(at)) {
    toast(outsideMapMessage)
    return
  }
  const switchedFloor = targetFloor >= 0 && targetFloor !== floor
  if (switchedFloor) {
    floor = targetFloor
    mapCanvas.setFloor(floor)
  }
  if (!xyz && !automatic) mapSession.clear(result?.shot?.time)
  mapSession.place({ at, name, desc, xyz, automatic, heading })
  hideBubble()
  mapTools()
  center(at, zoom)
  const near = nearestLandmark(at)
  const bearing = activeBearing()
  const parts = [name]
  if (switchedFloor) parts.push('已切至「' + (floorNames[floors()[floor]] || floors()[floor]) + '」')
  if (bearing) parts.push('朝向 ' + bearing.text)
  if (near) parts.push('附近参考点为「' + near.name + '」')
  toast(parts.join(' · '))
  scheduleOverlayContextSync()
}
function setShotPosition(shot, source, automatic = false) {
  const { at, heading, xyz, floor: targetFloor } = shotPlacement(shot, {
    map: current(), floors: floors(), region: mapCanvas.getRegion(), autoFloor: state.locate.autoFloor,
  })
  setPosition({ at, name: '截图位置', desc: source + ' · ' + xyz, xyz, automatic, heading, targetFloor })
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
  const { position } = mapSession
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
        '',
        ' aria-pressed="' + Boolean(state.locate[k]) + '"',
      ),
    )
    .join('') + cleanupOption(btn, icon, desktopPrefs.autoDeleteScreenshots)
}
function updateShotDialog() {
  if (!dlg.open || !$('shotStatus')) return
  const status = current().name + ' · ' + shotStatus()
  if ($('shotStatus').textContent !== status) $('shotStatus').textContent = status
  folders.update(result)
  renderLocateToggles()
  const report = result?.cleanupStatus
  $('cleanupStatus').textContent = report && desktopPrefs.autoDeleteScreenshots
    ? '最近一次清理已移入回收站 ' + report.moved + ' 张' + (report.failed ? '，另有 ' + report.failed + ' 张未能移动，已保留。' : '。')
    : ''
  $('shotClear').hidden = !mapSession.position
}
function locateDialog() {
  modal(
    '截图定位',
    '<p>进战局后按游戏内截图键，新截图生成后会立刻更新位置（每 5 秒兜底检查一次）。蓝点标出拍照点，带视角数据时尖角指向朝向，连续截图会自动连成轨迹。</p>' +
      '<div class="shot-info"><div class="shot-title">' +
      icon('locate-fixed') +
      '<strong id="shotStatus" role="status"></strong></div><div id="shotFolders"></div></div>' +
      folders.html +
      '<p class="muted">请选择游戏原图目录；第三方或系统截图不含坐标。程序也会同时扫描游戏默认截图目录。</p>' +
      '<p class="muted">这里只设置截图目录；要指定游戏日志目录，请前往 ' +
      btn('settings', '同步与设置 ' + icon('arrow-right', 14), 'textlink') +
      '</p>' +
      '<h3>定位与截图管理</h3><div id="locateOpts"></div><div class="muted" id="cleanupStatus" role="status"></div>' +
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

function taskCatalogSummaryText() {
  const version = taskCatalogMeta.version ? ' · 版本 ' + taskCatalogMeta.version : ''
  if (taskCatalogMeta.source === 'cache' && taskCatalogMeta.updatedAt) {
    return '在线缓存（' + tasks.length + ' 项）' + version + ' · 更新于 ' + formatDateTime(taskCatalogMeta.updatedAt)
  }
  return '内置任务资料（' + tasks.length + ' 项）' + version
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
  byId = taskIndex(tasks, storyTasks)
  taskCatalogMeta = {
    version: catalog.version,
    source: catalog.source === 'cache' ? 'cache' : 'bundle',
    updatedAt: Number.isFinite(catalog.updatedAt) ? catalog.updatedAt : null,
    revision: nextRev || taskCatalogMeta.revision + 1,
  }
  reference.updateCatalog()
  renderApp()
  taskManual.refreshView()
  updateSettingsSyncSection()
  return true
}
function renderApp() {
  left()
  updateTaskFilter()
  paint()
  topbar()
  scheduleOverlayContextSync()
}
function refresh() {
  save()
  renderApp()
}
function showGoal(t, g, map, point) {
  dlg.close()
  tab = 'goals'
  if (map !== key) setMap(map)
  else left()
  const goal = { taskId: t.id, goalId: g.id, map }
  preview = {
    ...goal,
    markers: g.points.filter(([k]) => k === map).map(([, x, z, alt]) => ({
      ...goal, at: [x, z], alt, title: t.name, info: goalInfo(g, alt), preview: true,
    })),
  }
  const p = point.slice(1, 3)
  center(p, 2)
  showBubble({
    at: p,
    title: t.name,
    info: goalInfo(g, point[3]),
    quest: { taskId: t.id, goalId: g.id, map, point: point.slice(1, 4) },
    action: 'detail:' + t.id,
  })
}

const mapActions = {
  home() {
    dlg.close()
    dispatch('tab:exits')
    fit()
  },
  maps: mapList,
  map(id) {
    dlg.close()
    setMap(id)
  },
  tab(id) {
    tab = id
    focusExit = -1
    left()
    $('panel').scrollTop = 0
    paint()
  },
  side(id) {
    side = id
    focusExit = -1
    left()
    paint()
  },
  exit(id) {
    tab = 'exits'
    focusExit = +id
    const e = current().exits[focusExit]
    if (e.side !== 'shared') side = e.side
    left()
    center(e.at)
    $('panel').querySelector('.chosen')?.scrollIntoView({ block: 'nearest' })
    showBubble({ at: e.at, title: e.name, info: e.note, action: '' })
  },
  landmarks,
  land(id) {
    const stale = dlg.open && dlg.dataset.map && dlg.dataset.map !== key
    dlg.close()
    if (stale) return
    const idx = +id
    const list = mapLandmarks(key)
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return
    const l = list[idx]
    const targetFloor = l.floors && !l.floors.includes(floors()[floor]) ? floors().indexOf(l.floors[0]) : -1
    const labelDesc = l.en ? l.name + ' (' + l.en + ')' : l.name
    setPosition({ at: l.at, name: '手选位置', desc: labelDesc, zoom: l.tier >= 2 ? 1.8 : 1.35, targetFloor })
  },
  position: locateDialog,
  locopt(id) {
    if (Object.hasOwn(state.locate, id)) {
      state.locate[id] = !state.locate[id]
      sendOverlayContext()
      save()
      mapTools()
      paint()
      updateShotDialog()
      $('locateOpts')?.querySelector('[data-act="locopt:' + id + '"]')?.focus()
    }
  },
  paste() {
    const v = parseShotDetail($('shot').value)
    if (!v) {
      $('shotHint').textContent =
        '未识别到坐标。请粘贴游戏截图的原文件名，或填写 X, Y, Z。第三方工具或系统自带截图无法定位。'
      return
    }
    dlg.close()
    setShotPosition(v, '手动输入')
  },
  clearpos() {
    dlg.close()
    mapSession.clear(result?.shot?.time)
    scheduleOverlayContextSync()
    mapTools()
    fit()
  },
  layers() {
    modal(
      '地图图层',
      Object.entries({
        labels: '建筑与地标',
        exits: '撤离点',
        tasks: '任务目标',
        danger: '已知危险区',
        switches: '开关位置',
      })
        .map(([k, v]) => btn('layer:' + k, v + icon(state.layers[k] ? 'square-check' : 'square'), 'row', '', ' aria-pressed="' + Boolean(state.layers[k]) + '"'))
        .join('') + '<p class="muted">选中出口时会保留该标记。主建筑优先显示，放大后逐步展开次级建筑与街道。</p>',
    )
  },
  layer(id) {
    state.layers[id] = !state.layers[id]
    save()
    if (id === 'danger') drawBase()
    if (id === 'tasks') updateTaskFilter()
    paint()
    scheduleOverlayContextSync()
    dispatch('layers')
  },
  floor() {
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
  },
  level(id) {
    const stale = dlg.open && dlg.dataset.map && dlg.dataset.map !== key
    dlg.close()
    if (stale) return
    const nextFloor = +id
    if (!Number.isInteger(nextFloor) || nextFloor < 0 || nextFloor >= floors().length) return
    floor = nextFloor
    hideBubble()
    mapCanvas.setFloor(nextFloor)
    mapTools()
    paint()
    scheduleOverlayContextSync()
  },
  fit,
  zoom(id) {
    mapCanvas.zoom(+id > 0 ? 1.3 : 1 / 1.3)
  },
  full() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen().catch(() => toast('可按 F11 开启全屏'))
  },
}

const introTopics = {
  maps: ['点地图名切换地图。选中撤离点，就能看到位置和撤离条件。', '选择地图'],
  position: ['在游戏里按截图键，蓝点会标出截图时的位置。没看到蓝点？先检查截图目录。', '设置截图目录'],
  tasks: ['在任务详情点「固定到本局」，再勾选地图上的「只看固定任务」，小窗也会同步。', '打开任务手册'],
}
let introTopic = 'maps'
function quickStart(action) {
  const panel = $('quickStart')
  if (action === 'skip' || action === 'done') {
    panel.hidden = true
    $('area').focus()
    return
  }
  if (action === 'try') return dispatch(introTopic)
  const restart = action === 'open'
  if (restart) {
    introTopic = 'maps'
    if (dlg.open) dlg.close()
    $('panel').scrollTop = 0
  }
  if (Object.hasOwn(introTopics, action)) introTopic = action
  panel.hidden = false
  for (const button of panel.querySelectorAll('.segment button')) {
    const active = button.dataset.act === 'intro:' + introTopic
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
    if (active && restart) button.focus()
  }
  const [tip, link] = introTopics[introTopic]
  $('quickTip').textContent = tip
  panel.querySelector('[data-act="intro:try"]').innerHTML = link + icon('arrow-right', 14)
}

const appActions = {
  close: () => dlg.close(),
  'refresh-task-logs': manualRefreshTaskLogs,
  'update-task-catalog': triggerTaskCatalogUpdate,
  'reset-task-catalog': triggerTaskCatalogReset,
  market: () => reference.show('market'),
  equipment: () => reference.show('equipment'),
  async 'toggle-overlay'() {
    const res = await bridge.toggleOverlay?.()
    if (typeof res?.visible === 'boolean') overlayVisible = res.visible
    updateOverlayButton()
    if (dlg.open && $('desktopPrefsBox')) settings()
    toast(overlayVisible ? '已打开悬浮地图小窗' : '已隐藏悬浮地图小窗')
  },
  async 'send-overlay'() {
    const focusAt = current().exits[focusExit]?.at ?? mapSession.position?.at ?? null
    const res = await bridge.sendToOverlay?.(
      buildOverlaySnapshot({ explicit: true, focusAt, focusZoom: focusAt ? 1.45 : null }),
    )
    if (typeof res?.visible === 'boolean') overlayVisible = res.visible
    updateOverlayButton()
    toast('已发送到悬浮小窗')
  },
  follow() {
    state.follow = !state.follow
    save()
    settings()
  },
}

function dispatch(a, triggerEl = null) {
  const [cmd, ...params] = a.split(':')
  const [id, arg] = params
  if (cmd === 'intro') return quickStart(id)
  if (cmd === 'open-guide') return gallery.openGuide(triggerEl, { bubbleQuest, expanded: taskManual.expanded })
  if (cmd === 'retry-guide-img') return gallery.retry(triggerEl)
  if (!lightbox.open && !(cmd === 'pref' && id === 'onlineTaskGuides')) hideBubble()
  if (cmd === 'folder') return folders.action(id)
  if (cmd === 'logfolder') return logFoldersUi.action(id)
  if (cmd === 'ref') return reference.action(...params)
  if (settingsView.action(cmd, id) || storage.action(cmd) || taskManual.action(cmd, id, arg, triggerEl)) return
  if (cmd === 'ext' && triggerEl?.dataset.url) return void bridge.openExternal(triggerEl.dataset.url)
  if (Object.hasOwn(mapActions, cmd)) return mapActions[cmd](id)
  if (Object.hasOwn(appActions, cmd)) void appActions[cmd](id)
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
  if (e.defaultPrevented || lightbox.open) return
  if (dlg.open) return
  if (e.key === 'Escape') {
    if ($('quickStart').contains(document.activeElement)) quickStart('skip')
    else hideBubble()
  }
})
function applyTaskEventsFrom(data, { forceTasks, feedbackSource }) {
  const { changed, pendingChanged, feedback } = taskProgress.observe(state, data, {
    auto: desktopPrefs.taskLogAutoRefresh !== false, force: forceTasks,
  })
  if (changed) {
    refresh()
    taskManual.refreshView()
    if (dlg.open && $('refList')) reference.sync()
  } else if (pendingChanged && tab === 'goals') {
    left()
  }
  if (feedback) {
    lastSyncNoticeSource = 'log'
    taskLogNotice = { text: feedback.text + ' · ' + formatClock(taskProgress.lastSyncAt), cls: feedback.cls }
    if (feedbackSource === 'sidebar' && !dlg.open) toast(feedback.text)
  }
}

function applyRaid(data) {
  const { shot, outside, redraw } = mapSession.observe(data, state.follow)
  if (outside) toast(outsideMapMessage)
  if (shot) {
    setShotPosition(shot, formatClock(shot.time), true)
    if (dlg.open && $('shotHint')) $('shotHint').textContent = ''
  } else if (redraw) {
    hideBubble()
    mapTools()
    paint()
    scheduleOverlayContextSync()
  }
}

function applyStatus(envelope, { forceTasks = false, feedbackSource = '' } = {}) {
  if (syncFrozen || !envelope) return
  const seq = Number.isFinite(envelope?.seq) ? envelope.seq : 0
  const data = envelope && Object.hasOwn(envelope, 'data') ? envelope.data : envelope
  if (!data) return
  if (seq > 0 && seq < lastStatusSeq) {
    if (forceTasks && result) {
      applyTaskEventsFrom(result, { forceTasks, feedbackSource })
      topbar()
      updateTaskManualSyncBar()
      updateSettingsSyncSection()
    }
    return
  }
  if (seq > lastStatusSeq) lastStatusSeq = seq

  result = data
  applyTaskEventsFrom(data, { forceTasks, feedbackSource })
  deferredMapUpdate = lightbox.open
  if (!deferredMapUpdate) renderStatus(data)
}

// Keep the gallery's viewport stable and apply just the newest scan on close.
lightbox.addEventListener('close', () => {
  if (!deferredMapUpdate || lightbox.open || syncFrozen || !result) return
  deferredMapUpdate = false
  renderStatus(result)
})

function renderStatus(data) {
  applyRaid(data)
  topbar()
  updateShotDialog()
  updateTaskManualSyncBar()
  updateSettingsSyncSection()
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
      if (res?.code === 'UPDATE_CANCELLED') {
        taskCatalogNotice = { text: '已取消更新，保留当前任务资料。', cls: 'muted' }
      } else if (res?.code === 'RESET_SUPERSEDED') {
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
      text: '任务资料已更新 · ' + taskCatalogSummaryText(),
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

async function sync() {
  if (syncFrozen) return
  const id = ++requestId
  try {
    const envelope = await bridge.getStatus()
    if (syncFrozen || id !== requestId) return
    applyStatus(envelope)
  } catch (err) {
    if (id !== requestId) return
    result = null
    console.warn('同步暂不可用', err)
    topbar()
    updateShotDialog()
  }
}
initialized = true
setMap(key, false)
topbar()
if (boot?.prefs?.firstRun && !desktopPrefs.quickStartSeen && !boot.state && !boot.corruptBackup && !boot.readError) {
  quickStart('maps')
  void bridge.updatePrefs({ quickStartSeen: true }).catch(() => toast('未能保存引导设置。'))
}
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
  mapCanvas.drawContours()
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
