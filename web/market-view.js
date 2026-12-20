import { quote } from './market.js'

const popular = [
  '57347ca924597744596b4e71',
  '5c0530ee86f774697952d952',
  '59faff1d86f7746c51718c9c',
  '57347c5b245977448d35f6e1',
  '59e35cbb86f7741778269d83',
  '5d1b376e86f774252519444e',
]
const uses = [
  ['', '全部用途'],
  ['active', '已接任务欠缺'],
  ['planned', '升级计划欠缺'],
  ['quests', '任务物品'],
  ['upgrades', '升级材料'],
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
    status,
    statusNames,
  } = ui
  const { items, traders, stations } = data
  const groups = [...new Set(Object.values(items).map((i) => i.group))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  )
  const ids = [...new Set([...popular.filter((k) => items[k]), ...Object.keys(items)])]
  let query = id ? items[id].name : '',
    selected = id,
    group = '',
    filter = '',
    sort = '',
    limit = 50
  let asOf = 0,
    expires = Infinity
  function price(key) {
    const result = quote(items[key], data.prices.prices[key], asOf)
    if (result.expires > asOf) expires = Math.min(expires, result.expires)
    return result
  }
  const usage = (key) => data.uses.get(key) || { quests: [], upgrades: [] }

  function matches(key) {
    if (group && items[key].group !== group) return false
    if (!filter) return true
    const { quests, upgrades } = usage(key)
    if (filter === 'active') return quests.some((u) => u.active && u.missing)
    if (filter === 'planned') return upgrades.some((u) => u.planned && u.missing)
    return filter === 'quests' ? quests.length : upgrades.length
  }

  function linkedUses(key) {
    const { quests, upgrades } = usage(key)
    const rows = []
    if (quests.length) {
      rows.push(`<h3>任务用途 <span>${quests.length}</span></h3>`)
      for (const { task, goal, active, missing, held } of [...quests].sort((a, b) => b.active - a.active)) {
        const { ids, flags, group } = goal.supply
        const amount = (ids.length > 1 ? ids.length + ' 种任选，共 ' : '') + number(goal.n)
        const condition = [group === 'plant' ? '放置' : '上交', ...flags].join(' · ')
        const progress = active ? `，已留 ${number(held)}，缺 ${number(missing)}` : ''
        rows.push(
          b(
            'task:' + task.id,
            `<span>${esc(task.name)} <em>${statusNames[status(task.id)]}</em>
            <small>${esc(condition)} · ${amount}${progress}</small></span>${icon('chevron-right', 15)}`,
            'ref-link',
          ),
        )
      }
    }
    if (upgrades.length) {
      rows.push(`<h3>藏身处升级 <span>${upgrades.length}</span></h3>`)
      for (const m of [...upgrades].sort((a, b) => b.planned - a.planned)) {
        const progress =
          data.plan.current(m.station) >= m.level
            ? '已建成'
            : m.planned
              ? '计划缺 ' + number(m.missing)
              : '未规划'
        rows.push(
          b(
            'upgrade:' + m.station + ':' + m.level,
            `<span>${esc(stations[m.station].name)} ${m.level} 级 · ×${number(m.total)}
            <small>${m.fir ? '战局中找到 · ' : ''}${progress}</small></span>${icon('chevron-right', 15)}`,
            'ref-link',
          ),
        )
      }
    }
    return rows.join('') || '<p class="ref-note">暂无任务上交、放置或设施升级记录。</p>'
  }

  function details() {
    const panel = $('refDetail')
    if (!selected) {
      panel.innerHTML = ''
      return
    }
    const item = items[selected]
    const { low, average, scan, trader, blocked, stale, perSlot, traderSlot, basis } = price(selected)
    const flea = blocked ? '禁止上架' : rub(low)
    const dims = item.width ? `${item.width} × ${item.height} 格` : ''
    const pack = item.stack > 1 ? '最多堆叠 ' + number(item.stack) : ''
    const exchange =
      trader && trader.currency !== 'RUB' ? ' · ' + number(trader.amount) + ' ' + esc(trader.currency) : ''
    const marketTime = blocked
      ? '跳蚤市场禁售'
      : !low && !average
        ? '暂无跳蚤报价'
        : (stale ? '报价已过期 · ' : '上次扫描 · ') + localTime(scan)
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
      ${data.ammo[selected] || data.armor[selected] ? b('gear:' + selected, icon('shield', 15) + '查看装备参数', 'textlink') : ''}
      ${linkedUses(selected)}`
    panel.scrollTop = 0
  }

  function line(key) {
    const { low, average, trader, blocked, stale, perSlot } = price(key)
    const { quests, upgrades } = usage(key)
    const tag = [
      quests.length && (quests.some((u) => u.active && u.missing) ? '任务未齐' : '任务'),
      upgrades.length && (upgrades.some((u) => u.planned && u.missing) ? '计划未齐' : '升级'),
    ]
      .filter(Boolean)
      .join(' · ')
    const sub = [items[key].abbr, tag].filter(Boolean).join(' · ') || items[key].group
    const flea = blocked ? '禁售' : low ? number(low) : average ? '均 ' + number(average) : '暂无报价'
    return `<button class="ref-row market-grid" data-id="${key}" data-act="ref:pick:${key}" aria-pressed="${key === selected}">
      <span class="ref-product">${itemLabel(key, sub)}</span>
      <span class="${!low || stale ? 'muted' : ''}">${flea}${stale ? '<small class="gold">已过期</small>' : ''}</span>
      <span>${number(trader?.rub)}<small>${esc(traders[trader?.id])}</small></span>
      <strong class="gold">${number(perSlot)}</strong></button>`
  }

  function results(reset = false) {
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
    $('priceUpdate').disabled = !!data.updating
  }

  function render() {
    frame(
      `<span class="ref-heading-meta" id="priceClock" role="status"></span>
      <button id="priceUpdate" class="ref-small" data-act="ref:update" title="联网获取 Tarkov.dev 公开 PvE 报价">${icon('refresh-cw', 15)}更新报价</button>`,
      `<div class="ref-toolbar">
        ${search('marketSearch', '搜索物品、中英文名或缩写', query)}
        ${select('marketGroup', '物品类别', [['', '全部类别'], ...groups.map((g) => [g, g])], group)}
        ${select('marketUsage', '筛选用途', uses, filter)}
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
    $('marketUsage').onchange = (e) => {
      filter = e.target.value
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

  function action(cmd, key, level) {
    if (cmd === 'pick') {
      selected = key
      selectRow(key)
      checkAge()
      details()
    } else if (cmd === 'more') {
      limit += 50
      results()
    } else if (cmd === 'reset') {
      query = group = filter = sort = ''
      selected = null
      limit = 50
      render()
    } else if (cmd === 'upgrade') ui.go('hideout', { id: key, level: Number(level) })
    else if (cmd === 'gear') ui.go('equipment', { id: key })
  }
  return { render, action, sync: results, timestamp, checkAge }
}
