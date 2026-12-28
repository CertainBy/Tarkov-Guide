import { searchIndex } from './catalog.js'
import { marketView } from './market-view.js'
import { priceUpdateLabel } from './market.js'
import { equipmentView } from './equipment-view.js'
import { formatDateTime } from './time.js'

const pages = { market: marketView, equipment: equipmentView }
const titles = { market: '物品价值', equipment: '弹药与护甲' }
const ITEM_ID_RE = /^[a-z0-9]{24}$/
const numeric = new Intl.NumberFormat('zh-CN')
const number = (n) => (Number.isFinite(n) ? numeric.format(n) : '—')
const rub = (n) => (Number.isFinite(n) ? '₽' + number(n) : '暂无报价')
const localTime = (stamp) => formatDateTime(stamp) || '时间未知'

export function referenceView(services) {
  const {
    $,
    json,
    esc,
    icon,
    btn,
    modal,
    items: questItems,
    getPriceStatus,
    bridge = window.tarkovGuide,
  } = services
  const getQuestItems = typeof questItems === 'function' ? questItems : () => questItems
  const b = (action, text, cls, label) => btn('ref:' + action, text, cls, label)
  let library, data, page
  let history = []
  let priceStatus = typeof getPriceStatus === 'function' ? getPriceStatus() : null
  const dialog = $('dialog')
  let expiryTimer
  const failedIcons = new Set()
  let iconObserver = null

  function formatPriceState(status, priceData) {
    const asOf = priceData?.asOf || status?.asOf
    if (status?.updating) return { text: '正在获取 PvE 报价…', cls: '' }
    if (status?.lastError) {
      return {
        text: '更新失败，' + status.lastError + ' · 保留本地报价 ' + localTime(asOf),
        cls: 'red',
      }
    }
    if (status?.lastSuccessAt) {
      const scan = status.lastResult === 'sameScan' ? ' ' : ' · 最新扫描 '
      return { text: priceUpdateLabel(status.lastResult) + scan + localTime(asOf), cls: '' }
    }
    return { text: 'PvE · 最新扫描 ' + localTime(asOf), cls: '' }
  }

  function applyPriceStateToData(target) {
    if (!target) return
    const info = formatPriceState(priceStatus, target.prices)
    target.updating = Boolean(priceStatus?.updating)
    target.priceFailed = Boolean(priceStatus?.lastError)
    target.priceMessage = info.text
    target.priceMessageCls = info.cls
  }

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
  dialog.addEventListener('close', () => {
    clearTimeout(expiryTimer)
    iconObserver?.disconnect()
    iconObserver = null
  })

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
    const loaded = {
      ...raw,
      baseItems,
      items: mergedItems,
      catalogRevision: 1,
      prices,
      images: { ...basePreviews, ...more },
      find: searchIndex(mergedItems, raw.ammo, raw.armor),
    }
    applyPriceStateToData(loaded)
    return loaded
  }

  function resources() {
    library ??= load().catch((e) => {
      library = null
      throw e
    })
    return library
  }

  function loadLazyIcon(el) {
    const id = el.dataset.iconId
    if (!el.isConnected || !ITEM_ID_RE.test(id) || el.dataset.iconState !== 'loading') return
    const img = new Image()
    img.alt = ''
    img.decoding = 'async'
    img.onload = () => {
      if (!el.isConnected) return
      el.classList.remove('is-placeholder')
      el.dataset.iconState = 'loaded'
      el.replaceChildren(img)
    }
    img.onerror = () => {
      if (!el.isConnected) return
      failedIcons.add(id)
      el.dataset.iconState = 'failed'
    }
    img.src = 'app://guide/icons/' + id + '.webp'
  }

  function observeIcons(root) {
    const nodes = root.querySelectorAll('.item-image[data-icon-state="loading"]')
    if (root.id === 'refList') {
      // The list is replaced on each filter or sort. Release observers on removed rows.
      iconObserver?.disconnect()
      if (typeof IntersectionObserver === 'function') {
        iconObserver = new IntersectionObserver((entries, observer) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            observer.unobserve(entry.target)
            loadLazyIcon(entry.target)
          }
        }, { root, rootMargin: '120px' })
        for (const node of nodes) iconObserver.observe(node)
        return
      }
    }
    for (const node of nodes) loadLazyIcon(node)
  }

  function thumbnail(id) {
    const src = data.images[id]
    if (src) {
      return '<span class="item-image" data-icon-state="bundled"><img alt="" src="data:image/webp;base64,' + src + '"></span>'
    }
    if (!ITEM_ID_RE.test(id)) {
      return '<span class="item-image is-placeholder" data-icon-state="placeholder">' + icon('image', 20) + '</span>'
    }
    const attrState = failedIcons.has(id) ? 'failed' : 'loading'
    return (
      '<span class="item-image is-placeholder" data-icon-id="' +
      esc(id) +
      '" data-icon-state="' +
      attrState +
      '">' +
      icon('image', 20) +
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

  // The shared IPC notification updates whichever dialog is open when the request settles.
  function updatePrices() {
    if (!data.updating) void bridge.updatePrices().catch(() => {})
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
      observeIcons,
    }
    page = { kind, inspect: !!options.id, ...pages[kind](ui, options) }
    restore()
  }

  async function show(kind, options) {
    // Allow transient icon errors to retry on reopen while main-process 404 negative cache still suppresses known 404s.
    failedIcons.clear()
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
  function applyPriceUpdate(payload) {
    if (payload?.status) priceStatus = Object.assign({}, priceStatus || {}, payload.status)
    const applyTo = (target) => {
      if (!target) return
      const hasPrices = Boolean(payload?.prices?.asOf && payload?.prices?.prices)
      if (hasPrices) target.prices = payload.prices
      applyPriceStateToData(target)
      if (target === data && dialog.open && $('priceClock')) {
        page?.timestamp?.()
        if (hasPrices) page?.sync?.()
      }
    }
    if (data) applyTo(data)
    else if (library) {
      void library.then(applyTo).catch(() => {})
    }
  }

  return { show, restore, sync, updateCatalog, applyPriceUpdate, action }
}
