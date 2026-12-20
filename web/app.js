import { locations } from './landmarks.js'
import { setProgress } from './supplies.js'
import { stockView } from './stock-view.js'
import { referenceView } from './reference-view.js'
import { folderControls } from './folder-controls.js'
import {
  geometry,
  mapKey,
  parseShotDetail,
  headingFromQuaternion,
  bearingLabel,
  matchFloor,
  statusOf,
  mergeLog,
  localStamp,
} from './core.js'

const $ = (id) => document.getElementById(id)
const json = async (p) => {
  const r = await fetch(p)
  if (!r.ok) throw Error(p)
  return r.json()
}
const [maps, tasks, icons, items, previews] = await Promise.all(
  ['maps.json', 'tasks.json', 'icons.json', 'items.json', 'previews.json'].map(json),
)
const byId = new Map(tasks.map((t) => [t.id, t]))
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
const btn = (a, body, c = '', label = '') =>
  '<button data-act="' +
  esc(a) +
  '" class="' +
  c +
  '" ' +
  (label ? 'aria-label="' + esc(label) + '" title="' + esc(label) + '"' : '') +
  '>' +
  body +
  '</button>'
const tool = (a, i, l, c = '') => btn(a, icon(i, 19), 'square ' + c, l)
const storeKey = 'eft.pve.v1'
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
let state = Object.assign(defaults(), JSON.parse(localStorage.getItem(storeKey) || '{}'))
state.locate = Object.assign(defaultLocate(), state.locate)
delete state.learned
function save() {
  localStorage.setItem(storeKey, JSON.stringify(state))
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
const checked = (t, g) => (status(t.id) === 'done' ? g.n : state.manual[t.id]?.ticks?.[g.id] || 0)
const count = (t) => t.goals.filter((g) => checked(t, g) >= g.n).length
const grid = $('map'),
  dlg = $('dialog')
let key = Object.hasOwn(locations, state.map) ? state.map : 'ground-zero',
  tab = 'exits',
  side = 'pmc',
  floor = 0
let focusExit = -1,
  position = null,
  trail = [],
  trailCutoff = 0,
  trailMode = '',
  region = null,
  view = null,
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
const folders = folderControls({ $, btn, icon, esc, sync })
const reference = referenceView({
  $,
  json,
  esc,
  btn,
  icon,
  modal,
  tasks,
  items,
  previews,
  status,
  statusNames,
  save,
  state: () => state,
  openTask(id) {
    returnTo = 'market'
    detail(id)
  },
})
const stock = stockView({
  $,
  esc,
  btn,
  icon,
  modal,
  tasks,
  state: () => state,
  items,
  previews,
  refresh,
  openPrice(id) {
    reference.show('market', { id, back: () => stock.show(true) })
  },
  openTask(id) {
    returnTo = 'stock'
    detail(id)
  },
})
const onMap = (t) => t.maps.includes(key)
const visibleGoals = () =>
  allTasks()
    .filter((t) => pinned(t) || status(t.id) === 'active')
    .filter((t) => status(t.id) !== 'done')
const floorNames = {
  Ground_Level: '地面层',
  Ground_Floor: '地面层',
  First_Floor: '一层',
  Second_Floor: '二层',
  Third_Floor: '三层',
  Fourth_Floor: '四层',
  Fifth_Floor: '五层',
  Basement: '地下室',
  Bunkers: '地堡层',
  Underground_Level: '地下层',
  lab: '一层',
  'lab-2': '二层',
  'lab-b': '技术层',
  maze: '迷宫',
  helipad: '停机坪层',
}
Object.assign(floorNames, {
  deck00: '自动控制室',
  deck01: '下层机舱',
  deck02: '上层机舱',
  deck03: '下层燃油泵',
  deck04: '燃油泵',
  deck05: '仓储与安保',
  deck06: '医务室',
  deck08: '健身房与餐厅',
  deck09: '下层住舱',
  deck10: '中层住舱',
  deck11: '上层住舱',
  deck12: '军官甲板',
  deck13: '封锁楼梯',
  deck14: '驾驶台',
  deck15: '驾驶台顶层',
})
const floors = () => [current().ground, ...current().layers].filter(Boolean)
const exitName = (e) =>
  e.name
    .replace('Nakatani地下室楼梯', 'Nakatani 地下室楼梯')
    .replace('（合作撤离点）', '')
    .replace('（载具撤离点）', '')
    .replace('（信号弹）', '')
maps.terminal.exits.push({
  en: 'Story evacuation',
  name: '剧情撤离船（示意）',
  side: 'pmc',
  at: [-340, 335],
  note: '仅为剧情方向示意，须先完成对应剧情、门禁与排水步骤。以任务提示为准。',
})
function toast(t) {
  $('toast').hidden = false
  $('toast').textContent = t
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3600)
}
function modal(title, html, cls = '', scope = '') {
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
    nav('stock', 'backpack', '留物清单', '留物') +
    nav('market', 'coins', '物品价值', '估价') +
    nav('hideout', 'wrench', '藏身处', '藏身处') +
    nav('equipment', 'shield', '弹药与护甲', '装备')
  $('settings').innerHTML = icon('settings', 20)
  $('status').innerHTML =
    '<i class="led ' +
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
  $('tabs').innerHTML = [
    ['exits', 'log-out', '撤离点'],
    ['goals', 'flag', '本局任务'],
    ['stock', 'backpack', '留物清单'],
  ]
    .map(([k, i, s]) => btn('tab:' + k, icon(i, 16) + s, tab === k ? 'active' : ''))
    .join('')
  const panel = $('panel'),
    act = $('action')
  act.innerHTML = ''
  if (tab === 'stock') {
    stock.compact(panel, act)
  } else if (tab === 'exits') {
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
    panel.innerHTML =
      '<div class="eyeline"><span>已固定与本图进行中</span><span>' +
      local.length +
      ' 项</span></div>' +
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
  return (locations[k] || []).map((entry, index) => {
    const [x, z, name, meta] = entry
    const m = meta && typeof meta === 'object' ? meta : {}
    return {
      index,
      at: [x, z],
      name,
      en: m.en || '',
      tier: m.tier || 1,
      floors: Array.isArray(m.floors) && m.floors.length ? m.floors : null,
      alias: Array.isArray(m.alias) ? m.alias : [],
      note: m.note || '',
    }
  })
}
function floorLabelList(ids) {
  return ids ? ids.map((f) => floorNames[f] || f).join(' / ') : ''
}
function activeBearing(pos = position) {
  return pos?.heading && state.locate.heading ? bearingLabel(pos.heading.bearing) : null
}
function selfPositionSvg(pos) {
  const showHeading = Boolean(pos?.heading && state.locate.heading)
  if (showHeading) {
    const deg = pos.heading.screenDeg.toFixed(1)
    return (
      '<svg class="you-svg" aria-hidden="true" width="48" height="48" viewBox="0 0 48 48">' +
      '<circle cx="24" cy="24" r="14.5" fill="#38a2ff2b"/>' +
      '<g transform="rotate(' +
      deg +
      ' 24 24)">' +
      '<path d="M24 2.2 L30.2 12.2 L24 9.8 L17.8 12.2 Z" fill="#ffffff" stroke="#154770" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<path d="M24 4.2 L28.2 10.9 L24 9.2 L19.8 10.9 Z" fill="#68cbff"/>' +
      '</g>' +
      '<circle cx="24" cy="24" r="7.4" fill="#2c91f2" stroke="#ffffff" stroke-width="2.4"/>' +
      '<circle cx="24" cy="24" r="2.4" fill="#ffffff"/>' +
      '</svg>'
    )
  }
  return (
    '<svg class="you-svg" aria-hidden="true" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle class="you-pulse" cx="20" cy="20" r="9"/>' +
    '<circle cx="20" cy="20" r="13" fill="#38a2ff30"/>' +
    '<circle cx="20" cy="20" r="7.4" fill="#2c91f2" stroke="#ffffff" stroke-width="2.4"/>' +
    '<circle cx="20" cy="20" r="2.4" fill="#ffffff"/>' +
    '</svg>'
  )
}
const selfLegendSvg =
  '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.8" fill="#38a2ff38"/><circle cx="8" cy="8" r="4.2" fill="#2c91f2" stroke="#ffffff" stroke-width="1.6"/></svg>'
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
    '</div>' +
    '<div class="compass" style="--angle:' +
    region.north +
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
    selfLegendSvg +
    '我的位置</span><span class="green">' +
    icon('log-out', 16) +
    '撤离点</span><span class="orange">' +
    icon('flag', 15) +
    '任务</span><span class="red">' +
    icon('triangle-alert', 16) +
    '危险区</span>'
}

let renderId = 0,
  imageUrl
async function drawBase() {
  const m = current(),
    seq = ++renderId
  const image = new Image()
  image.alt = m.name + ' · ' + floorNames[floors()[floor]]
  image.draggable = false
  if (m.ground) {
    const raw = await (await fetch('maps/' + key + '.svg')).text()
    if (seq !== renderId) return
    const doc = new DOMParser().parseFromString(raw, 'image/svg+xml'),
      svg = doc.documentElement
    const style = doc.createElementNS(svg.namespaceURI, 'style')
    const hide = m.layers
      .filter((s) => s !== floors()[floor])
      .map((s) => '#' + s + '{display:none!important}')
      .join('')
    style.textContent =
      hide +
      (floor ? '#' + m.ground + ', [data-keep-with-group]{opacity:.33}' : '') +
      '.cement{fill:#68736e}.tarmac{fill:#48534f}.land{fill:#384e44}.trees{fill:#293e36}.building{fill:#182421;stroke:#87948a;stroke-width:.65}.floor{fill:#49544f}.locked{fill:#2c3735}.rock{fill:#8e8b76}.water{fill:#263f4b}.gravel{fill:#847052}.road_tarmac{stroke:#79817a}.danger{fill:#d75e48;stroke:#de7159;fill-opacity:.3}.stairs{fill:#b18e45}.powerline{stroke:#978953}.fence{stroke:#a7afa3}.map_border{stroke:#18201d}' +
      (!state.layers.danger ? '.danger,#Danger,#Mines{display:none!important}' : '')
    svg.append(style)
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    svg.setAttribute('preserveAspectRatio', 'none')
    if (imageUrl) URL.revokeObjectURL(imageUrl)
    imageUrl = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
    )
    image.src = imageUrl
  } else image.src = 'maps/' + floors()[floor] + '.webp'
  $('base').replaceChildren(image)
  image.className = region.turn ? 'turn' : ''
}
function contours() {
  const canvas = $('terrain'),
    w = (canvas.width = grid.clientWidth),
    h = (canvas.height = grid.clientHeight)
  const ctx = canvas.getContext('2d')
  const height = (x, y) =>
    Math.sin(x / 107 + y / 168) * 52 +
    Math.cos(y / 81 - x / 170) * 26 +
    Math.sin(x / 46 + Math.cos(y / 33)) * 5 +
    Math.cos(y / 41 + x / 56) * 7 +
    Math.sin(x / 17 - y / 23) * 1.4
  ctx.strokeStyle = '#acbdae16'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  const s = 8
  for (let y = 0; y < h; y += s)
    for (let x = 0; x < w; x += s) {
      const p = [
          [x, y],
          [x + s, y],
          [x + s, y + s],
          [x, y + s],
        ],
        v = p.map((t) => height(...t))
      for (let l = Math.ceil(Math.min(...v) / 6) * 6; l <= Math.max(...v); l += 6) {
        let first = true
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4
          if (v[i] < l === v[j] < l) continue
          const t = (l - v[i]) / (v[j] - v[i])
          ctx[first ? 'moveTo' : 'lineTo'](
            p[i][0] + t * (p[j][0] - p[i][0]),
            p[i][1] + t * (p[j][1] - p[i][1]),
          )
          first = !first
        }
      }
    }
  ctx.stroke()
}
function fit() {
  const { w, h } = region
  const width = grid.clientWidth,
    height = grid.clientHeight
  const ratio = key === 'icebreaker' ? 0.96 : key === 'the-lab' ? 1.05 : 0.92
  const s = Math.max(0.1, Math.min((width - 30) / w, (height - 54) / h) * ratio)
  view = { x: (width - s * w) / 2, y: (height - s * h) / 2, s, initial: s }
  paint()
}
function screen(p) {
  const [x, y] = region.point(p)
  return [view.x + x * view.s, view.y + y * view.s]
}
function zoom(rate, x = grid.clientWidth / 2, y = grid.clientHeight / 2) {
  const r = Math.max(view.initial * 0.55, Math.min(view.initial * 9, view.s * rate)) / view.s
  view.x = x - (x - view.x) * r
  view.y = y - (y - view.y) * r
  view.s *= r
  hideBubble()
  paint()
}
function center(p, amount = 1.55) {
  const [a, b] = region.point(p)
  view.s = Math.max(view.s, view.initial * amount)
  view.x = grid.clientWidth / 2 - a * view.s
  view.y = grid.clientHeight / 2 - b * view.s
  paint()
}
const pointList = (ps) => ps.map((p) => region.point(p).join(',')).join(' ')
function labelHalfSize(text, tier) {
  let units = 0
  for (const ch of text) units += ch.charCodeAt(0) > 255 ? 1 : 0.62
  const font = tier === 1 ? 13 : tier === 2 ? 11.5 : 11
  return [Math.max(18, (units * font) / 2 + 5), tier === 1 ? 10 : 8.5]
}
let marks = []
function paint() {
  if (!view) return
  const { s, x, y } = view,
    { w, h } = region
  const m = current(),
    field = $('field')
  field.style.cssText =
    'width:' +
    w * s +
    'px;height:' +
    h * s +
    'px;transform:translate(' +
    x +
    'px,' +
    y +
    'px);--iw:' +
    h * s +
    'px;--ih:' +
    w * s +
    'px'
  const lines = $('lines')
  lines.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  let svg =
    '<defs><pattern id="stripes" patternUnits="userSpaceOnUse" width="' +
    8 / s +
    '" height="' +
    8 / s +
    '" patternTransform="rotate(40)"><path d="M0 0V' +
    8 / s +
    '" stroke="#fa7858" stroke-width="' +
    3 / s +
    '"/></pattern></defs>'
  if (state.layers.danger)
    for (const [, p] of m.hazards) {
      svg +=
        '<polygon points="' +
        pointList(p) +
        '" fill="url(#stripes)" opacity=".5" stroke="#f77157" stroke-width="' +
        1.25 / s +
        '"/>'
    }
  if (state.locate.trail && trail.length > 1) {
    const pts = trail.map((t) => region.point(t.at))
    const segCount = pts.length - 1
    for (let i = 1; i < pts.length; i++) {
      const ratio = i / segCount
      const opacity = (0.28 + 0.64 * ratio).toFixed(2)
      const strokeW = ((1.7 + 1.1 * ratio) / s).toFixed(3)
      const dash = (6 / s).toFixed(3) + ' ' + (4 / s).toFixed(3)
      const [x1, y1] = pts[i - 1],
        [x2, y2] = pts[i]
      svg +=
        '<line class="trail-seg" x1="' +
        x1 +
        '" y1="' +
        y1 +
        '" x2="' +
        x2 +
        '" y2="' +
        y2 +
        '" stroke="#5cb8ff" stroke-opacity="' +
        opacity +
        '" stroke-width="' +
        strokeW +
        '" stroke-dasharray="' +
        dash +
        '" stroke-linecap="round"/>'
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const ratio = (i + 1) / pts.length
      const opacity = (0.32 + 0.56 * ratio).toFixed(2)
      const [px, py] = pts[i]
      svg +=
        '<circle class="trail-dot" cx="' +
        px +
        '" cy="' +
        py +
        '" r="' +
        (3.6 / s).toFixed(3) +
        '" fill="#5cb8ff" fill-opacity="' +
        opacity +
        '" stroke="#0e1921" stroke-opacity="' +
        opacity +
        '" stroke-width="' +
        (1.3 / s).toFixed(3) +
        '"/>'
    }
  }
  lines.innerHTML = svg
  marks = []
  const occupied = []
  const collides = (cx, cy, hw, hh) =>
    occupied.some(([u, v, ow, oh]) => Math.abs(u - cx) < ow + hw && Math.abs(v - cy) < oh + hh)
  function pushMark({ at, a, b, body, action, cls, title, sub = '', info = '', attrs = '' }) {
    const style = 'left:' + a + 'px;top:' + b + 'px'
    const id = marks.length
    marks.push({
      at,
      action,
      title,
      sub,
      info,
      a,
      b,
      html:
        '<button class="marker ' +
        cls +
        '" style="' +
        style +
        '" data-mark="' +
        id +
        '"' +
        attrs +
        ' title="' +
        esc(title) +
        '" aria-label="' +
        esc(title) +
        '">' +
        body +
        '</button>',
    })
  }
  function markIcon(at, body, action, cls, title, info, extra = {}) {
    const [a, b] = screen(at)
    if (a < -60 || a > grid.clientWidth + 60 || b < -50 || b > grid.clientHeight + 50) return
    occupied.push([a, b, extra.hw || 15, extra.hh || 15])
    pushMark({ at, a, b, body, action, cls, title, sub: extra.sub || '', info, attrs: extra.attrs || '' })
  }
  if (position) {
    const bearing = activeBearing()
    const hasHeading = Boolean(bearing)
    const desc = bearing ? position.desc + ' · 朝向 ' + bearing.text : position.desc
    const sub = hasHeading
      ? '截图视角朝向 · ' + bearing.text
      : position.automatic || position.xyz
        ? '截图坐标（无朝向数据）'
        : '手选参考位置'
    const attrs =
      ' data-mode="' +
      (hasHeading ? 'heading' : 'dot') +
      '"' +
      (hasHeading ? ' data-angle="' + Math.round(position.heading.screenDeg) + '"' : '')
    markIcon(position.at, selfPositionSvg(position), 'position', 'you ' + (hasHeading ? 'directed' : 'pulse'), position.name, desc, {
      hw: 18,
      hh: 18,
      sub,
      attrs,
    })
  }
  const target = focusExit
  const seen = [],
    visibleExits = []
  if (state.layers.exits || target >= 0)
    m.exits
      .map((e, i) => [e, i])
      .sort((a, b) => Number(b[1] === target) - Number(a[1] === target))
      .forEach(([e, i]) => {
        if (i !== target && (!state.layers.exits || (e.side !== 'shared' && e.side !== side))) return
        const [a, b] = screen(e.at)
        if (a < -60 || a > grid.clientWidth + 60 || b < -50 || b > grid.clientHeight + 50) return
        if (i !== target && seen.some((pt) => Math.hypot(a - pt[0], b - pt[1]) < 25)) return
        seen.push([a, b])
        const selected = i === target
        const special = /车|合作|信号弹|秘密|钥匙|冰镐|背包|绿色|电梯|开关|闸|警报|列车|剧情|暗号/.test(
          e.note,
        )
        let text = exitName(e)
        if (text.length > 15) text = text.replace('地下室楼梯', '地下室')
        const half = 8 + text.length * 5.8
        const align = a < 95 ? 'L' : a > grid.clientWidth - 110 ? 'R' : ''
        const alignCls = align ? 'align' + align + ' ' : ''
        const labelX = align === 'L' ? a - 14 + half : align === 'R' ? a + 14 - half : a
        occupied.push([a, b, selected ? 18 : 14, selected ? 18 : 14])
        const entry = { e, i, a, b, selected, special, text, half, alignCls, labelX }
        if (selected) {
          const above = b > grid.clientHeight - 90 || b < grid.clientHeight * 0.45
          const labelY = b + (above ? -34 : 34)
          occupied.push([labelX, labelY, half, 12])
          pushMark({
            at: e.at,
            a,
            b,
            body: icon('log-out', 19) + '<span>' + esc(text) + '</span>',
            action: 'exit:' + i,
            cls:
              'extract destination ' +
              (special ? 'special ' : '') +
              (above ? 'above ' : '') +
              alignCls,
            title: e.name,
            sub: e.en,
            info: e.note,
          })
        } else {
          visibleExits.push(entry)
        }
      })
  if (state.layers.tasks)
    for (const t of visibleGoals())
      for (const g of t.goals) {
        if (checked(t, g) >= g.n) continue
        g.points.forEach(([k, a, b, alt]) => {
          if (k === key)
            markIcon(
              [a, b],
              icon('flag', 15),
              'detail:' + t.id,
              'quest',
              t.name,
              g.name + ' · 高度 ' + alt + ' m',
              { hw: 14, hh: 14 },
            )
        })
      }
  if (state.layers.switches)
    for (const [name, at] of m.switches)
      markIcon(at, icon('settings-2', 15), '', 'switch', name, '对照所在楼层找到开关。', { hw: 14, hh: 14 })

  const curFloor = floors()[floor]
  const zoomRatio = s / view.initial
  const floorLandmarks = state.layers.labels
    ? mapLandmarks(key).filter((l) => !l.floors || l.floors.includes(curFloor))
    : []
  const placeLandmark = (l, offsets) => {
    const [a, b] = screen(l.at)
    if (a < -60 || a > grid.clientWidth + 60 || b < -50 || b > grid.clientHeight + 50) return
    const [hw, hh] = labelHalfSize(l.name, l.tier)
    for (const dy of offsets) {
      const py = b + dy
      if (py < 12 || py > grid.clientHeight - 12) continue
      if (collides(a, py, hw, hh)) continue
      occupied.push([a, py, hw, hh])
      const floorHint = l.floors ? floorLabelList(l.floors) : ''
      const subParts = [l.en, floorHint].filter(Boolean)
      const info = l.note ? l.note + ' · 可将这里标为当前位置。' : '将这里标为你的当前位置。'
      pushMark({
        at: l.at,
        a,
        b: py,
        body: esc(l.name),
        action: 'land:' + l.index,
        cls: 'label tier-' + l.tier,
        title: l.name,
        sub: subParts.join(' · '),
        info,
        attrs: ' data-tier="' + l.tier + '"',
      })
      return
    }
  }
  // 1. Place Tier-1 primary buildings BEFORE non-selected extract text pills so key buildings stay visible.
  for (const l of floorLandmarks) {
    if (l.tier === 1) placeLandmark(l, [0, -18, 18, -32, 32])
  }
  // 2. Place non-selected extract markers & labels, flipping above/below to dodge Tier-1 building names.
  for (const { e, i, a, b, special, text, half, alignCls, labelX } of visibleExits) {
    const preferAbove = b > grid.clientHeight - 90
    const order = preferAbove ? [true, false] : [false, true]
    let above = preferAbove,
      hide = true
    for (const tryAbove of order) {
      const labelY = b + (tryAbove ? -30 : 30)
      if (labelY < 16 || labelY > grid.clientHeight - 16) continue
      if (!collides(labelX, labelY, half, 11)) {
        above = tryAbove
        hide = false
        occupied.push([labelX, labelY, half, 11])
        break
      }
    }
    pushMark({
      at: e.at,
      a,
      b,
      body: icon('log-out', 16) + '<span>' + esc(text) + '</span>',
      action: 'exit:' + i,
      cls:
        'extract ' +
        (special ? 'special ' : '') +
        (hide ? 'compact ' : '') +
        (above ? 'above ' : '') +
        alignCls,
      title: e.name,
      sub: e.en,
      info: e.note,
    })
  }
  // 3. Progressively reveal Tier-2 secondary buildings/shops/rooms and Tier-3 streets as the player zooms in.
  const isIndoorLayer = floor > 0 || key === 'the-lab' || key === 'factory'
  const showTier2 = zoomRatio >= (isIndoorLayer ? 0.98 : 1.15)
  const showTier3 = zoomRatio >= 1.15
  if (showTier2) {
    for (const l of floorLandmarks) {
      if (l.tier === 2) placeLandmark(l, [0, -15, 15])
    }
  }
  if (showTier3) {
    for (const l of floorLandmarks) {
      if (l.tier === 3) placeLandmark(l, [0])
    }
  }
  $('markers').innerHTML = marks.map((o) => o.html).join('')
  const scale = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].filter((n) => s * n < 100).at(-1) || 1
  $('scale').innerHTML = '<i style="width:' + s * scale + 'px"></i>' + scale + ' m'
}
function hideBubble() {
  $('bubble').hidden = true
}
function showBubble(o) {
  const box = $('bubble')
  box.hidden = false
  const [x, y] = screen(o.at)
  const act = o.action.split(':')[0]
  const call = { detail: '查看任务', exit: '查看撤离点', land: '标记我在这里', position: '重新定位' }[act]
  box.innerHTML =
    '<strong>' +
    esc(o.title) +
    '</strong>' +
    (o.sub ? '<small class="bubble-sub">' + esc(o.sub) + '</small>' : '') +
    tool('hide', 'x', '关闭') +
    '<p>' +
    esc(o.info) +
    '</p>' +
    (call ? btn(o.action, call + ' ' + icon('arrow-right', 14), 'textlink') : '')
  box.style.left =
    Math.max(8, Math.min(grid.clientWidth - box.offsetWidth - 8, x - box.offsetWidth / 2)) + 'px'
  box.style.top =
    Math.max(
      8,
      Math.min(
        grid.clientHeight - box.offsetHeight - 10,
        y > box.offsetHeight + 42 ? y - box.offsetHeight - 26 : y + 28,
      ),
    ) + 'px'
}
function inMap(at) {
  const [a, b] = region.point(at)
  return a >= 0 && b >= 0 && a <= region.w && b <= region.h
}
function setMap(k) {
  key = k
  state.map = k
  save()
  floor = 0
  position = null
  trail = []
  trailCutoff = 0
  trailMode = ''
  focusExit = -1
  side = 'pmc'
  region = geometry(k, current())
  if (dlg.open && dlg.dataset.scope === 'map') dlg.close()
  hideBubble()
  drawBase()
  mapTools()
  left()
  fit()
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
      drawBase()
      switchedFloor = '已切至「' + (floorNames[floors()[floor]] || floors()[floor]) + '」'
    }
  }
  if (!fromBatch) pushTrail(at)
  const heading = q ? headingFromQuaternion(region, q) : null
  const xyz = 'X ' + x + '   Y ' + y + '   Z ' + z
  return setPosition(at, '截图位置', source + ' · ' + xyz, xyz, automatic, heading, 1.35, switchedFloor)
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
  if (!result) return '暂未连接本机服务'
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
    '<p>进战局后按游戏内的「截图」键，向导每 5 秒读取一次文件名。蓝点标记拍照位置，含视角数据时指向当前朝向，移动后再截一张可更新轨迹。</p>' +
      '<div class="shot-info"><div class="shot-title">' +
      icon('locate-fixed') +
      '<strong id="shotStatus" role="status"></strong></div><div id="shotFolders"></div></div>' +
      folders.html +
      '<p class="muted">选择游戏原图所在的文件夹。普通 ShareX 截图通常没有坐标，向导也会检查游戏默认目录。</p>' +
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
      '</div><div class="filters" id="filters"></div><div id="taskrows"></div>',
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
function detail(id, keep = false) {
  const t = task(id)
  if (!t) return
  expanded = id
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
      '</select></div>' +
      '<p class="muted">' +
      (state.manual[id]?.status
        ? '手动标记'
        : stamp
          ? '来自 PvE 日志 · ' + stamp.slice(0, 16)
          : '未找到接取记录') +
      '。小目标手动记录，交付后再标为完成。</p>' +
      '<h3>任务目标　' +
      count(t) +
      ' / ' +
      t.goals.length +
      '</h3>' +
      t.goals
        .map((g, i) => {
          const val = checked(t, g),
            full = val >= g.n
          const dots = [...new Set(g.points.map((a) => a[0]))]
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
            ) +
            (g.n > 1
              ? '<div class="counter">' +
                tool('change:' + i + ':-1', 'minus', '减少') +
                '<span>' +
                val +
                ' / ' +
                g.n +
                '</span>' +
                tool('change:' + i + ':1', 'plus', '增加') +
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
                ),
              )
              .join('') +
            '</div>'
          )
        })
        .join('') +
      (t.goals.length ? '' : '<p class="muted">此任务暂时没有小目标，可在笔记里补充。</p>') +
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
        returnTo === 'panel'
          ? '回到地图'
          : returnTo === 'stock'
            ? '返回留物清单'
            : returnTo === 'market'
              ? '返回物品价值'
              : '返回列表',
        'secondary',
      ) +
      btn('complete', st === 'done' ? '改回进行中' : '已交付，标为完成', 'primary') +
      '</div>' +
      (t.custom ? btn('removetask', '删除自建任务', 'textlink red') : ''),
  )
  $('note').oninput = (e) => {
    manual(id).note = e.target.value
    save()
  }
  $('taskstate').onchange = (e) => setStatus(id, e.target.value)
  $('inside').scrollTop = old || 0
}
function refresh() {
  save()
  left()
  paint()
  topbar()
}
function setStatus(id, st) {
  const entry = manual(id)
  entry.status = st
  entry.at = localStamp()
  if (st === 'done') state.pins = state.pins.filter((i) => i !== id)
  refresh()
  detail(id, true)
}
function tick(i, delta) {
  const t = task(expanded),
    g = t.goals[i],
    m = manual(t.id)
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
function settings() {
  const last = result?.raid
  modal(
    '同步与设置',
    '<h3>本机 PvE 日志</h3><div class="tip">' +
      icon('database') +
      '<span>' +
      (result
        ? (result.logsFound
            ? '已找到日志目录，含 ' + result.count + ' 组 PvE 记录。'
            : '没有找到游戏日志目录。') +
          (result.unreadable ? ' 有 ' + result.unreadable + ' 组无法读取。' : '')
        : '本机读取服务未连接。') +
      (last
        ? '<br>最近战局　' + esc(maps[mapKey(last.key)]?.name || last.key) + ' · ' + last.stamp.slice(0, 16)
        : '') +
      '<br>' +
      btn('position', '截图文件夹与定位设置 ' + icon('arrow-right', 14), 'textlink') +
      '</span></div>' +
      '<p>每 5 秒检查一次本机文件，按模式和时间识别接取、完成和失败。旧日志可能不完整。手动修正会保留，直到游戏写入更新的任务状态。</p>' +
      btn('follow', icon(state.follow ? 'square-check' : 'square') + '新战局开始时自动切换 PvE 地图', 'row') +
      '<h3>本地进度</h3><p>进度保存在当前浏览器。' +
      (state.since
        ? '只同步 ' + esc(state.since.slice(0, 16)) + ' 后的新记录。'
        : '默认读取所有可用 PvE 历史。') +
      ' 新档建议先导出备份。</p>' +
      '<div class="formactions">' +
      btn('export', icon('download') + '导出备份', 'secondary') +
      btn('import', icon('upload') + '导入备份', 'secondary') +
      '</div><input id="backup" hidden type="file" accept=".json">' +
      btn('reset', '从新档开始记录', 'textlink') +
      '　' +
      btn('credits', '数据来源与说明', 'textlink'),
  )
  $('backup').onchange = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (
        data.format !== 1 ||
        !Array.isArray(data.state.custom) ||
        !Array.isArray(data.state.pins) ||
        !data.state.log ||
        !data.state.manual ||
        !data.state.layers
      )
        throw Error()
      for (const t of data.state.custom) {
        if (
          !/^manual-[a-f0-9-]+$/.test(t.id) ||
          !t.custom ||
          typeof t.name !== 'string' ||
          !Array.isArray(t.goals) ||
          t.goals.some((g) => g.n !== 1 || g.points.length) ||
          !Array.isArray(t.maps) ||
          t.maps.some((k) => !Object.hasOwn(maps, k))
        )
          throw Error()
      }
      for (const id of [...Object.keys(data.state.log), ...Object.keys(data.state.manual)]) {
        if (!/^(?:manual-)?[a-f0-9-]+$/.test(id) || !Object.hasOwn(statusNames, statusOf(data.state, id)))
          throw Error()
      }
      await reference.validate(data.state.hideout)
      if (!confirm('用此备份覆盖当前浏览器进度？')) return
      state = { ...defaults(), ...data.state }
      state.locate = Object.assign(
        defaultLocate(),
        data.state.locate && typeof data.state.locate === 'object'
          ? Object.fromEntries(
              ['heading', 'trail', 'autoFloor']
                .filter((k) => typeof data.state.locate[k] === 'boolean')
                .map((k) => [k, data.state.locate[k]]),
            )
          : {},
      )
      delete state.learned
      save()
      location.reload()
    } catch {
      alert('备份无效，请选择本工具导出的 JSON 文件。')
    }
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
    ['Tarkov.dev · PvE 藏身处升级', 'https://json.tarkov.dev/pve/hideout'],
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
    '<p>非官方中文地图与任务工具。仅供个人非商业使用。地图做了中文标注、配色、转向和楼层显示调整，SVG 衍生图沿用 CC BY-NC-SA 4.0。实验室与迷宫底图来自 Tarkov.dev，破冰船来自 TarkovBOT.eu。</p><p>任务是 PvE 数据快照，未包含全部剧情分支与随机任务。留物清单的数量根据手动记录计算。危险区标注可能不全。每局请以游戏内的出口、条件和倒计时为准。</p>' +
      links
        .map(
          ([name, url]) =>
            '<a class="row" target="_blank" rel="noreferrer" href="' +
            url +
            '">' +
            name +
            icon('external-link', 15) +
            '</a>',
        )
        .join(''),
  )
}

function dispatch(a) {
  const [cmd, id, arg] = a.split(':')
  hideBubble()
  if (cmd.startsWith('stock-')) return stock.action(a)
  if (cmd === 'folder') return folders.action(id)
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
          drawBase()
          switchedFloor = '已切至「' + (floorNames[floors()[floor]] || floors()[floor]) + '」'
        }
      }
      trail = []
      trailMode = ''
      trailCutoff = Math.max(lastShot, result?.shot?.time || 0)
      const labelDesc = l.en ? l.name + ' (' + l.en + ')' : l.name
      setPosition(l.at, '手选位置', labelDesc, '', false, null, l.tier >= 2 ? 1.8 : 1.35, switchedFloor)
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
          '未识别到坐标。请粘贴游戏截图的原文件名，或填写 X, Y, Z。普通 ShareX 截图无法定位。'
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
      drawBase()
      mapTools()
      paint()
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
      else if (returnTo === 'stock') stock.show(true)
      else if (returnTo === 'market') reference.restore()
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
    case 'removetask':
      if (confirm('删除这条自建任务及笔记？')) {
        state.custom = state.custom.filter((t) => t.id !== expanded)
        delete state.manual[expanded]
        state.pins = state.pins.filter((k) => k !== expanded)
        refresh()
        taskList()
      }
      break
    case 'pin':
      state.pins = state.pins.includes(id) ? state.pins.filter((v) => v !== id) : [id, ...state.pins]
      refresh()
      detail(id, true)
      break
    case 'tick':
      tick(+id, 0)
      break
    case 'change':
      tick(+id, +arg)
      break
    case 'complete':
      setStatus(expanded, status(expanded) === 'done' ? 'active' : 'done')
      break
    case 'showgoal': {
      const t = task(expanded),
        g = t.goals[+id],
        points = g.points.filter((p) => p[0] === arg)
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
        info: g.name + ' · 高度 ' + points[0][3] + ' m',
        action: 'detail:' + t.id,
      })
      break
    }
    case 'stock':
      stock.show()
      break
    case 'market':
    case 'hideout':
    case 'equipment':
      reference.show(cmd)
      break
    case 'settings':
      settings()
      break
    case 'follow':
      state.follow = !state.follow
      save()
      settings()
      break
    case 'export': {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify({ format: 1, state })], { type: 'application/json' }),
      )
      link.download = 'Tarkov-PvE-' + localStamp().slice(0, 10) + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 3000)
      break
    }
    case 'import':
      $('backup').click()
      break
    case 'reset':
      if (
        confirm(
          '从现在开始记录？这将清除本浏览器中的进度、笔记和自建任务，并忽略此刻之前的日志。建议先导出备份。',
        )
      ) {
        state = { ...defaults(), since: localStamp() }
        save()
        location.reload()
      }
      break
    case 'credits':
      credits()
      break
  }
}
let drag,
  stopClick = false
grid.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button,#bubble') || e.button !== 0) return
  hideBubble()
  grid.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
  grid.classList.add('dragging')
})
grid.addEventListener('pointermove', (e) => {
  if (!drag) return
  view.x = drag.vx + e.clientX - drag.x
  view.y = drag.vy + e.clientY - drag.y
  stopClick = true
  paint()
})
grid.addEventListener('lostpointercapture', () => {
  drag = null
  grid.classList.remove('dragging')
  setTimeout(() => (stopClick = false), 0)
})
grid.addEventListener(
  'wheel',
  (e) => {
    if (e.target.closest('#bubble')) return
    e.preventDefault()
    const r = grid.getBoundingClientRect()
    zoom(e.deltaY > 0 ? 0.84 : 1.19, e.clientX - r.left, e.clientY - r.top)
  },
  { passive: false },
)
document.addEventListener('click', (e) => {
  if (stopClick) return
  const b = e.target.closest('button')
  if (b?.dataset.act) dispatch(b.dataset.act)
  else if (b?.dataset.mark !== undefined) {
    const mark = marks[+b.dataset.mark]
    if (mark.action.startsWith('exit:') && tab === 'exits') dispatch(mark.action)
    else showBubble(mark)
  } else if (e.target === dlg) {
    const r = dlg.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close()
  }
})
document.addEventListener('keydown', (e) => {
  if (dlg.open) return
  if (e.key === 'Escape') hideBubble()
})
async function sync() {
  clearTimeout(syncTimer)
  const id = ++requestId
  try {
    const data = await json('api/status')
    if (id !== requestId) return
    const newFolder = result && data.shotConfig?.custom !== result.shotConfig?.custom
    if (newFolder || (lastRaid && !data.raid)) {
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
    result = data
    const changed = mergeLog(state, data.tasks)
    if (changed) {
      state.pins = state.pins.filter((id) => status(id) !== 'done')
      refresh()
      if (dlg.open && $('taskrows')) renderRows()
      if (dlg.open && $('stockRows')) stock.render()
      if (dlg.open && $('refList')) reference.sync()
      if (dlg.open && $('taskstate') && document.activeElement !== $('note')) detail(expanded, true)
    }
    const raid = data.raid,
      k = mapKey(raid?.key),
      isFresh = recentRaid(raid)
    if (lastRaid !== raid?.stamp && raid && data.mode === 'pve') {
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
    if (data.shot && data.shot.time > lastShot && key === k && isFresh) {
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
  } catch (err) {
    if (id !== requestId) return
    result = null
    console.warn('同步暂不可用', err)
  }
  topbar()
  updateShotDialog()
  syncTimer = setTimeout(sync, 5000)
}
setMap(key)
topbar()
new ResizeObserver(() => {
  contours()
  fit()
  hideBubble()
}).observe(grid)
sync()
