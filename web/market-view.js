import { quote } from './market.js'

const popular = [
  '57347ca924597744596b4e71',
  '5c0530ee86f774697952d952',
  '59faff1d86f7746c51718c9c',
  '57347c5b245977448d35f6e1',
  '59e35cbb86f7741778269d83',
  '5d1b376e86f774252519444e',
]
const sorts = [
  ['', '常用优先'],
  ['perSlot', '每格从高到低'],
  ['low', '跳蚤价从高到低'],
  ['trader', '回收价从高到低'],
]

export function marketView(ui, { id } = {}) {
  const {
    $,
    esc,
    icon,
    b,
    data,
    itemLabel,
    search,
    select,
    frame,
    selectRow,
    number,
    rub,
    localTime,
  } = ui
  const { traders } = data
  let catalogRevision = -1
  let groups = []
  let ids = []
  let query = id ? data.items[id]?.name || '' : '',
    selected = id,
    group = '',
    sort = '',
    limit = 50
  let asOf = 0,
    expires = Infinity
  function syncCatalog() {
    const rev = data.catalogRevision || 0
    if (catalogRevision === rev) return false
    catalogRevision = rev
    groups = [...new Set(Object.values(data.items).map((i) => i.group))].sort((a, b) =>
      a.localeCompare(b, 'zh-CN'),
    )
    ids = [...new Set([...popular.filter((k) => data.items[k]), ...Object.keys(data.items)])]
    if (group && !groups.includes(group)) group = ''
    if (selected && !data.items[selected]) selected = null
    return true
  }
  syncCatalog()
  function price(key) {
    const result = quote(data.items[key], data.prices.prices[key], asOf)
    if (result.expires > asOf) expires = Math.min(expires, result.expires)
    return result
  }

  function matches(key) {
    return !group || data.items[key].group === group
  }

  function details() {
    const panel = $('refDetail')
    if (!selected) {
      panel.innerHTML = ''
      return
    }
    const item = data.items[selected]
    if (!item) {
      panel.innerHTML = ''
      return
    }
    const { low, average, scan, trader, blocked, stale, perSlot, traderSlot, basis } = price(selected)
    const flea = blocked ? '禁止上架' : rub(low)
    const dims = item.width ? `${item.width} × ${item.height} 格` : ''
    const pack = item.stack > 1 ? '最多堆叠 ' + number(item.stack) : ''
    const exchange =
      trader && trader.currency !== 'RUB' ? ' · ' + number(trader.amount) + ' ' + esc(trader.currency) : ''
    const unavailable = blocked ? '跳蚤市场禁售' : !low && !average ? '暂无跳蚤报价' : ''
    const scanned = (stale ? '报价已过期 · ' : '上次扫描 · ') + localTime(scan)
    const marketTime = unavailable ? unavailable + (scan ? ' · ' + scanned : '') : scanned
    panel.innerHTML = `<div class="ref-identity">${itemLabel(selected)}</div>
      <div class="ref-meta">${esc([item.group, dims, pack].filter(Boolean).join(' · '))}</div>
      <div class="estimate"><span>每格参考 <small>${basis ? '按' + basis : '无可用价格'}</small></span><strong>${rub(perSlot)}</strong></div>
      <dl class="ref-stats">
        <div><dt>跳蚤最近低价</dt><dd>${flea}</dd></div>
        <div><dt>24 小时均价</dt><dd>${blocked ? '—' : rub(average)}</dd></div>
        <div><dt>最高回收价</dt><dd>${rub(trader?.rub)}${trader ? `<small>${esc(traders[trader.id] || '商人')}${exchange}</small>` : ''}</dd></div>
        <div><dt>商人每格</dt><dd>${rub(traderSlot)}</dd></div>
      </dl>
      <p class="ref-note ${stale ? 'gold' : ''}">${icon('clock-3', 14)} ${marketTime}</p>
      ${data.ammo[selected] || data.armor[selected] ? b('gear:' + selected, icon('shield', 15) + '查看装备参数', 'textlink') : ''}`
    panel.scrollTop = 0
    ui.observeIcons(panel)
  }

  function line(key) {
    const { low, average, trader, blocked, stale, perSlot } = price(key)
    const sub = data.items[key].abbr || data.items[key].group
    const flea = blocked ? '禁售' : low ? number(low) : average ? '均 ' + number(average) : '暂无报价'
    return `<button class="ref-row market-grid" data-id="${esc(key)}" data-act="ref:pick:${esc(key)}" aria-pressed="${key === selected}">
      <span class="ref-product">${itemLabel(key, sub)}</span>
      <span class="${!low || stale ? 'muted' : ''}">${flea}${stale ? '<small class="gold">已过期</small>' : ''}</span>
      <span>${number(trader?.rub)}<small>${esc(traders[trader?.id])}</small></span>
      <strong class="gold">${number(perSlot)}</strong></button>`
  }

  function results(reset = false) {
    const catalogChanged = syncCatalog()
    if (catalogChanged) {
      const groupSelect = $('marketGroup')
      if (groupSelect) {
        groupSelect.innerHTML = [['', '全部类别'], ...groups.map((g) => [g, g])]
          .map(
            ([k, text]) =>
              `<option value="${esc(k)}" ${String(group) === String(k) ? 'selected' : ''}>${esc(text)}</option>`,
          )
          .join('')
      }
    }
    asOf = Date.now()
    expires = Infinity
    const list = $('refList')
    const scroll = reset ? 0 : list.scrollTop
    if (reset) limit = 50
    const matchesQuery = data.find(query, ids).filter(matches)
    if (sort) {
      const values = new Map(
        matchesQuery.map((key) => {
          const q = price(key)
          const amount = sort === 'trader' ? q.trader?.rub : sort === 'low' && q.stale ? null : q[sort]
          return [key, amount ?? -1]
        }),
      )
      matchesQuery.sort((a, b) => values.get(b) - values.get(a))
    }
    if (reset || !matchesQuery.includes(selected)) selected = matchesQuery[0]
    const shown = matchesQuery.slice(0, limit)
    $('refCount').textContent = number(matchesQuery.length) + ' 项'
    list.innerHTML =
      shown.map(line).join('') +
        (shown.length < matchesQuery.length
          ? b('more', '再显示 50 项' + icon('chevron-down', 15), 'ref-more')
          : '') || '<div class="empty">没有匹配物品<br>' + b('reset', '清空筛选', 'textlink') + '</div>'
    list.scrollTop = scroll
    details()
    ui.observeIcons(list)
    ui.scheduleExpiry(expires)
  }

  function checkAge() {
    if (Date.now() >= expires) {
      const y = $('refDetail').scrollTop
      results()
      $('refDetail').scrollTop = y
    }
  }

  function timestamp() {
    const target = $('priceClock')
    if (!target) return
    target.textContent = data.priceMessage || 'PvE · 最新扫描 ' + localTime(data.prices.asOf)
    target.className = 'ref-heading-meta' + (data.priceMessageCls ? ' ' + data.priceMessageCls : '')
    const button = $('priceUpdate')
    button.disabled = !!data.updating
    button.querySelector('span').textContent = data.updating ? '更新中…' : data.priceFailed ? '重试更新' : '更新报价'
  }

  function render() {
    syncCatalog()
    frame(
      `<span class="ref-heading-meta" id="priceClock" role="status"></span>
      <button id="priceUpdate" class="ref-small" data-act="ref:update" title="联网获取 Tarkov.dev 公开 PvE 报价">${icon('refresh-cw', 15)}<span>更新报价</span></button>`,
      `<div class="ref-toolbar">
        ${search('marketSearch', '搜索物品、中英文名或缩写', query)}
        ${select('marketGroup', '物品类别', [['', '全部类别'], ...groups.map((g) => [g, g])], group)}
        ${select('marketSort', '价格排序', sorts, sort)}
        ${b('reset', icon('rotate-ccw', 17), 'square', '清空筛选')}
      </div>
      <div class="ref-split"><div class="ref-results">
        <div class="ref-columns market-grid"><span>物品 <em id="refCount"></em></span><span>跳蚤低价</span><span>商人回收</span><span>每格 ₽</span></div>
        <div id="refList"></div></div><div id="refDetail"></div></div>`,
      icon('info', 15) +
        '单件按基础占格估值，取跳蚤低价和商人回收价的较高值，未扣手续费。缺低价时参考 24 小时均价，超过 24 小时的报价不计入每格价值。',
    )
    $('marketSearch').oninput = (e) => {
      query = e.target.value
      results(true)
    }
    $('marketGroup').onchange = (e) => {
      group = e.target.value
      results(true)
    }
    $('marketSort').onchange = (e) => {
      sort = e.target.value
      results(true)
    }
    timestamp()
    results()
    if (!id) $('marketSearch').focus()
  }

  function action(cmd, key) {
    if (cmd === 'pick') {
      selected = key
      selectRow(key)
      checkAge()
      details()
    } else if (cmd === 'more') {
      limit += 50
      results()
    } else if (cmd === 'reset') {
      query = group = sort = ''
      selected = null
      limit = 50
      render()
    } else if (cmd === 'gear') ui.go('equipment', { id: key })
  }
  return { render, action, sync: results, timestamp, checkAge }
}
