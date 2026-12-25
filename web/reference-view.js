import { searchIndex } from './catalog.js'
import { marketView } from './market-view.js'
import { equipmentView } from './equipment-view.js'

const pages = { market: marketView, equipment: equipmentView }
const titles = { market: '物品价值', equipment: '弹药与护甲' }
const numeric = new Intl.NumberFormat('zh-CN')
const number = (n) => (Number.isFinite(n) ? numeric.format(n) : '—')
const rub = (n) => (Number.isFinite(n) ? '₽' + number(n) : '暂无报价')
const localTime = (stamp) =>
  stamp
    ? new Date(stamp).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '时间未知'

export function referenceView(services) {
  const {
    $,
    json,
    esc,
    icon,
    btn,
    modal,
    items: questItems,
    bridge = window.tarkovGuide,
  } = services
  const getQuestItems = typeof questItems === 'function' ? questItems : () => questItems
  const b = (action, text, cls, label) => btn('ref:' + action, text, cls, label)
  let library, data, page
  let history = []
  const dialog = $('dialog')
  let expiryTimer

  function mergeQuestItems(baseItems) {
    const merged = { ...baseItems }
    for (const [id, item] of Object.entries(getQuestItems())) {
      if (merged[id]) {
        merged[id] = {
          ...merged[id],
          name: item.name || merged[id].name,
          en: item.en || merged[id].en,
          short: item.short || merged[id].short,
        }
      } else {
        merged[id] = { ...item, group: '任务专用' }
      }
    }
    return merged
  }

  function rebuildCatalog(target) {
    if (!target) return
    target.items = mergeQuestItems(target.baseItems)
    target.find = searchIndex(target.items, target.ammo, target.armor)
    target.catalogRevision = (target.catalogRevision || 0) + 1
  }

  function checkPrices() {
    if (dialog.open && $('priceClock')) page.checkAge()
  }
  function scheduleExpiry(at) {
    clearTimeout(expiryTimer)
    if (Number.isFinite(at)) expiryTimer = setTimeout(checkPrices, Math.max(1, at - Date.now()))
  }
  window.addEventListener('focus', checkPrices)
  dialog.addEventListener('close', () => clearTimeout(expiryTimer))

  async function load() {
    const [raw, prices, basePreviews, more] = await Promise.all([
      json('reference.json'),
      bridge
        .getPrices()
        .catch(() => json('prices.json'))
        .catch(() => ({ prices: {} })),
      json('previews.json').catch(() => ({})),
      json('reference-previews.json').catch(() => ({})),
    ])
    const baseItems = raw.items
    const mergedItems = mergeQuestItems(baseItems)
    return {
      ...raw,
      baseItems,
      items: mergedItems,
      catalogRevision: 1,
      prices,
      images: { ...basePreviews, ...more },
      find: searchIndex(mergedItems, raw.ammo, raw.armor),
    }
  }

  function resources() {
    library ??= load().catch((e) => {
      library = null
      throw e
    })
    return library
  }

  function thumbnail(id) {
    const src = data.images[id]
    const fallback = data.armor[id] ? 'shield' : data.ammo[id] ? 'target' : 'backpack'
    return (
      '<span class="item-image">' +
      (src ? '<img alt="" src="data:image/webp;base64,' + src + '">' : icon(fallback, 20)) +
      '</span>'
    )
  }

  function itemLabel(id, subtitle) {
    const item = data.items[id]
    return (
      thumbnail(id) +
      `<span class="item-copy"><strong>${esc(item.name)}</strong>
      <small>${esc(subtitle ?? item.en)}</small></span>`
    )
  }

  function select(id, label, options, value = '') {
    return `<select id="${id}" aria-label="${esc(label)}" title="${esc(label)}">${options
      .map(
        ([key, text]) =>
          `<option value="${esc(key)}" ${String(value) === String(key) ? 'selected' : ''}>${esc(text)}</option>`,
      )
      .join('')}</select>`
  }

  function search(id, label, value) {
    return `<label class="ref-search">${icon('search', 17)}
      <input id="${id}" type="search" autocomplete="off" aria-label="${esc(label)}"
        placeholder="${esc(label)}" value="${esc(value)}"></label>`
  }

  function frame(tools, content, footer = '') {
    const parent = history.length ? titles[history.at(-1).kind] : ''
    const back = parent ? b('back', icon('arrow-left'), 'square', '返回' + parent) : ''
    const list = b('list', icon('chevron-left'), 'square ref-list-back', '返回结果')
    modal(
      back + list + titles[page.kind] + tools,
      content + (footer ? '<div class="ref-foot">' + footer + '</div>' : ''),
      'reference ' + page.kind + (page.inspect ? ' inspect' : ''),
    )
  }

  function inspect() {
    page.inspect = true
    dialog.classList.add('inspect')
    $('refDetail').scrollTop = 0
  }

  function selectRow(id) {
    const list = $('refList')
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false')
    list.querySelector('[data-id="' + CSS.escape(id) + '"]')?.setAttribute('aria-pressed', 'true')
    inspect()
  }

  // The user can close and reopen a different item while the shared quote request is in flight.
  async function updatePrices() {
    if (data.updating) return
    data.updating = true
    data.priceMessage = '正在获取 PvE 报价…'
    page.timestamp()
    try {
      const next = await bridge.updatePrices()
      if (!next?.asOf || !next?.prices) throw Error()
      data.prices = next
      data.priceMessage = '已更新 · 最新扫描 ' + localTime(next.asOf)
    } catch {
      data.priceMessage = '更新失败，保留本地报价 · ' + localTime(data.prices.asOf)
    } finally {
      data.updating = false
      if (dialog.open && $('priceClock')) {
        page.timestamp()
        page.sync()
      }
    }
  }

  function showList() {
    page.inspect = false
    dialog.classList.remove('inspect')
  }

  function remember() {
    page.scroll = [$('refList')?.scrollTop, $('refDetail')?.scrollTop]
  }

  function restore() {
    page.render()
    if (page.scroll) {
      for (const [i, id] of ['refList', 'refDetail'].entries())
        if ($(id)) $(id).scrollTop = page.scroll[i] || 0
    }
  }

  function go(kind, options = {}) {
    if (page) {
      remember()
      history.push(page)
    }
    const ui = {
      ...services,
      data,
      b,
      thumbnail,
      itemLabel,
      search,
      select,
      frame,
      inspect,
      selectRow,
      showList,
      go,
      number,
      rub,
      localTime,
      scheduleExpiry,
    }
    page = { kind, inspect: !!options.id, ...pages[kind](ui, options) }
    restore()
  }

  async function show(kind, options) {
    modal(titles[kind], '<p id="refLoading" role="status">正在读取本地资料…</p>')
    const marker = $('refLoading')
    try {
      data = await resources()
      if (!dialog.open || marker !== $('refLoading')) return
      history = []
      page = null
      go(kind, options)
    } catch (err) {
      console.error(err)
      if (marker === $('refLoading')) marker.textContent = '本地资料读取失败，请检查资料文件和备份后重试。'
    }
  }

  function action(cmd, ...args) {
    if (cmd === 'back' && history.length) {
      page = history.pop()
      restore()
    } else if (cmd === 'list') {
      showList()
    } else if (cmd === 'update') updatePrices()
    else page.action(cmd, ...args)
  }

  function sync() {
    if (!data) return
    page?.sync?.()
  }

  function updateCatalog() {
    if (data) {
      rebuildCatalog(data)
      if (dialog.open && page && ($('refList') || $('refDetail'))) page.sync?.()
    } else if (library) {
      void library.then((loaded) => {
        rebuildCatalog(loaded)
        if (data === loaded && dialog.open && page && ($('refList') || $('refDetail'))) page.sync?.()
      }).catch(() => {})
    }
  }
  return { show, restore, sync, updateCatalog, action }
}
