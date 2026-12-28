import { bearingLabel, geometry, withinMap } from './core.js'

export const FLOOR_NAMES = Object.freeze({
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

export const SELF_LEGEND_SVG =
  '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.8" fill="#38a2ff38"/><circle cx="8" cy="8" r="4.2" fill="#2c91f2" stroke="#ffffff" stroke-width="1.6"/></svg>'

const SPECIAL_EXIT_RE = /车|合作|信号弹|秘密|钥匙|冰镐|背包|绿色|电梯|开关|闸|警报|列车|剧情|暗号/
const SCALE_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500]
const BASE_SVG_CSS =
  '.cement{fill:#68736e}.tarmac{fill:#48534f}.land{fill:#384e44}.trees{fill:#293e36}.building{fill:#182421;stroke:#87948a;stroke-width:.65}.floor{fill:#49544f}.locked{fill:#2c3735}.rock{fill:#8e8b76}.water{fill:#263f4b}.gravel{fill:#847052}.road_tarmac{stroke:#79817a}.danger{fill:#d75e48;stroke:#de7159;fill-opacity:.3}.stairs{fill:#b18e45}.powerline{stroke:#978953}.fence{stroke:#a7afa3}.map_border{stroke:#18201d}'

export function ensureTerminalStoryExit(maps) {
  const exits = maps?.terminal?.exits
  if (!Array.isArray(exits)) return
  if (exits.some((e) => e?.en === 'Story evacuation')) return
  exits.push({
    en: 'Story evacuation',
    name: '剧情撤离船（示意）',
    side: 'pmc',
    at: [-340, 335],
    note: '仅为剧情方向示意，须先完成对应剧情、门禁与排水步骤。以任务提示为准。',
  })
}

export function getMapFloors(mapData) {
  if (!mapData) return []
  return [mapData.ground, ...(Array.isArray(mapData.layers) ? mapData.layers : [])].filter(Boolean)
}

export function floorLabel(id) {
  return FLOOR_NAMES[id] || id || ''
}

export function floorLabelList(ids) {
  return Array.isArray(ids) && ids.length ? ids.map((f) => floorLabel(f)).join(' / ') : ''
}

export function exitDisplayName(exit) {
  return String(exit?.name || '')
    .replace('Nakatani地下室楼梯', 'Nakatani 地下室楼梯')
    .replace('（合作撤离点）', '')
    .replace('（载具撤离点）', '')
    .replace('（信号弹）', '')
}

export function getMapLandmarks(locations, mapKey) {
  return (locations?.[mapKey] || []).map((entry, index) => {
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

export function goalInfo(goal, alt) {
  return (goal?.name || '') + (Number.isFinite(alt) ? ' · 高度 ' + alt + ' m' : '')
}

export function selfPositionSvg(pos, showHeading = true) {
  const directed = Boolean(pos?.heading && showHeading)
  if (directed) {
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

export function labelHalfSize(text, tier, compact = false) {
  let units = 0
  for (const ch of String(text || '')) units += ch.charCodeAt(0) > 255 ? 1 : 0.62
  const font = compact
    ? tier === 1
      ? 11
      : tier === 2
        ? 10
        : 9.5
    : tier === 1
      ? 13
      : tier === 2
        ? 11.5
        : 11
  return [Math.max(compact ? 14 : 18, (units * font) / 2 + 5), tier === 1 ? (compact ? 8.5 : 10) : 8]
}

export function computeFitView({ region, key, width, height, compact = false }) {
  const { w, h } = region
  const ratio = key === 'icebreaker' ? 0.96 : key === 'the-lab' ? 1.05 : compact ? 0.95 : 0.92
  const padX = compact ? 12 : 30
  const padY = compact ? 16 : 54
  const availW = Math.max(40, width - padX)
  const availH = Math.max(40, height - padY)
  const s = Math.max(0.08, Math.min(availW / w, availH / h) * ratio)
  return { x: (width - s * w) / 2, y: (height - s * h) / 2, s, initial: s }
}

export function computeZoomView(view, rate, cx, cy) {
  const r = Math.max(view.initial * 0.55, Math.min(view.initial * 9, view.s * rate)) / view.s
  return {
    ...view,
    x: cx - (cx - view.x) * r,
    y: cy - (cy - view.y) * r,
    s: view.s * r,
  }
}

export function computeMarkerScale(zoomRatio, compact = false) {
  const ratio = Number.isFinite(zoomRatio) && zoomRatio > 0 ? zoomRatio : 1
  const min = compact ? 0.65 : 0.68
  const max = compact ? 1.65 : 1.85
  const raw = Math.pow(ratio, 0.48)
  return Math.round(Math.max(min, Math.min(max, raw)) * 1000) / 1000
}

export function computeLabelScale(zoomRatio, compact = false) {
  const ratio = Number.isFinite(zoomRatio) && zoomRatio > 0 ? zoomRatio : 1
  const max = compact ? 1.25 : 1.32
  const raw = Math.pow(ratio, 0.25)
  return Math.round(Math.max(0.78, Math.min(max, raw)) * 1000) / 1000
}

export function drawContours(canvas, width, height) {
  if (!canvas || width <= 0 || height <= 0) return
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const sampleHeight = (x, y) =>
    Math.sin(x / 107 + y / 168) * 52 +
    Math.cos(y / 81 - x / 170) * 26 +
    Math.sin(x / 46 + Math.cos(y / 33)) * 5 +
    Math.cos(y / 41 + x / 56) * 7 +
    Math.sin(x / 17 - y / 23) * 1.4
  ctx.strokeStyle = '#acbdae16'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  const step = 8
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const corners = [
        [x, y],
        [x + step, y],
        [x + step, y + step],
        [x, y + step],
      ]
      const values = corners.map((pt) => sampleHeight(pt[0], pt[1]))
      const lo = Math.ceil(Math.min(...values) / 6) * 6
      const hi = Math.max(...values)
      for (let level = lo; level <= hi; level += 6) {
        let first = true
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4
          if (values[i] < level === values[j] < level) continue
          const t = (level - values[i]) / (values[j] - values[i])
          const px = corners[i][0] + t * (corners[j][0] - corners[i][0])
          const py = corners[i][1] + t * (corners[j][1] - corners[i][1])
          if (first) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
          first = false
        }
      }
    }
  }
  ctx.stroke()
}

export function createMapCanvas({
  container,
  terrainCanvas = null,
  fieldEl,
  baseEl,
  linesEl,
  markersEl,
  scaleEl = null,
  maps,
  locations,
  icon,
  esc,
  compact = false,
  interactiveMarkers = true,
  onPaint = null,
  matchGuide = null,
  onViewportChange = null,
  ignorePointerSelector = 'button,#bubble',
}) {
  ensureTerminalStoryExit(maps)

  let key = 'ground-zero'
  let floor = 0
  let region = geometry(key, maps[key])
  let view = null
  let marks = []
  let renderId = 0
  let imageUrl = null
  let drag = null
  let stopClick = false
  let lastSnapshot = {
    layers: { labels: true, exits: true, danger: true, tasks: true, switches: false },
    locate: { heading: true, trail: true, autoFloor: true },
    side: 'pmc',
    focusExit: -1,
    position: null,
    trail: [],
    quests: [],
  }

  const currentMap = () => maps[key]
  const floors = () => getMapFloors(currentMap())
  const pointList = (ps) => ps.map((p) => region.point(p).join(',')).join(' ')

  function screen(at) {
    const [x, y] = region.point(at)
    return [view.x + x * view.s, view.y + y * view.s]
  }

  function inMap(at) {
    return withinMap(region, at)
  }

  async function drawBase(dangerVisible = lastSnapshot.layers?.danger !== false) {
    const m = currentMap()
    const floorList = floors()
    const activeFloor = floorList[floor] || floorList[0] || ''
    const seq = ++renderId
    const image = new Image()
    image.alt = m.name + (activeFloor ? ' · ' + floorLabel(activeFloor) : '')
    image.draggable = false
    if (m.ground) {
      const raw = await (await fetch('maps/' + key + '.svg')).text()
      if (seq !== renderId) return
      const doc = new DOMParser().parseFromString(raw, 'image/svg+xml')
      const svg = doc.documentElement
      const style = doc.createElementNS(svg.namespaceURI, 'style')
      const hide = m.layers
        .filter((s) => s !== activeFloor)
        .map((s) => '#' + s + '{display:none!important}')
        .join('')
      style.textContent =
        hide +
        (floor ? '#' + m.ground + ', [data-keep-with-group]{opacity:.33}' : '') +
        BASE_SVG_CSS +
        (!dangerVisible ? '.danger,#Danger,#Mines{display:none!important}' : '')
      svg.append(style)
      svg.setAttribute('width', '100%')
      svg.setAttribute('height', '100%')
      svg.setAttribute('preserveAspectRatio', 'none')
      if (imageUrl) URL.revokeObjectURL(imageUrl)
      imageUrl = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
      )
      image.src = imageUrl
    } else {
      image.src = 'maps/' + activeFloor + '.webp'
    }
    baseEl.replaceChildren(image)
    image.className = region.turn ? 'turn' : ''
  }

  function renderContours() {
    if (!terrainCanvas) return
    drawContours(terrainCanvas, container.clientWidth, container.clientHeight)
  }

  function paint(nextSnapshot) {
    if (nextSnapshot) {
      lastSnapshot = {
        layers: nextSnapshot.layers || lastSnapshot.layers,
        locate: nextSnapshot.locate || lastSnapshot.locate,
        side: nextSnapshot.side || 'pmc',
        focusExit: Number.isInteger(nextSnapshot.focusExit) ? nextSnapshot.focusExit : -1,
        position: nextSnapshot.position ?? null,
        trail: Array.isArray(nextSnapshot.trail) ? nextSnapshot.trail : [],
        quests: Array.isArray(nextSnapshot.quests) ? nextSnapshot.quests : [],
      }
    }
    if (!view) return
    const { s, x, y } = view
    const { w, h } = region
    const m = currentMap()
    const { layers, locate, side, focusExit, position, trail, quests } = lastSnapshot
    const zoomRatio = s / view.initial
    const markerScale = computeMarkerScale(zoomRatio, compact)
    const labelScale = computeLabelScale(zoomRatio, compact)
    markersEl.style.setProperty('--marker-scale', String(markerScale))
    markersEl.style.setProperty('--label-scale', String(labelScale))

    fieldEl.style.cssText =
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

    linesEl.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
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
    if (layers.danger) {
      for (const [, polygon] of m.hazards) {
        svg +=
          '<polygon points="' +
          pointList(polygon) +
          '" fill="url(#stripes)" opacity=".5" stroke="#f77157" stroke-width="' +
          1.25 / s +
          '"/>'
      }
    }
    if (locate.trail && trail.length > 1) {
      const pts = trail.map((t) => region.point(t.at))
      const segCount = pts.length - 1
      for (let i = 1; i < pts.length; i++) {
        const ratio = i / segCount
        const opacity = (0.28 + 0.64 * ratio).toFixed(2)
        const strokeW = (((1.7 + 1.1 * ratio) * markerScale) / s).toFixed(3)
        const dash = ((6 * markerScale) / s).toFixed(3) + ' ' + ((4 * markerScale) / s).toFixed(3)
        const [x1, y1] = pts[i - 1]
        const [x2, y2] = pts[i]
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
          ((3.6 * markerScale) / s).toFixed(3) +
          '" fill="#5cb8ff" fill-opacity="' +
          opacity +
          '" stroke="#0e1921" stroke-opacity="' +
          opacity +
          '" stroke-width="' +
          ((1.3 * markerScale) / s).toFixed(3) +
          '"/>'
      }
    }
    linesEl.innerHTML = svg

    marks = []
    const occupied = []
    const viewW = container.clientWidth
    const viewH = container.clientHeight
    const collides = (cx, cy, hw, hh) =>
      occupied.some(([u, v, ow, oh]) => Math.abs(u - cx) < ow + hw && Math.abs(v - cy) < oh + hh)

    function pushMark({ at, a, b, body, action, cls, title, sub = '', info = '', attrs = '', quest }) {
      const style = 'left:' + a + 'px;top:' + b + 'px'
      const id = marks.length
      if (quest && matchGuide && matchGuide(quest)) {
        cls += ' has-guide'
        attrs += ' data-has-guide="1"'
      }
      const clickable = typeof interactiveMarkers === 'function' ? interactiveMarkers(action) : interactiveMarkers
      const tag = clickable ? 'button' : 'span'
      const extraInteractive = clickable ? ' data-mark="' + id + '"' : ' aria-hidden="true"'
      marks.push({
        at,
        quest,
        action,
        title,
        sub,
        info,
        a,
        b,
        html:
          '<' +
          tag +
          ' class="marker ' +
          cls +
          '" style="' +
          style +
          '"' +
          extraInteractive +
          attrs +
          (clickable ? ' title="' + esc(title) + '" aria-label="' + esc(title) + '"' : '') +
          '>' +
          body +
          '</' +
          tag +
          '>',
      })
    }

    function markIcon(at, body, action, cls, title, info, extra = {}) {
      const [a, b] = screen(at)
      if (a < -60 || a > viewW + 60 || b < -50 || b > viewH + 50) return
      occupied.push([a, b, (extra.hw || 15) * markerScale, (extra.hh || 15) * markerScale])
      pushMark({ at, a, b, body, action, cls, title, info, sub: extra.sub, attrs: extra.attrs, quest: extra.quest })
    }

    if (position) {
      const bearing = position.heading && locate.heading ? bearingLabel(position.heading.bearing) : null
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
      markIcon(
        position.at,
        selfPositionSvg(position, locate.heading),
        'position',
        'you ' + (hasHeading ? 'directed' : 'pulse'),
        position.name,
        desc,
        {
          hw: 14,
          hh: 14,
          sub,
          attrs,
        },
      )
    }

    const target = focusExit
    const seen = []
    const visibleExits = []
    if (layers.exits || target >= 0) {
      m.exits
        .map((e, i) => [e, i])
        .sort((a, b) => Number(b[1] === target) - Number(a[1] === target))
        .forEach(([e, i]) => {
          if (i !== target && (!layers.exits || (e.side !== 'shared' && e.side !== side))) return
          const [a, b] = screen(e.at)
          if (a < -60 || a > viewW + 60 || b < -50 || b > viewH + 50) return
          if (i !== target && seen.some((pt) => Math.hypot(a - pt[0], b - pt[1]) < 25 * markerScale)) return
          seen.push([a, b])
          const selected = i === target
          const special = SPECIAL_EXIT_RE.test(e.note)
          let text = exitDisplayName(e)
          if (text.length > 15) text = text.replace('地下室楼梯', '地下室')
          const half = (8 + text.length * (compact ? 5.1 : 5.8)) * markerScale
          const align = a < 95 ? 'L' : a > viewW - 110 ? 'R' : ''
          const alignCls = align ? 'align' + align + ' ' : ''
          const labelX = align === 'L' ? a - 14 * markerScale + half : align === 'R' ? a + 14 * markerScale - half : a
          occupied.push([a, b, (selected ? 18 : 14) * markerScale, (selected ? 18 : 14) * markerScale])
          const entry = { e, i, a, b, selected, special, text, half, alignCls, labelX }
          if (selected) {
            const above = b > viewH - 90 || b < viewH * 0.45
            const labelY = b + (above ? -34 : 34) * markerScale
            occupied.push([labelX, labelY, half, 12 * markerScale])
            pushMark({
              at: e.at,
              a,
              b,
              body: icon('log-out', compact ? 16 : 19) + '<span>' + esc(text) + '</span>',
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
    }

    if (layers.tasks) {
      for (const qItem of quests) {
        if (qItem.map && qItem.map !== key) continue
        markIcon(
          qItem.at,
          icon('flag', compact ? 13 : 15),
          qItem.action || ('detail:' + qItem.taskId),
          qItem.preview ? 'quest preview' : 'quest',
          qItem.title,
          qItem.info || '',
          {
            hw: compact ? 12 : 14,
            hh: compact ? 12 : 14,
            quest: qItem.quest || {
              taskId: qItem.taskId,
              goalId: qItem.goalId,
              map: key,
              point: [qItem.at[0], qItem.at[1], qItem.alt],
            },
          },
        )
      }
    }

    if (layers.switches) {
      for (const [name, at] of m.switches) {
        markIcon(at, icon('settings-2', compact ? 13 : 15), '', 'switch', name, '对照所在楼层找到开关。', {
          hw: 14,
          hh: 14,
        })
      }
    }

    const curFloor = floors()[floor]
    const floorLandmarks = layers.labels
      ? getMapLandmarks(locations, key).filter((l) => !l.floors || l.floors.includes(curFloor))
      : []

    const placeLandmark = (l, offsets) => {
      const [a, b] = screen(l.at)
      if (a < -60 || a > viewW + 60 || b < -50 || b > viewH + 50) return
      const [rawHw, rawHh] = labelHalfSize(l.name, l.tier, compact)
      const hw = rawHw * labelScale
      const hh = rawHh * labelScale
      for (const dy of offsets) {
        const py = b + dy * labelScale
        if (py < 12 || py > viewH - 12) continue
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
      if (l.tier === 1) placeLandmark(l, [0, -10, 10, -20, 20, -32, 32])
    }
    // 2. Place non-selected extract markers & labels, flipping above/below to dodge Tier-1 building names.
    for (const { e, i, a, b, special, text, half, alignCls, labelX } of visibleExits) {
      const preferAbove = b > viewH - 90
      const order = preferAbove ? [true, false] : [false, true]
      let above = preferAbove
      let hide = true
      for (const tryAbove of order) {
        const labelY = b + (tryAbove ? -30 : 30) * markerScale
        if (labelY < 16 || labelY > viewH - 16) continue
        if (!collides(labelX, labelY, half, 11 * markerScale)) {
          above = tryAbove
          hide = false
          occupied.push([labelX, labelY, half, 11 * markerScale])
          break
        }
      }
      pushMark({
        at: e.at,
        a,
        b,
        body: icon('log-out', compact ? 14 : 16) + '<span>' + esc(text) + '</span>',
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
        if (l.tier === 2) placeLandmark(l, [0, -15, 15, -26, 26])
      }
    }
    if (showTier3) {
      for (const l of floorLandmarks) {
        if (l.tier === 3) placeLandmark(l, [0])
      }
    }

    markersEl.innerHTML = marks.map((o) => o.html).join('')
    onPaint?.()
    if (scaleEl) {
      const maxBar = compact ? 72 : 100
      const scale = SCALE_STEPS.filter((n) => s * n < maxBar).at(-1) || 1
      scaleEl.innerHTML = '<i style="width:' + s * scale + 'px"></i>' + scale + ' m'
    }
  }

  function fittedView() {
    return computeFitView({
      region,
      key,
      width: container.clientWidth,
      height: container.clientHeight,
      compact,
    })
  }

  function fit(nextSnapshot) {
    view = fittedView()
    paint(nextSnapshot)
  }

  // Keep the same world point centered and the same zoom relative to fit.
  function resize(previousWidth, previousHeight) {
    if (!view || !previousWidth || !previousHeight) return fit()
    const { initial } = fittedView()
    const scale = initial / view.initial
    view = {
      initial, s: view.s * scale,
      x: container.clientWidth / 2 + (view.x - previousWidth / 2) * scale,
      y: container.clientHeight / 2 + (view.y - previousHeight / 2) * scale,
    }
    paint()
  }

  function zoom(rate, cx = container.clientWidth / 2, cy = container.clientHeight / 2) {
    if (!view) return
    view = computeZoomView(view, rate, cx, cy)
    onViewportChange?.('zoom')
    paint()
  }

  function center(at, amount = 1.55, nextSnapshot) {
    if (!view) return
    const [a, b] = region.point(at)
    view.s = Math.max(view.s, view.initial * amount)
    view.x = container.clientWidth / 2 - a * view.s
    view.y = container.clientHeight / 2 - b * view.s
    paint(nextSnapshot)
  }

  function setMap(nextKey, { floorIndex = 0, fitView = true, snapshot = null } = {}) {
    if (!maps[nextKey]) return
    key = nextKey
    region = geometry(key, maps[key])
    const floorList = floors()
    floor = Number.isInteger(floorIndex) && floorIndex >= 0 && floorIndex < floorList.length ? floorIndex : 0
    if (snapshot) lastSnapshot = { ...lastSnapshot, ...snapshot }
    void drawBase(lastSnapshot.layers?.danger !== false)
    if (fitView) fit()
    else paint()
  }

  function setFloor(nextFloor) {
    const floorList = floors()
    if (!Number.isInteger(nextFloor) || nextFloor < 0 || nextFloor >= floorList.length) return false
    floor = nextFloor
    void drawBase(lastSnapshot.layers?.danger !== false)
    paint()
    return true
  }

  function onPointerDown(e) {
    if (!view || e.button !== 0) return
    if (ignorePointerSelector && e.target.closest(ignorePointerSelector)) return
    onViewportChange?.('pan-start')
    container.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    container.classList.add('dragging')
  }

  function onPointerMove(e) {
    if (!drag || !view) return
    view.x = drag.vx + e.clientX - drag.x
    view.y = drag.vy + e.clientY - drag.y
    stopClick = true
    paint()
  }

  function onLostPointerCapture() {
    drag = null
    container.classList.remove('dragging')
    setTimeout(() => {
      stopClick = false
    }, 0)
  }

  function onWheel(e) {
    if (!view) return
    if (e.target.closest('#bubble,.overlay-bar')) return
    e.preventDefault()
    const r = container.getBoundingClientRect()
    zoom(e.deltaY > 0 ? 0.84 : 1.19, e.clientX - r.left, e.clientY - r.top)
  }

  container.addEventListener('pointerdown', onPointerDown)
  container.addEventListener('pointermove', onPointerMove)
  container.addEventListener('lostpointercapture', onLostPointerCapture)
  container.addEventListener('wheel', onWheel, { passive: false })

  function destroy() {
    container.removeEventListener('pointerdown', onPointerDown)
    container.removeEventListener('pointermove', onPointerMove)
    container.removeEventListener('lostpointercapture', onLostPointerCapture)
    container.removeEventListener('wheel', onWheel)
    if (imageUrl) {
      URL.revokeObjectURL(imageUrl)
      imageUrl = null
    }
  }

  return {
    setMap,
    setFloor,
    drawBase,
    drawContours: renderContours,
    fit,
    resize,
    zoom,
    center,
    paint,
    screen,
    inMap,
    getMapKey: () => key,
    getFloor: () => floor,
    getFloors: () => floors(),
    getRegion: () => region,
    getView: () => (view ? { ...view } : null),
    getMarks: () => marks,
    isStopClick: () => stopClick,
    destroy,
  }
}
