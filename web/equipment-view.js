import { equipmentList } from './catalog.js'

const ammoSort = [
  ['pen', '穿透优先'],
  ['damage', '单丸伤害优先'],
  ['armorDamage', '护甲伤害优先'],
  ['speed', '初速优先'],
]
const armorSort = [
  ['rating', '资料等级优先'],
  ['durability', '总耐久优先'],
]
const formatPct = (v) => (Number.isFinite(v) ? (v > 0 ? '+' : '') + Math.round(100 * v) + '%' : '—')
const damage = (a) => (a.damage ?? '—') + (a.count > 1 ? ' × ' + a.count : '')
const zones = (a) => a.zones.join('、') || '未标明'

export function equipmentView(ui, options = {}) {
  const { $, b, data, icon, esc, search, itemLabel, frame, select, selectRow, showList, go, number } = ui
  const { items, ammo, armor, find } = data
  const { plates, label, id } = options
  let isArmor = !!(plates || armor[id])
  let query = id ? items[id].name : '',
    selected = id,
    pinned = ''
  let filters = { sort: isArmor ? 'rating' : 'pen' }
  const records = () => (isArmor ? armor : ammo)

  function selector(key, title, values, field = key, format = String) {
    const options = [['', title], ...values.map((v) => [v, format(v)])]
    return select(key, title, options, filters[field])
  }

  function toolbar() {
    const unique = (key) =>
      [...new Set(Object.values(records()).flatMap((r) => r[key]))]
        .filter((v) => v != null)
        .sort((a, b) => String(a).localeCompare(String(b), 'zh-CN', { numeric: true }))
    const min = (key, label, value) => `<label class="ref-min">${label} ≥
      <input type="number" inputmode="numeric" min="0" max="999" id="${key}"
        aria-label="最低${label}" placeholder="不限" value="${esc(value)}"></label>`
    const fields = isArmor
      ? (plates ? '' : selector('armorKind', '全部护具', unique('kind'), 'kind')) +
        selector('armorRating', '全部等级', unique('rating'), 'rating', (v) => v + ' 级') +
        selector('armorZone', '全部部位', unique('zones'), 'zone') +
        selector('armorMaterial', '全部材质', unique('material'), 'material')
      : selector('caliber', '全部口径', unique('caliber')) +
        min('minPen', '穿透', filters.pen) +
        min('minDmg', '单丸伤害', filters.damage) +
        selector('pellets', '弹丸数', unique('count'), 'count', (v) => v + ' 丸')
    return `<div class="ref-toolbar">
      ${search('gearSearch', isArmor ? '搜索护甲或型号' : '搜索弹药或口径', query)}
      ${fields}
      ${select('gearSort', '排序', isArmor ? armorSort : ammoSort, filters.sort)}
      ${b('reset', icon('rotate-ccw', 17), 'square', '清空筛选')}
      </div>`
  }

  function statRows(record) {
    if (isArmor) {
      const fixed = [...new Set(record.parts.map((p) => p.rating))].sort().join(' / ')
      return [
        ['资料等级', record.rating + ' 级'],
        ['总耐久', number(record.durability)],
        ['资料材质', record.material || '—'],
        ['重量', Number.isFinite(record.weight) ? record.weight + ' kg' : '—'],
        ['固定层等级', fixed ? fixed + ' 级' : record.slots.length ? '无' : '—'],
        ['插板槽', record.slots.length],
        ['防护部位', zones(record)],
      ]
    }
    return [
      ['口径', record.caliber],
      ['穿透', number(record.pen)],
      ['单丸伤害', damage(record)],
      ['弹丸数', number(record.count)],
      ['护甲伤害', record.armorDamage == null ? '—' : record.armorDamage + '%'],
      ['初速', record.speed == null ? '—' : number(record.speed) + ' m/s'],
      ['后坐力修正', formatPct(record.recoil)],
      ['精度修正', formatPct(record.accuracy)],
      ['曳光', record.tracer == null ? '—' : record.tracer ? '是' : '否'],
    ]
  }

  function protection(piece) {
    if (!piece.slots.length && !piece.parts.length) return ''
    const slots = piece.slots.map((slot, i) =>
      b(
        'plates:' + i,
        `<span>${esc(slot.name)}</span><span>${slot.plates.length} 种兼容插板 ${icon('chevron-right', 14)}</span>`,
        'ref-link',
      ),
    )
    const parts = piece.parts.map(
      (p) =>
        `<div class="armor-part"><span>${esc(zones(p))}<small>${esc(p.material)}</small></span>
        <strong>${p.rating} 级</strong><span>耐久 ${number(p.durability)}</span></div>`,
    )
    return (
      (slots.length ? '<h3>可更换插板槽</h3>' + slots.join('') : '') +
      '<h3>固定防护</h3>' +
      (parts.join('') || '<p class="ref-note">无固定防护，请核对实际安装的插板。</p>')
    )
  }

  function details() {
    const panel = $('refDetail')
    if (!selected) {
      panel.innerHTML = ''
      return
    }
    const record = records()[selected]
    const comparing = pinned && selected !== pinned
    const ref = comparing && statRows(records()[pinned])
    const rows = statRows(record).map(
      ([label, value], i) => `<div><dt>${label}</dt>
      <dd>${esc(value)}</dd>${comparing ? '<dd>' + esc(ref[i][1]) + '</dd>' : ''}</div>`,
    )
    const note = pinned && !comparing ? '<p class="ref-note">已设为对照，选择另一件查看差异。</p>' : ''
    const heading = comparing
      ? `<div class="compare-head"><span>参数</span>
      <strong>${esc(items[selected].short || items[selected].name)}</strong>
      <strong>${esc(items[pinned].short || items[pinned].name)}</strong></div>`
      : ''
    panel.innerHTML = `<div class="ref-identity">${itemLabel(selected)}</div>
      <div class="gear-actions">
        ${b('compare', icon(pinned ? 'pin-off' : 'pin', 14) + (pinned ? '取消对照' : '设为对照'), 'ref-small')}
        ${b('value:' + selected, icon('coins', 15) + '查看价值', 'textlink')}
      </div>
      ${note}${heading}
      <dl class="ref-stats ${comparing ? 'compare-stats' : ''}">${rows.join('')}</dl>
      ${isArmor ? protection(record) : '<p class="ref-note">多弹丸按单丸伤害 × 弹丸数显示。实际命中数量取决于散布和距离。</p>'}`
    panel.scrollTop = 0
    ui.observeIcons(panel)
  }

  function line(key) {
    const r = records()[key]
    const summary = isArmor
      ? `<strong class="gold">${r.rating} 级</strong><span>${number(r.durability)}</span>
         <span class="gear-material">${esc(r.material)}</span><span>${r.slots.length || '—'}</span>`
      : `<strong class="gold">${number(r.pen)}</strong><span>${damage(r)}</span>
         <span>${r.armorDamage == null ? '—' : r.armorDamage + '%'}</span><span>${number(r.speed)}</span>`
    const sub = isArmor
      ? r.kind + (r.slots.length && !r.parts.length ? ' · 无固定防护' : '')
      : r.caliber + (r.tracer ? ' · 曳光' : '')
    return `<button class="ref-row gear-grid" data-id="${key}" data-act="ref:pick:${key}" aria-pressed="${selected === key}">
      <span class="ref-product">${itemLabel(key, (key === pinned ? '对照 · ' : '') + sub)}</span>
      ${summary}</button>`
  }

  function results(reset = false) {
    const list = $('refList')
    const candidates = find(query, plates || Object.keys(records()))
    const visible = equipmentList(records(), filters, candidates)
    if (reset || !visible.includes(selected)) selected = visible[0]
    $('refCount').textContent = visible.length + ' 项'
    const scroll = reset ? 0 : list.scrollTop
    list.innerHTML =
      visible.map(line).join('') ||
      '<div class="empty">没有匹配结果<br>' + b('reset', '清空筛选', 'textlink') + '</div>'
    list.scrollTop = scroll
    details()
    ui.observeIcons(list)
  }

  function render() {
    const tabs = plates
      ? '<span class="ref-heading-meta">' + esc(label) + ' · 兼容插板</span>'
      : `<span class="ref-tabs" role="group" aria-label="装备类型">${ui.btn('ref:ammo', '弹药', !isArmor ? 'active' : '', '', ' aria-pressed="' + !isArmor + '"')}${ui.btn('ref:armor', '护甲', isArmor ? 'active' : '', '', ' aria-pressed="' + isArmor + '"')}</span>`
    const columns = isArmor
      ? ['护具', '资料等级', '总耐久', '材质', '板槽']
      : ['弹药', '穿透', '伤害 × 丸数', '护甲伤害', '初速 m/s']
    const foot = isArmor
      ? '资料等级和总耐久为来源汇总值。固定防护按部位列出，插板槽只表示兼容性，请以实装插板为准。'
      : '穿透是弹药参数，不能直接换算成击穿概率。实际表现还与距离、命中部位、护甲等级和剩余耐久有关。'
    frame(
      tabs,
      toolbar() +
        `<div class="ref-split"><div class="ref-results">
        <div class="ref-columns gear-grid"><span>${columns[0]} <em id="refCount"></em></span>
          ${columns
            .slice(1)
            .map((c) => '<span>' + c + '</span>')
            .join('')}</div>
        <div id="refList"></div></div><div id="refDetail"></div></div>`,
      icon('info', 15) + foot,
    )
    $('gearSearch').oninput = (e) => {
      query = e.target.value
      results(true)
    }
    const fieldNames = {
      caliber: 'caliber',
      minPen: 'pen',
      minDmg: 'damage',
      pellets: 'count',
      gearSort: 'sort',
      armorKind: 'kind',
      armorRating: 'rating',
      armorMaterial: 'material',
      armorZone: 'zone',
    }
    for (const [name, field] of Object.entries(fieldNames)) {
      const el = $(name)
      if (el)
        el.oninput = () => {
          filters[field] = el.value
          results(true)
        }
    }
    results()
  }

  function action(cmd, key) {
    if (cmd === 'pick') {
      selected = key
      selectRow(key)
      details()
    } else if (cmd === 'compare') {
      pinned = pinned ? '' : selected
      results()
    } else if (cmd === 'value') go('market', { id: key })
    else if (cmd === 'plates') {
      const slot = armor[selected].slots[+key]
      go('equipment', { plates: slot.plates, label: items[selected].name + ' · ' + slot.name })
    } else if (['reset', 'ammo', 'armor'].includes(cmd)) {
      if (cmd !== 'reset') isArmor = cmd === 'armor'
      query = selected = pinned = ''
      filters = { sort: isArmor ? 'rating' : 'pen' }
      showList()
      render()
    }
  }
  return { render, action }
}
