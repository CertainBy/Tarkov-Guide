import { goalEvidence, localStamp, resumeLog, setProgress } from './core.js'
import { locations } from './landmarks.js'
import { categoryOf, mapScope, matchesMap, orderTasks } from './task-book.js'
import { createTaskTree } from './task-tree-view.js'
import { taskLog } from './story-log.js'

const categories = {
  all: '全部类型', story: '主线剧情', trader: '商人', special: '特殊',
  daily: '日常 / 重复', custom: '自建', unknown: '未收录',
}

export function createTaskManual({
  ui: { $, btn, icon, esc, tool, modal, dlg }, maps, gallery, taskProgress, getSyncModel, taskCatalogSummaryText,
  walkthroughOf = () => null,
  book: { status, statusNames, allTasks, task, manual, pinned, checked, count },
  getModel, save, refresh, appConfirm, showGoal,
}) {
  let filter = 'active'
  let category = 'all'
  let q = ''
  let taskMap = ''
  let expanded = ''
  let returnTo = 'list'
  let detailNeedsRefresh = false
  const expandedDoneGoals = new Set()
  const expandedWalkthroughs = new Set()
  const tree = createTaskTree({
    $, icon, esc, modal, allTasks, status, statusNames,
    openDetail(id) {
      returnTo = 'tree'
      detail(id)
    },
  })
  const destinations = {
    panel: { label: '回到地图', go: () => dlg.close() },
    tree: { label: '返回任务树', go: tree.refresh },
    list: { label: '返回列表', go: taskList },
  }

  // The tree and its detail share one dialog. Only dismiss the current layer.
  dlg.addEventListener('cancel', e => {
    if (returnTo !== 'tree' || !$('taskstate')) return
    e.preventDefault()
    tree.refresh()
  })
  dlg.addEventListener('close', () => {
    detailNeedsRefresh = false
  })

  function refreshView() {
    if (!dlg.open) return
    if ($('treeCanvas')) return tree.refresh()
    if ($('taskrows')) {
      renderRows(true)
      updateTaskManualSyncBar()
    } else if ($('taskstate') && expanded) {
      if (document.activeElement === $('note')) detailNeedsRefresh = true
      else if (task(expanded)) detail(expanded, true)
      else taskList()
    }
  }

  function renderTaskManualStatusText() {
    const { taskCatalogBusy, taskLogBusy, taskCatalogNotice, taskLogNotice, lastSyncNoticeSource, desktopPrefs } = getSyncModel()
    if (taskCatalogBusy) return { cls: 'muted', text: '正在从 Tarkov.dev 更新任务资料…' }
    if (taskLogBusy) return { cls: 'muted', text: '正在同步本机任务进度…' }
    if (taskCatalogNotice.cls === 'red' && taskLogNotice.cls !== 'red') return taskCatalogNotice
    if (taskLogNotice.cls === 'red' && taskCatalogNotice.cls !== 'red') return taskLogNotice
    if (lastSyncNoticeSource === 'catalog' && taskCatalogNotice.text) return taskCatalogNotice
    if (lastSyncNoticeSource === 'log' && taskLogNotice.text) return taskLogNotice
    if (taskCatalogNotice.text) return taskCatalogNotice
    if (taskLogNotice.text) return taskLogNotice
    const modeText = desktopPrefs.taskLogAutoRefresh !== false ? '日志自动同步' : '日志手动同步'
    const pendingText = taskProgress.pending > 0 ? ' · 有 ' + taskProgress.pending + ' 项待同步' : ''
    return { cls: taskProgress.pending > 0 ? 'gold' : 'muted', text: modeText + pendingText }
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
      '</div><div class="task-sync-info"><p id="taskSyncStatus" class="task-sync-status muted" role="status"></p>' +
      '<small id="manualCatalogSummary"></small></div>'
    return bar
  }
  function updateTaskManualSyncBar() {
    const bar = ensureTaskManualSyncBarDom()
    if (!bar) return
    const { desktopPrefs, taskLogBusy, taskCatalogBusy } = getSyncModel()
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
      logBtn.className = 'sync-chip' + (taskProgress.pending > 0 ? ' has-pending' : '')
      const lbl = logBtn.querySelector('.btn-label')
      if (lbl) {
        lbl.textContent = taskLogBusy
          ? '同步中…'
          : '刷新进度' + (taskProgress.pending > 0 ? ' (' + taskProgress.pending + ')' : '')
      }
      const dot = logBtn.querySelector('.pending-dot')
      if (dot) dot.hidden = taskProgress.pending <= 0
    }
    const catBtn = $('taskSyncCatalogBtn')
    if (catBtn) {
      catBtn.disabled = taskCatalogBusy
      const lbl = catBtn.querySelector('.btn-label')
      if (lbl) lbl.textContent = taskCatalogBusy ? '更新中…' : '更新资料'
    }
    const statusEl = $('taskSyncStatus')
    $('manualCatalogSummary').textContent = taskCatalogSummaryText()
    if (statusEl) {
      const statusInfo = renderTaskManualStatusText()
      statusEl.className = 'task-sync-status ' + statusInfo.cls
      statusEl.textContent = statusInfo.text
    }
  }

  function taskList() {
    expanded = ''
    modal(
      '任务手册',
      '<div class="bar"><input id="query" placeholder="搜索任务、商人或目标…" aria-label="搜索任务" value="' +
        esc(q) +
        '"><select id="taskmap" aria-label="按地图筛选"><option value="">全部地图</option>' +
        Object.keys(locations).concat('general', 'unknown')
          .map(
            (k) =>
              '<option value="' +
              k +
              '" ' +
              (k === taskMap ? 'selected' : '') +
              '>' +
              (k === 'general' ? '仅通用任务' : k === 'unknown' ? '地图未收录' : maps[k].name) +
              '</option>',
          )
          .join('') +
        '</select>' +
        btn('newtask', icon('plus', 16) + '自建任务', 'primary') +
        '</div><div id="taskSyncBar" class="task-sync-bar"></div>' +
        '<div id="taskCategories" role="group" aria-label="任务类型"></div>' +
        '<div class="filters" id="filters"></div><div id="taskrows"></div>',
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
  function mapLabel(t) {
    if (mapScope(t) === 'general') return '通用 · 不限地图'
    if (!t.maps.length) return '地图未收录'
    return t.maps.map((k) => maps[k].name).join(' / ')
  }

  function renderRows(keepScroll = false) {
    const any = allTasks()
    if (!keepScroll) $('taskrows').scrollTop = 0
    $('taskCategories').innerHTML = Object.entries(categories)
      .map(([key, label]) => btn('category:' + key, label, 'sync-chip' + (category === key ? ' on' : ''),
        '', ' aria-pressed="' + (category === key) + '"'))
      .join('')
    const matches = any.filter(
      (t) =>
        (category === 'all' || categoryOf(t) === category) &&
        matchesMap(t, taskMap) &&
        (!q.trim() ||
          [t.name, t.en, t.trader, t.description, ...t.goals.map((g) => g.name)]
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
    const activeFirst = filter === 'all' && category !== 'story'
    const list = orderTasks(matches.filter((t) => test(t, filter)), getModel().state.pins, activeFirst ? status : undefined)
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
              esc(mapLabel(t)) +
              '</small></div><span class="muted">' +
              line +
              '</span><span class="state ' +
              st +
              '">' +
              statusNames(t)[st] +
              '</span>' +
              icon('chevron-right', 16),
            'row',
          )
        })
        .join('') ||
      '<div class="empty"><p>' +
        (category === 'daily' && !matches.length
          ? '暂无匹配的日常或重复任务。日志只记录部分模板，可点「自建任务」补记目标。'
          : '当前筛选下没有任务。') + '</p>' +
        btn('clear-filters', '查找全部任务', 'textlink') +
        '</div>'
  }
  function statusSource(t, st, state) {
    const names = statusNames(t)
    if (t.manualOnly) return '<p class="muted">进度需手动记录，游戏日志不会自动更新此项。</p>'
    if (t.custom) return '<p class="muted">本机手动记录 · ' + names[st] + '</p>'
    const log = taskLog(state.log, t.id)
    const marked = state.manual[t.id]?.status
    const source = log?.inferredFrom
      ? 'PvE 日志线索：' + esc(log.inferredFrom) + ' · 章节是否完成未知'
      : '最新 PvE 日志：' + (log ? names[log.status] : '暂无记录')
    return '<p class="muted task-source">' +
      (marked ? '手动标记：' + names[st] + '　' : t.logId && !log && st === 'active' ? '已勾选小目标　' : '') +
      source + (log?.stamp ? ' · ' + esc(log.stamp.slice(0, 19)) : '') +
      (marked ? btn('resume-log', '恢复日志同步', 'textlink', '清除手动状态，保留目标记录、固定和笔记') : '') +
      '</p>' +
      (t.logId ? '<p class="muted">日志可能缺少章节通知。可手动更正目标和记录分支。</p>' : '')
  }
  function goalSource(t, g, state, goalAttr) {
    if (!t.logId) return ''
    const evidence = goalEvidence(state, t.id, g)
    if (!evidence) return ''
    const override = Object.hasOwn(state.manual[t.id]?.ticks || {}, g.id)
    return '<p class="muted goal-source">' +
      (override ? '已手动更正 · 日志来源 ' : '日志推断 · ') + esc(evidence.name) + ' · ' + esc(evidence.stamp.slice(0, 19)) +
      (override ? btn('resume-goal', '恢复推断', 'textlink', '恢复此目标的日志推断', goalAttr) : '') +
      '</p>'
  }
  function taskInfo(t, entry) {
    if (t.custom) return ''
    const choices = t.category === 'story' ? t.choices : null
    const selected = choices?.find((c) => c.id === entry?.choice)
    return (t.description ? '<p class="task-description">' + esc(t.description) + '</p>' : '') +
      (t.requirements?.length ? '<h3>任务条件</h3><ul class="requirements">' +
        t.requirements.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' : '') +
      (choices?.length ? '<h3>分支 / 结局</h3><select id="taskChoice" aria-label="分支或结局">' +
        '<option value="">未设置</option>' +
        (entry?.choice && !selected
          ? '<option value="' + esc(entry.choice) + '" selected disabled>未收录的选择 · ' + esc(entry.choice) + '</option>'
          : '') +
        choices.map((c) => '<option value="' + esc(c.id) + '"' + (c === selected ? ' selected' : '') +
          '>' + esc(c.label) + '</option>').join('') + '</select>' +
        (selected ? '<p class="task-description">' + esc(selected.description) + '</p>' : '') : '')
  }
  function neededKeys(t) {
    const { items } = getModel()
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
  function renderWalkthrough(t) {
    const wt = walkthroughOf(t.id)
    if (!wt) return ''
    const equipHtml = wt.equipment.length
      ? '<div class="walkthrough-block walkthrough-equipment"><div class="walkthrough-label">必带装备与道具</div><div class="walkthrough-chips">' +
        wt.equipment.map((item) => '<span>' + esc(item) + '</span>').join('') +
        '</div></div>'
      : ''
    const collapsible = wt.steps.length > 4
    const isOpen = !collapsible || expandedWalkthroughs.has(t.id)
    const shownSteps = isOpen ? wt.steps : wt.steps.slice(0, 3)
    const stepsHtml = wt.steps.length
      ? '<ol class="walkthrough-steps">' +
        shownSteps.map((s) => '<li>' + esc(s) + '</li>').join('') +
        '</ol>' +
        (collapsible
          ? '<button type="button" class="walkthrough-toggle" data-act="toggle-walkthrough" data-task-id="' +
            esc(t.id) +
            '" aria-expanded="' +
            String(isOpen) +
            '">' +
            (isOpen ? '收起攻略' : '展开完整攻略（共 ' + wt.steps.length + ' 步）') +
            '</button>'
          : '')
      : ''
    const warningsHtml = wt.warnings.length
      ? '<div class="walkthrough-block walkthrough-warnings"><div class="walkthrough-label">避坑与注意事项</div><ul>' +
        wt.warnings.map((w) => '<li>' + esc(w) + '</li>').join('') +
        '</ul></div>'
      : ''
    return (
      '<section class="task-walkthrough" data-task-id="' +
      esc(t.id) +
      '"><h3>任务攻略</h3>' +
      equipHtml +
      stepsHtml +
      warningsHtml +
      '</section>'
    )
  }
  function detail(id, keep = false) {
    const { state, byId } = getModel()
    const t = task(id)
    if (!t) return
    const detailGuides = gallery.detailGuides(t)
    expanded = id
    detailNeedsRefresh = false
    const old = keep ? $('inside')?.scrollTop : 0,
      st = status(id)
    modal(
      esc(t.name),
      (returnTo === 'tree' ? btn('backlist', icon('arrow-left', 16) + destinations.tree.label, 'textlink') : '') +
        '<p class="muted">' +
        [t.trader, t.en, t.level ? '等级 ≥ ' + t.level : '', mapLabel(t)].filter(Boolean).map(esc).join(' · ') +
        '</p><div class="bar">' +
        btn(
          'pin:' + id,
          icon(pinned(t) ? 'pin-off' : 'pin', 16) + (pinned(t) ? '取消固定' : '固定到本局'),
          'secondary',
        ) +
        '<select id="taskstate" aria-label="任务状态">' +
        Object.entries(statusNames(t))
          .map(([v, n]) => '<option value="' + v + '" ' + (v === st ? 'selected' : '') + '>' + n + '</option>')
          .join('') +
        '</select>' +
        gallery.wikiButton(t, t.manualOnly || t.logId ? '参考资料' : 'Wiki 攻略') +
        (returnTo === 'tree' ? '' : btn('tree-locate', icon('waypoints', 16) + '在任务树中定位', 'secondary')) +
        '</div>' +
        statusSource(t, st, state) +
        taskInfo(t, state.manual[id]) +
        neededKeys(t) +
        renderWalkthrough(t) +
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
              ? full && !expandedDoneGoals.has(`${t.id}:${g.id}`)
                ? `<button type="button" class="goal-guides-toggle" data-act="toggle-goal-guides" data-task-id="${esc(t.id)}" data-goal-id="${esc(g.id)}" aria-expanded="false">展开实景图（${goalSlides.length} 张）</button>`
                : gallery.renderGuideCards(goalSlides, 'goal', g.id, t.wikiLink || '') + (full ? `<button type="button" class="goal-guides-toggle" data-act="toggle-goal-guides" data-task-id="${esc(t.id)}" data-goal-id="${esc(g.id)}" aria-expanded="true">收起实景图（${goalSlides.length} 张）</button>` : '')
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
              goalSource(t, g, state, goalAttr) +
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
        (detailGuides.taskLevel.length ? '<section class="task-level-guides"><h3>任务实景参考（共 ' + detailGuides.taskLevel.reduce((sum, entry) => sum + entry.images.length, 0) + ' 张）</h3>' + gallery.renderGuideCards(detailGuides.taskLevel.flatMap((entry) => entry.images.map((image) => ({ entry, image }))), 'task', '', t.wikiLink || '') + '</section>' : '') +
        (t.needs?.length
          ? '<h3>已知前置</h3>' +
            t.needs
              .map((k) =>
                byId.has(k)
                  ? btn('related:' + k, esc(task(k).name) + ' · ' + statusNames(task(k))[status(k)], 'textlink')
                  : '',
              )
              .join(' ')
          : '') +
        '<h3>我的笔记</h3><textarea id="note" rows="3" placeholder="记录钥匙、剩余物品或地点…" aria-label="我的笔记">' +
        esc(state.manual[id]?.note) +
        '</textarea><div class="formactions">' +
        btn(
          'backlist',
          destinations[returnTo].label,
          'secondary',
        ) +
        btn(
          'complete',
          st === 'done' ? '改回进行中' : t.manualOnly || t.logId || t.custom ? '标为完成' : '已交付，标为完成',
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
    if ($('taskChoice')) $('taskChoice').onchange = (e) => {
      const choice = e.target.value
      if (choice) manual(id).choice = choice
      else delete manual(id).choice
      save()
      detail(id, true)
    }
    $('inside').scrollTop = old || 0
  }

  function setStatus(id, st) {
    const entry = manual(id)
    entry.status = st
    entry.at = localStamp()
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
    if (!t.logId && status(t.id) !== 'active') {
      m.status = 'active'
      m.at = localStamp()
    }
    refresh()
    detail(t.id, true)
  }
  function addTask() {
    const { key } = getModel()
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

  function action(cmd, id, arg, triggerEl) {
    const { state, key } = getModel()
    switch (cmd) {
      case 'toggle-walkthrough': {
        const tid = triggerEl?.dataset?.taskId
        if (!tid) break
        if (expandedWalkthroughs.has(tid)) expandedWalkthroughs.delete(tid)
        else expandedWalkthroughs.add(tid)
        detail(expanded, true)
        break
      }
      case 'toggle-goal-guides': {
        const entry = triggerEl?.dataset
        const goal = entry?.taskId + ':' + entry?.goalId
        if (expandedDoneGoals.has(goal)) expandedDoneGoals.delete(goal)
        else expandedDoneGoals.add(goal)
        detail(expanded, true)
        break
      }
      case 'task-tree':
        tree.show()
        break
      case 'tree-locate':
        tree.show(expanded)
        break
      case 'tasks':
        category = 'all'
        filter = !state.pins.length && allTasks().some((t) => status(t.id) === 'active') ? 'active' : 'all'
        q = taskMap = ''
        taskList()
        break
      case 'maptasks':
      case 'clear-filters':
        category = 'all'
        filter = 'all'
        taskMap = cmd === 'maptasks' ? key : ''
        q = ''
        taskList()
        break
      case 'filter':
        filter = id
        renderRows()
        break
      case 'category':
        category = id
        filter = 'all'
        renderRows()
        break
      case 'resume-log':
        resumeLog(state, expanded)
        refresh()
        detail(expanded, true)
        break
      case 'resume-goal': {
        const goal = triggerEl?.dataset.goalId
        const ticks = state.manual[expanded]?.ticks
        if (ticks && goal) delete ticks[goal]
        refresh()
        detail(expanded, true)
        break
      }
      case 'open':
      case 'detail':
        returnTo = cmd === 'open' ? 'list' : 'panel'
        detail(id)
        break
      case 'related':
        detail(id)
        break
      case 'backlist':
        destinations[returnTo].go()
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
        category = 'custom'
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
        showGoal(t, g, arg, points[0])
        break
      }
      default:
        return false
    }
    return true
  }

  return { action, updateTaskManualSyncBar, refreshView, get expanded() { return expanded } }
}
