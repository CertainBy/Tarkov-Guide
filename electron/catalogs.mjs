import { BrowserWindow, dialog, net } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { priceFeed } from '../src/price-feed.mjs'
import { createPriceScheduler } from '../src/price-scheduler.mjs'
import { createItemIconCache } from '../src/item-icon-cache.mjs'
import { taskFeed } from '../src/task-feed.mjs'
import { previewDetail } from '../src/task-preview.mjs'

async function confirmCatalogUpdate(sender, preview) {
  if (sender.isDestroyed()) return false
  const parent = BrowserWindow.fromWebContents(sender)
  if (!parent || parent.isDestroyed()) return false
  const result = await dialog.showMessageBox(parent, {
    type: 'question', title: 'PvE 任务资料更新',
    message: preview.fromVersion === preview.toVersion
      ? '任务资料与当前版本一致，仍要刷新缓存吗？' : '要应用以下任务资料变更吗？',
    detail: previewDetail(preview),
    buttons: ['更新资料', '取消'], defaultId: 1, cancelId: 1, noLink: true,
  })
  return result.response === 0 && !sender.isDestroyed()
}

function loadReferenceItemIds(webRoot) {
  const ref = JSON.parse(readFileSync(join(webRoot, 'reference.json'), 'utf8'))
  return new Set(Object.keys(ref.items || {}))
}

export function registerCatalogs(handleTrusted, { paths, mapKeys, webRoot, version, preferences, testHooks, send }) {
  let startupCatalogChecked = false
  const prices = priceFeed({
    bundle: join(webRoot, 'prices.json'),
    cache: paths.prices,
    request: (url, init) => (testHooks?.fetchPrices ? testHooks.fetchPrices(url, init) : net.fetch(url, init)),
  })
  const currentPrices = () => testHooks?.getPrices ? testHooks.getPrices() : prices.current()

  const testIntervalMs =
    testHooks && Number(process.env.TARKOV_GUIDE_PRICE_INTERVAL_MS) > 0
      ? Number(process.env.TARKOV_GUIDE_PRICE_INTERVAL_MS)
      : undefined

  const priceScheduler = createPriceScheduler({
    enabled: preferences.current.priceAutoRefresh !== false,
    ...(testIntervalMs ? { intervalMs: testIntervalMs } : {}),
    now: testHooks
      ? () => (typeof testHooks?.priceNow === 'function' ? testHooks.priceNow() : Date.now())
      : Date.now,
    getAsOf: () => prices.current()?.asOf ?? null,
    update: ({ force }) => (testHooks?.updatePrices ? testHooks.updatePrices({ force }) : prices.update({ force })),
    onUpdate: (payload) => send('guide:prices-updated', payload),
  })

  const referenceItemIds = loadReferenceItemIds(webRoot)
  const tasksCatalog = taskFeed({
    bundleTasks: join(webRoot, 'tasks.json'),
    bundleItems: join(webRoot, 'items.json'),
    cache: paths.tasks,
    appVersion: version,
    mapKeys,
    request: (url, init) => net.fetch(url, init),
  })
  let taskItemIds = new Set(Object.keys(tasksCatalog.current().items || {}))

  const itemIconCache = createItemIconCache({
    iconsDir: paths.icons,
    isAllowedId: (id) => referenceItemIds.has(id) || taskItemIds.has(id),
    request: (url, init) => {
      if (testHooks?.fetchIcon) return testHooks.fetchIcon(url, init)
      if (process.env.TARKOV_GUIDE_DISABLE_ICON_CDN === '1') {
        return Promise.reject(new Error('offline'))
      }
      return net.fetch(url, init)
    },
  })

  function emitTaskCatalogChanged(catalog) {
    if (catalog?.items && typeof catalog.items === 'object') {
      taskItemIds = new Set(Object.keys(catalog.items))
    }
    send('guide:tasks-catalog-changed', catalog)
  }

  function maybeAutoUpdateTaskCatalog() {
    if (startupCatalogChecked) return
    startupCatalogChecked = true
    if (!preferences.current?.taskCatalogAutoUpdate) return
    const shouldRun = testHooks?.shouldAutoUpdateTaskCatalog
      ? Boolean(testHooks.shouldAutoUpdateTaskCatalog())
      : tasksCatalog.shouldAutoUpdate()
    if (!shouldRun) return
    void (async () => {
      try {
        const next = testHooks?.updateTaskCatalog
          ? await testHooks.updateTaskCatalog({ auto: true })
          : await tasksCatalog.update()
        if (next) emitTaskCatalogChanged(next)
      } catch {
        // Keep bundled or previously cached catalog when startup auto-update fails.
      }
    })()
  }

  handleTrusted('guide:prices-get', currentPrices)

  handleTrusted('guide:prices-status', () => priceScheduler.getStatus())
  handleTrusted('guide:prices-update', () => priceScheduler.refresh('manual'))
  const getTaskCatalog = () => testHooks?.getTaskCatalog ? testHooks.getTaskCatalog() : tasksCatalog.current()
  handleTrusted('guide:tasks-catalog-get', getTaskCatalog)

  handleTrusted('guide:tasks-catalog-update', async (event, options) => {
    try {
      const next = testHooks?.updateTaskCatalog
        ? await testHooks.updateTaskCatalog(options)
        : await tasksCatalog.update({ ...options, confirm: preview => confirmCatalogUpdate(event.sender, preview) })
      emitTaskCatalogChanged(next)
      return { ok: true, catalog: next }
    } catch (err) {
      return {
        ok: false,
        code: err?.code || '',
        error: err?.message || '无法更新任务资料，请检查网络连接后重试。',
      }
    }
  })

  handleTrusted('guide:tasks-catalog-reset', async () => {
    try {
      const next = testHooks?.resetTaskCatalog
        ? await testHooks.resetTaskCatalog()
        : tasksCatalog.reset()
      emitTaskCatalogChanged(next)
      return { ok: true, catalog: next }
    } catch (err) {
      return { ok: false, error: err?.message || '恢复内置任务资料失败。' }
    }
  })

  async function bootstrap() {
    const taskCatalog = await getTaskCatalog()
    setImmediate(maybeAutoUpdateTaskCatalog)
    return { taskCatalog, priceStatus: priceScheduler.getStatus() }
  }

  return {
    priceScheduler, tasksCatalog, itemIconCache, bootstrap,
    resetStartupCatalogCheck() { startupCatalogChecked = false },
  }
}
