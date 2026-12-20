import { stockRows, setQuantity } from './supplies.js'

const groups = { give: '带回上交', plant: '带进图放置' }
const fieldTitle = (group, field) => (field === 'held' ? '已留存' : group === 'give' ? '已上交' : '已放置')

export function stockView({
  $,
  esc,
  btn,
  icon,
  modal,
  tasks,
  state,
  items,
  previews,
  refresh,
  openTask,
  openPrice,
}) {
  let query = '',
    missingOnly = false,
    expanded = '',
    scroll = 0
  const rows = () => stockRows(tasks, state())
  const itemName = (r) => (r.ids.length === 1 ? items[r.ids[0]].name : r.sources[0].goal.name)
  const condition = (r) => [...r.flags, ...(r.ids.length === 1 ? [] : [r.ids.length + ' 种任选'])]
  const matches = (r, q) =>
    [
      ...r.sources.flatMap((s) => [s.task.name, s.task.trader, s.goal.name]),
      ...r.flags,
      ...r.ids.flatMap((k) => Object.values(items[k])),
    ].some((t) => String(t).toLowerCase().includes(q))
  function thumbnail(r) {
    const src = r.ids.length === 1 && previews[r.ids[0]]
    return (
      '<span class="item-image">' +
      (src
        ? '<img alt="" src="data:image/webp;base64,' + src + '">'
        : icon(r.ids.length > 1 ? 'layers' : 'backpack', 21)) +
      '</span>'
    )
  }
  function badges(r) {
    return condition(r)
      .map((f) => '<span class="requirement ' + (f === '战局中找到' ? 'fir' : '') + '">' + esc(f) + '</span>')
      .join('')
  }
  function needed(r) {
    return r.missing
      ? '<strong class="shortage">缺 ' + r.missing.toLocaleString('zh-CN') + '</strong>'
      : '<strong class="ready">' + icon('check', 14) + (r.held ? ' 已备齐' : ' 已完成') + '</strong>'
  }
  function compact(panel, action) {
    const list = rows()
    panel.innerHTML =
      '<p class="muted">所有进行中的任务 · 按用途分组</p>' +
      Object.entries(groups)
        .map(([k, title]) => {
          const group = list.filter((r) => r.group === k)
          return (
            '<div class="eyeline"><span>' +
            title +
            '</span><span>' +
            group.filter((r) => r.missing).length +
            ' 项未齐</span></div>' +
            (group
              .map((r) =>
                btn(
                  'stock-row:' + r.id,
                  thumbnail(r) +
                    '<span class="item-copy"><strong>' +
                    esc(itemName(r)) +
                    '</strong><small>' +
                    badges(r) +
                    '</small></span>' +
                    needed(r),
                  'row stock-mini',
                ),
              )
              .join('') || '<p class="muted">暂无相关物品</p>')
          )
        })
        .join('')
    action.innerHTML = btn('stock', icon('list-checks') + '管理留物数量', 'primary')
  }
  function counter(s, id, field, group) {
    const max = s.total - (field === 'held' ? s.done : 0),
      label = fieldTitle(group, field)
    const button = (dir) =>
      '<button aria-label="' +
      (dir === 1 ? '增加' : '减少') +
      label +
      '" data-act="stock-adjust:' +
      id +
      ':' +
      field +
      ':' +
      dir +
      '" ' +
      ((dir === 1 ? s[field] >= max : s[field] === 0) ? 'disabled' : '') +
      '>' +
      icon(dir === 1 ? 'plus' : 'minus', 15) +
      '</button>'
    return (
      '<div class="stock-counter"><small>' +
      label +
      '</small><div>' +
      button(-1) +
      '<input inputmode="numeric" aria-label="' +
      label +
      '" data-qty="' +
      id +
      ':' +
      field +
      '" value="' +
      s[field] +
      '" maxlength="10">' +
      button(1) +
      '</div></div>'
    )
  }
  function controls(s, id, k) {
    return (
      counter(s, id, 'held', k) +
      counter(s, id, 'done', k) +
      '<div class="stock-gap"><small>需求 ' +
      s.total.toLocaleString('zh-CN') +
      '</small>' +
      needed(s) +
      '</div>'
    )
  }
  function details(r) {
    const choices =
      r.ids.length > 1
        ? '<div class="choices"><p>以下物品合计需要 ' +
          r.total +
          ' 件，点物品查看价值</p>' +
          r.ids
            .map((id) =>
              btn(
                'stock-price:' + id,
                '<span title="' + esc(items[id].en) + '">' + esc(items[id].name) + '</span>',
                'choice-price',
                '查看' + items[id].name + '价值',
              ),
            )
            .join('') +
          '</div>'
        : btn('stock-price:' + r.ids[0], icon('coins', 14) + '查看物品价值', 'textlink stock-price')
    return (
      '<div class="allocations">' +
      r.sources
        .map(
          (s, i) =>
            '<div class="stock-grid source">' +
            '<div>' +
            btn('stock-task:' + s.task.id, esc(s.task.name) + icon('chevron-right', 14), 'textlink') +
            '<small>' +
            esc(s.goal.name) +
            '</small></div>' +
            (r.sources.length > 1 ? controls(s, r.id + '.' + i, r.group) : '') +
            '</div>',
        )
        .join('') +
      choices +
      '</div>'
    )
  }
  function stockLine(r) {
    const open = expanded === r.id
    const titles = [...new Set(r.sources.map((s) => s.task.name))]
    return (
      '<div class="stock-line" data-stock="' +
      r.id +
      '"><div class="stock-grid">' +
      btn(
        'stock-toggle:' + r.id,
        thumbnail(r) +
          '<span class="item-copy"><strong>' +
          esc(itemName(r)) +
          '</strong><small>' +
          esc(titles.join(' · ')) +
          '</small>' +
          badges(r) +
          '</span>' +
          icon(open ? 'chevron-up' : 'chevron-down', 16),
        'item-main',
      ) +
      controls(r, r.id, r.group) +
      '</div>' +
      (open ? details(r) : '') +
      '</div>'
    )
  }
  function render() {
    const container = $('stockRows')
    if (!container) return
    const list = rows(),
      q = query.trim().toLowerCase()
    const selected = list.filter((r) => (!missingOnly || r.missing) && (!q || matches(r, q)))
    $('stockSummary').textContent =
      '共 ' + list.length + ' 项 · ' + list.filter((r) => r.missing).length + ' 项未齐'
    $('stockFilter').innerHTML = btn(
      'stock-filter',
      icon(missingOnly ? 'square-check' : 'square', 17) + '只看缺少',
      missingOnly ? 'gold' : '',
    )
    container.innerHTML =
      Object.entries(groups)
        .map(([k, title]) => {
          const group = selected.filter((r) => r.group === k)
          if (!group.length) return ''
          return (
            '<section><h3>' +
            icon(k === 'give' ? 'arrow-down-to-line' : 'map-pin', 17) +
            title +
            '<small>' +
            group.length +
            ' 项</small></h3>' +
            group.map(stockLine).join('') +
            '</section>'
          )
        })
        .join('') ||
      '<div class="empty">' +
        icon('backpack', 32) +
        '<h3>' +
        (q ? '没有匹配的物品' : missingOnly && list.length ? '所需物品已备齐' : '进行中的任务暂无留物需求') +
        '</h3>' +
        btn('tasks', '查看任务手册', 'textlink') +
        '</div>'
  }
  function show(restore = false, id = '') {
    if (!restore) {
      query = ''
      missingOnly = false
      expanded = id
      scroll = 0
    }
    modal(
      '留物清单',
      '<div class="stock-search"><div>' +
        icon('search', 17) +
        '<input id="itemSearch" aria-label="搜索物品或任务" placeholder="搜索物品、中英文名或任务" value="' +
        esc(query) +
        '"></div><span id="stockFilter"></span><span class="muted" id="stockSummary"></span></div>' +
        '<div id="stockRows"></div><p class="stock-foot">' +
        icon('info', 15) +
        '手动记录库存。增加已上交或已放置数量时，优先扣除已留存。点物品可查看任务和可选物品。</p>',
      'inventory',
    )
    $('itemSearch').oninput = (e) => {
      query = e.target.value
      expanded = ''
      render()
      $('stockRows').scrollTop = 0
    }
    render()
    $('stockRows').scrollTop = scroll
    if (id)
      $('stockRows')
        .querySelector('[data-stock="' + id + '"]')
        ?.scrollIntoView({ block: 'start' })
  }
  function change(id, field, value, relative) {
    const [key, index] = id.split('.')
    const row = rows().find((r) => r.id === key)
    if (!row) return
    const target = index === undefined ? row : row.sources[+index]
    const y = $('stockRows').scrollTop
    if (Number.isSafeInteger(value))
      setQuantity(state(), target, field, relative ? target[field] + value : value)
    refresh()
    render()
    $('stockRows').scrollTop = y
  }
  function action(a) {
    const [cmd, id, field, delta] = a.split(':')
    switch (cmd) {
      case 'stock-row':
        show(false, id)
        break
      case 'stock-toggle':
        expanded = expanded === id ? '' : id
        render()
        break
      case 'stock-filter':
        missingOnly = !missingOnly
        render()
        break
      case 'stock-task':
        scroll = $('stockRows').scrollTop
        openTask(id)
        break
      case 'stock-price':
        scroll = $('stockRows').scrollTop
        openPrice(id)
        break
      case 'stock-adjust':
        change(id, field, Number(delta), true)
        break
    }
  }
  $('dialog').addEventListener('change', (e) => {
    if (!e.target.dataset.qty) return
    const [id, field] = e.target.dataset.qty.split(':')
    change(id, field, Number(e.target.value), false)
  })
  $('dialog').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset.qty) e.target.blur()
  })
  return { compact, render, show, action }
}
