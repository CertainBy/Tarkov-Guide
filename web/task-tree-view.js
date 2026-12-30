import { taskGraph, taskRoute, treeLayout } from './task-tree.js'
import { conditionText } from './task-book.js'

const pitch = 254, step = 128, cardHeight = 76, top = 30
const centerX = col => (col + 0.5) * pitch
const labelHeight = 24
const startY = (row, layout) => top + row * step + layout.offsets[row] * labelHeight

// Route long links through the gutters, never through an intervening card.
const failureClass = states => states?.length === 1 && states[0] === 'failed' ? ' failure' : ''
function connector({ from, to, states }, layout) {
  const { positions, labels } = layout
  const a = positions.get(from), b = positions.get(to)
  const x = centerX(a.col), y = startY(a.row, layout) + cardHeight
  const end = centerX(b.col), bottom = startY(b.row, layout)
  const cross = a.col !== b.col
  const lane = x + (end < x ? -1 : 1) * (pitch / 2 - 8 + (a.row % 4) * 4)
  const approach = bottom - 34 - Math.max(0, (labels.get(to) || 0) - 1) * labelHeight
  const via = !cross && b.row === a.row + 1 ? '' : `V${y + 10} H${lane} V${approach} H${end}`
  return `<g class="tree-edge${cross ? ' cross' : ''}${states ? ' special' : ''}${failureClass(states)}">
    <path d="M${x} ${y} ${via} V${bottom - 3}" marker-end="url(#treeArrow)"/></g>`
}

function edgeLabel({ from, to, states, slot }, layout, graph, esc) {
  if (!states) return ''
  const { col, row } = layout.positions.get(to)
  const name = graph.byId.get(from).name
  const prefix = layout.labels.get(to) > 1 ? (name.length > 7 ? name.slice(0, 6) + '…' : name) + ' · ' : ''
  const text = prefix + conditionText(states)
  const width = Math.min(240, Math.max(56, text.length * 13 + 18))
  return `<g class="tree-label${failureClass(states)}" transform="translate(${centerX(col)} ${startY(row, layout) - 21 - slot * labelHeight})">
    <rect x="${-width / 2}" y="-10" width="${width}" height="20" rx="5"/>
    <text text-anchor="middle" y="4">${esc(text)}</text></g>`
}

export function createTaskTree({ $, icon, esc, modal, allTasks, status, statusNames, openDetail }) {
  let graph, layout, zoom, scroll, query, selection
  const controls = (id, name, label) =>
    `<button id="${id}" title="${label}" aria-label="${label}">${icon(name, 17)}</button>`

  function show(id) {
    selection = id
    query = ''
    zoom = 1
    scroll = null
    refresh(true)
  }

  function refresh(initial = false) {
    graph = taskGraph(allTasks())
    if (!graph.byId.has(selection)) selection = ''
    const searching = !initial && document.activeElement === $('treeQuery')
    if (!initial && $('treeCanvas')) remember()
    modal('任务树', `
      <div class="tree-tools">
        <span class="tree-hint">拖动画布平移 · 滚轮缩放 · 点击任务查看详情</span>
        <div class="tree-search">
          ${icon('search', 16)}
          <input type="search" id="treeQuery" aria-label="搜索全部任务" placeholder="搜索中英文任务名" autocomplete="off">
          <div id="treeResults" hidden></div>
        </div>
      </div>
      <div class="tree-workspace">
        <div id="treeCanvas" tabindex="0" aria-label="任务关系图，可拖动或使用方向键平移，滚轮缩放">
          <div id="treeSheet">
            <div id="treeHeaders"></div>
            <div id="treeWorld"></div>
          </div>
        </div>
      </div>
      <div class="tree-foot">
        <span id="treeCount" role="status"></span>
        <span class="tree-key">默认需完成 · <span>特殊条件</span> · <span>失败分支</span> · 虚线跨商人</span>
        <div class="tree-zoom">
          ${controls('treeMinus', 'minus', '缩小')}
          <button id="treeScale" title="恢复原始比例"></button>
          ${controls('treePlus', 'plus', '放大')}
          ${controls('treeReset', 'scan', '适应宽度')}
        </div>
      </div>`, 'task-tree')
    bindCanvas()
    draw()
    if (searching) $('treeQuery').focus()
  }

  function card(id, { col, row }) {
    const task = graph.byId.get(id)
    const state = status(id)
    const label = statusNames(task)[state]
    const level = task.level ? 'Lv.' + task.level : task.trader
    const conditions = task.statusNeeds?.map(r => (graph.byId.get(r.id)?.name || r.id) + ' ' + conditionText(r.states))
    const title = [task.name, task.en, task.trader, label, ...(conditions || [])].filter(Boolean).join(' · ')
    return `<button class="tree-node ${state}" data-node="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}"
      style="left:${centerX(col)}px;top:${startY(row, layout)}px;height:${cardHeight}px">
      <strong>${esc(task.name)}</strong>
      <span><small>${esc(level)}</small><span>${label}</span></span>
    </button>`
  }

  function draw() {
    layout = treeLayout(graph)
    const { columns, positions, edges, offsets } = layout
    const world = $('treeWorld')
    const count = [...positions.keys()].filter(id => status(id) === 'active').length
    $('treeCount').textContent = positions.size + ' 项任务 · ' + count + ' 进行中'
    $('treeHeaders').innerHTML = [...columns].map(([name, column]) =>
      `<span title="${esc(name)}"><b>${esc(name)}</b><small>${column.occupied.size}</small></span>`).join('')
    world.style.width = pitch * columns.size + 'px'
    world.style.height = step * offsets.length + (offsets.at(-1) || 0) * labelHeight + 'px'
    world.innerHTML = `<svg aria-hidden="true" width="100%" height="100%">
      <defs><marker id="treeArrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
        <path d="M0 0 L6 3 L0 6Z" fill="context-stroke"/></marker></defs>
      ${edges.map(edge => connector(edge, layout)).join('')}
      ${edges.map(edge => edgeLabel(edge, layout, graph, esc)).join('')}</svg>
      ${Array.from(positions, ([id, point]) => card(id, point)).join('')}`
    resize()
    if (scroll) $('treeCanvas').scrollTo(scroll.x, scroll.y)
    else if (selection) locate(selection)
    else home()
    bindHighlight(world)
  }

  function remember() {
    scroll = { x: $('treeCanvas').scrollLeft, y: $('treeCanvas').scrollTop }
  }

  function resize() {
    const sheet = $('treeSheet')
    sheet.style.setProperty('--half-column', pitch * zoom / 2 + 'px')
    sheet.style.width = layout.columns.size * pitch * zoom + 'px'
    sheet.style.height = $('treeWorld').offsetHeight * zoom + $('treeHeaders').offsetHeight + 'px'
    $('treeWorld').style.transform = `scale(${zoom})`
    $('treeScale').textContent = Math.round(zoom * 100) + '%'
  }

  function home() {
    const canvas = $('treeCanvas'), sheet = $('treeSheet')
    const spare = Math.max(0, canvas.clientWidth - sheet.offsetWidth)
    canvas.scrollTo(sheet.offsetLeft - spare / 2, 0)
  }

  function fitWidth() {
    return Math.min(1, ($('treeCanvas').clientWidth - 2) / (pitch * layout.columns.size))
  }

  function scale(value, x, y) {
    const canvas = $('treeCanvas')
    x ??= canvas.clientWidth / 2
    y ??= canvas.clientHeight / 2
    const sheet = $('treeSheet')
    const originX = (x + canvas.scrollLeft - sheet.offsetLeft) / zoom
    const originY = (y + canvas.scrollTop - $('treeHeaders').offsetHeight) / zoom
    zoom = Math.max(Math.min(0.25, fitWidth()), Math.min(1.8, value))
    resize()
    canvas.scrollTo(originX * zoom - x + sheet.offsetLeft, originY * zoom - y + $('treeHeaders').offsetHeight)
  }

  function locate(id) {
    const { col, row } = layout.positions.get(id)
    const canvas = $('treeCanvas')
    canvas.scrollTo($('treeSheet').offsetLeft + centerX(col) * zoom - canvas.clientWidth / 2,
      (startY(row, layout) + cardHeight / 2) * zoom - (canvas.clientHeight - $('treeHeaders').offsetHeight) / 2)
  }

  function bindHighlight(world) {
    const nodes = new Map(Array.from(world.querySelectorAll('.tree-node'), node => [node.dataset.node, node]))
    const links = world.querySelectorAll('.tree-edge')
    let highlighted = new Set(), leaveTimer, current
    function highlight(id) {
      clearTimeout(leaveTimer)
      if (current === id) return
      current = id
      const next = new Set()
      if (id) {
        const route = taskRoute(graph, id)
        for (const key of route.ids) next.add(nodes.get(key))
        layout.edges.forEach((edge, i) => {
          if (route.includesEdge(edge)) next.add(links[i])
        })
      }
      // Keep the shared part of two routes lit as the pointer crosses the gap.
      for (const el of highlighted) if (!next.has(el)) el.classList.remove('lit')
      for (const el of next) if (!highlighted.has(el)) el.classList.add('lit')
      highlighted = next
    }
    const enter = e => {
      const node = e.target.closest('.tree-node')
      if (node && !node.contains(e.relatedTarget)) highlight(node.dataset.node)
    }
    const leave = e => {
      const node = e.target.closest('.tree-node')
      if (!node || node.contains(e.relatedTarget)) return
      clearTimeout(leaveTimer)
      leaveTimer = setTimeout(() => {
        if (!world.isConnected) return
        const currentNode = world.querySelector('.tree-node:hover') || world.querySelector('.tree-node:focus-visible')
        highlight(currentNode?.dataset.node || selection)
      }, 140)
    }
    world.addEventListener('pointerover', enter)
    world.addEventListener('pointerout', leave)
    world.addEventListener('focusin', enter)
    world.addEventListener('focusout', leave)
    nodes.get(selection)?.classList.add('selected')
    highlight(selection)
    bindSearch(id => {
      nodes.get(selection)?.classList.remove('selected')
      selection = id
      nodes.get(id).classList.add('selected')
      highlight(id)
    })
  }

  function bindCanvas() {
    const canvas = $('treeCanvas')
    const world = $('treeWorld')
    $('treePlus').onclick = () => scale(zoom * 1.2)
    $('treeMinus').onclick = () => scale(zoom / 1.2)
    $('treeScale').onclick = () => scale(1)
    $('treeReset').onclick = () => {
      scale(fitWidth())
      home()
    }
    canvas.onwheel = e => {
      if (e.shiftKey || e.deltaX) return
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      scale(zoom * Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top)
    }
    let drag
    canvas.onpointerdown = e => {
      if (e.button !== 0 || e.target.closest('button')) return
      if (e.target === canvas && (e.offsetX >= canvas.clientWidth || e.offsetY >= canvas.clientHeight)) return
      canvas.setPointerCapture(e.pointerId)
      drag = { x: canvas.scrollLeft + e.clientX, y: canvas.scrollTop + e.clientY }
      canvas.classList.add('dragging')
    }
    canvas.onpointermove = e => {
      if (drag) canvas.scrollTo(drag.x - e.clientX, drag.y - e.clientY)
    }
    canvas.onlostpointercapture = () => {
      drag = null
      canvas.classList.remove('dragging')
    }
    world.onclick = e => {
      const id = e.target.closest('button')?.dataset.node
      if (!id) return
      remember()
      selection = id
      openDetail(id)
    }
  }

  function clearSearch() {
    query = $('treeQuery').value = ''
    $('treeResults').hidden = true
  }

  function bindSearch(select) {
    const input = $('treeQuery'), results = $('treeResults')
    input.value = query
    const choose = id => {
      clearSearch()
      locate(id)
      select(id)
      $('treeCanvas').focus()
    }
    input.oninput = input.onfocus = () => {
      query = input.value.trim().toLowerCase()
      results.hidden = !query
      if (!query) return
      const matches = [...graph.byId.values()].filter(t =>
        (t.name + ' ' + t.en).toLowerCase().includes(query))
      results.innerHTML = matches.map(t =>
        `<button data-result="${esc(t.id)}">${esc(t.name)}<small>${esc(t.trader)}</small></button>`).join('') ||
        '<p>没有找到匹配的任务</p>'
      results.scrollTop = 0
      const first = matches[0]
      if (first) locate(first.id)
    }
    results.onclick = e => {
      const id = e.target.closest('button')?.dataset.result
      if (id) choose(id)
    }
    input.parentElement.onfocusout = e => {
      if (!input.parentElement.contains(e.relatedTarget)) results.hidden = true
    }
    input.parentElement.onkeydown = e => {
      if (e.key === 'Escape' && !results.hidden) {
        e.preventDefault()
        clearSearch()
        input.focus()
      } else if (e.key === 'Enter' && e.target === input && !results.hidden && results.firstElementChild?.dataset.result && !e.isComposing) {
        choose(results.firstElementChild.dataset.result)
      }
    }
  }
  return { show, refresh }
}
