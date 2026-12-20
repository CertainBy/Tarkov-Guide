function duration(seconds) {
  const parts = [
    [Math.floor(seconds / 86400), '天'],
    [Math.floor(seconds / 3600) % 24, '小时'],
    [Math.floor(seconds / 60) % 60, '分钟'],
    [seconds % 60, '秒'],
  ]
  return (
    parts
      .filter(([n]) => n)
      .map(([n, unit]) => n + ' ' + unit)
      .join(' ') || '立即建成'
  )
}

export function hideoutView(ui, options = {}) {
  const { $, b, data, esc, icon, select, search, itemLabel, number, frame, inspect, showList } = ui
  const { plan, stations, items, traders } = data
  const keys = Object.keys(stations)
  const nextLevel = (id) => Math.min(plan.current(id) + 1, stations[id].levels.length)
  let selected = options.id || keys.find((id) => plan.target(id)) || keys[0]
  let level = options.level || nextLevel(selected)
  let aggregate = false,
    query = '',
    materialQuery = '',
    plannedOnly = false,
    missingOnly = false
  const displayed = new Map()

  function counter(row) {
    const control = (cmd, label, symbol, disabled) =>
      `<button data-act="ref:${cmd}:${row.key}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${icon(symbol, 14)}</button>`
    return `<div class="stock-counter">
      <small>已备 / 需求 ${number(row.total)}</small>
      <div>${control('less', '减少已备', 'minus', !row.held)}
      <input inputmode="numeric" data-held="${row.key}" maxlength="10" aria-label="${esc(items[row.id].name)}已备数量" value="${row.held}">
      ${control('plus', '增加已备', 'plus', !row.missing)}</div></div>`
  }

  function material(row, editable) {
    displayed.set(row.key, row)
    const item = items[row.id]
    const sources =
      row.sources
        ?.map((s) =>
          b(
            'source:' + s.station + ':' + s.level,
            esc(stations[s.station].name) + ' ' + s.level + ' 级 · ' + number(s.held) + '/' + number(s.total),
            'ref-chip',
          ),
        )
        .join('') || ''
    const flags = row.fir ? '<span class="requirement fir">战局中找到</span>' : ''
    const active = data.uses.get(row.id)?.quests.filter((q) => q.active && (q.held || q.missing))
    const shared = active?.length ? '<span class="requirement">任务也需要</span>' : ''
    const gap = row.missing
      ? `<strong class="shortage">缺 ${number(row.missing)}</strong>${b('fill:' + row.key, '备齐', 'textlink')}`
      : '<strong class="ready">已备齐</strong>'
    return `<div class="material-row" data-material="${row.key}">
      <div class="material-info">
        ${b('value:' + row.id, itemLabel(row.id, item.abbr || item.en), 'ref-product', '查看' + item.name + '价值')}
        ${flags || shared ? '<div>' + flags + shared + '</div>' : ''}
      </div>
      ${aggregate ? '<div class="ref-chips">' + sources + '</div>' : ''}
      ${
        editable
          ? counter(row) + '<div class="material-gap">' + gap + '</div>'
          : '<strong class="material-total">× ' + number(row.total) + '</strong>'
      }
      </div>`
  }

  function bindCounters(root) {
    root.onchange = (e) => {
      const row = displayed.get(e.target.dataset.held)
      if (!row) return
      change(row, Number(e.target.value))
    }
    root.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target.dataset.held) e.target.blur()
    }
  }

  function prerequisites(stage) {
    const missing = plan.unmet(selected, level)
    const links = stage.requires.map((r) => {
      const met = !missing.includes(r)
      const symbol = icon(met ? 'circle-check' : 'circle-dashed', 14)
      const label = esc(stations[r.id].name) + ' ' + r.level + ' 级'
      return b(
        'source:' + r.id + ':' + r.level,
        symbol + label,
        'ref-chip ' + (met ? 'met' : 'pending'),
        label + (met ? ' · 已满足' : ' · 当前 ' + plan.current(r.id) + ' 级'),
      )
    })
    for (const s of stage.skills)
      links.push(`<span class="ref-chip">技能 · ${esc(s.name)} ${s.level} 级</span>`)
    for (const t of stage.traders)
      links.push(`<span class="ref-chip">商人 · ${esc(traders[t.id])} LL${t.level}</span>`)
    if (!links.length) return ''
    const extra = Object.entries(plan.prerequisites(selected))
    const prompt = extra.length
      ? b(
          'prerequisites',
          icon('plus', 14) + '补齐前置计划 (' + extra.length + ')',
          'textlink',
          extra.map(([id, n]) => stations[id].name + ' ' + n + ' 级').join('、'),
        )
      : ''
    return `<div class="station-line"><h3>升级前置</h3>${prompt}</div>
      <div class="ref-chips">${links.join('')}</div>
      ${stage.skills.length || stage.traders.length ? '<small>技能和商人等级请在游戏内核对。</small>' : ''}`
  }

  function details() {
    const panel = $('refDetail')
    const station = stations[selected]
    if (!station) {
      panel.innerHTML = ''
      return
    }
    const current = plan.current(selected),
      target = plan.target(selected)
    const levels = station.levels.map((s) => [s.level, s.level + ' 级'])
    const stage = station.levels[level - 1]
    const planned = level > current && level <= target
    const rows = plan.materials(selected, level)
    displayed.clear()
    const gaps = rows.filter((r) => r.missing).length
    const options = [[0, '未规划'], ...levels.filter(([n]) => n > current)]
    panel.innerHTML = `<div class="station-head">
      <div><strong>${esc(station.name)}</strong><small>${esc(station.en)}</small></div>
      <label>当前等级${select('currentLevel', '当前等级', [[0, '未建造'], ...levels], current)}</label>
      <label>目标等级${select('targetLevel', '目标等级', options, target)}</label>
      </div>
      <div class="station-line">
        <div class="ref-tabs">${levels
          .map(([n, label]) =>
            b('stage:' + n, (n <= current ? icon('check', 13) : '') + label, n === level ? 'active' : ''),
          )
          .join('')}</div>
        <span class="ref-duration">${icon('clock-3', 15)} ${duration(stage.time)}</span>
      </div>
      <div class="station-line stage-status">
        ${
          level <= current
            ? '<strong class="ready">本级已建成</strong>'
            : planned
              ? `<span>已规划至 ${target} 级 · 本级${gaps ? '还缺 ' + gaps + ' 项' : '材料已齐'}</span>`
              : '<span>查看 ' +
                level +
                ' 级要求</span>' +
                b('plan:' + level, icon('plus', 15) + '规划至 ' + level + ' 级', 'ref-small')
        }
      </div>
      ${prerequisites(stage)}
      <div class="station-line"><h3>本级材料 <span>${rows.length} 项</span></h3>
        ${planned ? b('materials', '查看合并清单' + icon('chevron-right', 15), 'textlink') : ''}</div>
      ${rows.map((m) => material(m, planned)).join('') || '<p class="ref-note">本级不需要材料。</p>'}`
    $('currentLevel').onchange = (e) => changeLevel('current', +e.target.value)
    $('targetLevel').onchange = (e) => changeLevel('target', +e.target.value)
    bindCounters(panel)
  }

  function facilities() {
    const text = query.trim().toLowerCase()
    const matches = text && new Set(data.find(text))
    const list = keys.filter((id) => {
      if (plannedOnly && !plan.target(id)) return false
      const s = stations[id]
      return (
        !text ||
        [s.name, s.en].some((n) => n.toLowerCase().includes(text)) ||
        s.levels.some((stage) => stage.materials.some((m) => matches.has(m.id)))
      )
    })
    if (!list.includes(selected)) {
      selected = list[0]
      if (selected) level = nextLevel(selected)
    }
    $('stationCount').textContent = '设施 ' + list.length
    $('planCount').textContent = '已规划 ' + Object.keys(plan.progress.targets).length
    $('refList').innerHTML =
      list
        .map((id) => {
          const s = stations[id],
            current = plan.current(id),
            target = plan.target(id)
          const bars = s.levels
            .map(({ level: n }) => `<i class="${n <= current ? 'built' : n <= target ? 'target' : ''}"></i>`)
            .join('')
          return `<button class="ref-row station-row" data-act="ref:station:${id}" data-id="${id}" aria-pressed="${selected === id}">
        <span><strong>${esc(s.name)}</strong><span class="level-bars">${bars}</span></span>
        <span class="${target ? 'gold' : 'muted'}">${current}${target ? ' → ' + target : ' / ' + s.levels.length}</span>
        ${icon('chevron-right', 14)}</button>`
        })
        .join('') || '<div class="empty">未找到设施<br>' + b('all', '查看全部', 'textlink') + '</div>'
    details()
  }

  function materials() {
    const all = plan.rows()
    const matches = new Set(
      data.find(
        materialQuery,
        all.map((r) => r.id),
      ),
    )
    const rows = all.filter((r) => (!missingOnly || r.missing) && matches.has(r.id))
    const list = $('refList')
    displayed.clear()
    $('planCount').textContent = `共 ${all.length} 项 · ${all.filter((r) => r.missing).length} 项未齐`
    list.innerHTML =
      rows.map((r) => material(r, true)).join('') ||
      `<div class="empty">${icon('wrench', 30)}<h3>${
        !all.length ? '暂无计划材料' : materialQuery ? '没有匹配的材料' : '已规划的材料全部备齐'
      }</h3>
        ${b('facilities', '查看设施升级', 'textlink')}</div>`
    bindCounters(list)
  }

  function notice() {
    if (!data.adjustments.length) return ''
    const names = data.adjustments.map(({ station, level, item }) =>
      [
        Object.hasOwn(stations, station) ? stations[station].name : '未知设施',
        level && level + ' 级',
        items[item]?.name,
      ]
        .filter(Boolean)
        .join(' '),
    )
    return `<div id="planNotice" role="status"><span>旧进度与当前资料不符，已按新要求预览，尚未覆盖存档。
      请核对${esc([...new Set(names)].join('、'))}。</span>${ui.btn('export', '导出原备份', 'textlink')}</div>`
  }

  function render() {
    const tabs = `<span class="ref-tabs">
      ${b('facilities', '设施升级', !aggregate ? 'active' : '')}
      ${b('materials', '备料清单', aggregate ? 'active' : '')}</span>`
    const filter = (cmd, label, active) =>
      b(cmd, icon(active ? 'square-check' : 'square', 16) + label, 'ref-toggle ' + (active ? 'gold' : ''))
    const toolbar = aggregate
      ? search('materialSearch', '搜索备料、中英文名或缩写', materialQuery) +
        filter('missing', '只看缺少', missingOnly)
      : search('stationSearch', '搜索设施或所需材料', query) + filter('planned', '只看已规划', plannedOnly)
    const content = aggregate
      ? '<div id="refList" class="material-list"></div>'
      : `<div class="ref-split"><div class="ref-results">
        <div class="ref-columns station-columns"><span id="stationCount"></span><span>当前 / 上限</span></div>
        <div id="refList"></div></div><div id="refDetail"></div></div>`
    frame(
      tabs,
      `${notice()}<div class="ref-toolbar">${toolbar}<span id="planCount" class="muted"></span></div>${content}`,
      icon('info', 15) +
        '手动记录。备料只用于已规划等级，与任务留存分开。请勿重复登记同一件物品。' +
        (aggregate ? '点设施名可分级调整。' : '金色虚线圆圈表示前置未满足。'),
    )
    if (aggregate) {
      $('materialSearch').oninput = (e) => {
        materialQuery = e.target.value
        materials()
        $('refList').scrollTop = 0
      }
      materials()
    } else {
      $('stationSearch').oninput = (e) => {
        query = e.target.value
        facilities()
        $('refList').scrollTop = 0
      }
      facilities()
      $('refList').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
    }
  }

  function persist() {
    data.adjustments = []
    $('planNotice')?.remove()
    ui.state().hideout = plan.progress
    ui.save()
  }

  function confirmChange(reason = '') {
    const notice = data.adjustments.length
      ? '按当前资料保存将移除不再适用的记录，并把超额备料降到需求上限。建议先导出原备份。'
      : ''
    return !(notice || reason) || confirm(notice + reason + '继续吗？')
  }

  function change(row, amount) {
    if (Number.isSafeInteger(amount) && amount !== row.held && confirmChange()) {
      plan.setHeld(row, amount)
      persist()
    }
    if (aggregate) materials()
    else details()
  }

  function changeLevel(field, n) {
    const building = field === 'current'
    const releasing = plan.releasedBy(selected, field, n)
    const reason = releasing.length
      ? (building ? '标为已建成' : '缩减计划') + '将移除对应等级的备料记录。'
      : ''
    if (!confirmChange(reason)) {
      details()
      return
    }
    if (building) plan.setCurrent(selected, n)
    else plan.setTarget(selected, n)
    level = building || !n ? nextLevel(selected) : n
    persist()
    facilities()
  }

  function action(cmd, key, arg) {
    const row = displayed.get(key)
    if (cmd === 'value') ui.go('market', { id: key })
    else if (cmd === 'station' || cmd === 'source') {
      selected = key
      level = arg ? +arg : nextLevel(key)
      if (cmd === 'source') {
        aggregate = plannedOnly = false
        query = ''
        render()
      } else facilities()
      inspect()
    } else if (cmd === 'stage') {
      level = +key
      details()
    } else if (cmd === 'plan') changeLevel('target', +key)
    else if (cmd === 'prerequisites') {
      if (!confirmChange()) return
      for (const [id, n] of Object.entries(plan.prerequisites(selected))) plan.setTarget(id, n)
      persist()
      facilities()
    } else if (cmd === 'fill') change(row, row.total)
    else if (cmd === 'less' || cmd === 'plus') change(row, row.held + (cmd === 'less' ? -1 : 1))
    else {
      if (cmd === 'materials' || cmd === 'facilities') aggregate = cmd === 'materials'
      if (cmd === 'missing') missingOnly = !missingOnly
      if (cmd === 'planned') plannedOnly = !plannedOnly
      if (cmd === 'all') {
        query = ''
        plannedOnly = false
      }
      showList()
      render()
    }
  }
  return { render, action }
}
