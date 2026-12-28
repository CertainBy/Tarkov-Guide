import { net, screen } from 'electron'
import maps from '../web/maps.json' with { type: 'json' }
import { ensureTerminalStoryExit } from '../web/map-canvas.js'
import { matchTaskGuide, normalizeTaskGuidesIndex, guideImageUrl } from '../web/task-guides.js'
import { getTaskWalkthrough, normalizeTaskWalkthroughs } from '../web/task-walkthroughs.js'
import { detailBounds } from '../src/overlay-geometry.mjs'
import { createGuideWindow } from './windows.mjs'

ensureTerminalStoryExit(maps)

// Use the same app protocol as the main gallery, including local overrides.
// Keep large catalogs out of the per-frame marker snapshots.
let catalogs
async function guideFor({ taskId, goalId, map, at, alt }) {
  catalogs ??= Promise.all([
    net.fetch('app://guide/task-guides/index.json').then(r => r.json()).then(normalizeTaskGuidesIndex).catch(() => null),
    net.fetch('app://guide/task-walkthroughs.json').then(r => r.json()).then(normalizeTaskWalkthroughs).catch(() => null),
  ])
  const [guides, texts] = await catalogs
  const hit = matchTaskGuide({ entries: guides?.entries.filter(e => e.taskId === taskId) }, {
    taskId, goalId, map, point: [...at, alt], onlineEnabled: false,
  })
  const gallery = hit && {
    label: hit.tier === 4 ? '任务通用图' : '目标实景图',
    tips: hit.entry.tips,
    images: hit.entry.images.map(({ src, caption }) => ({ src: guideImageUrl(src), caption })),
  }
  return { gallery, walkthrough: getTaskWalkthrough(texts, taskId) }
}

// The overlay selects a point by index. Text comes from the sanitized snapshot
// or bundled exits, never from a renderer-supplied document or URL.
function lookup({ kind, map, index }, quests) {
  if (typeof map !== 'string' || !Object.hasOwn(maps, map) || !Number.isInteger(index) || index < 0) return null
  if (kind === 'quest') {
    const point = quests?.[index]
    if (point?.map !== map) return null
    return { kind, title: point.title || '任务目标', sub: '', info: point.info || '' }
  }
  if (kind === 'exit') {
    const exit = maps[map].exits[index]
    if (exit) return { kind, title: exit.name, sub: exit.en || '', info: exit.note || '' }
  }
  return null
}

export function createOverlayDetail(getHost) {
  let win = null
  let content = null
  let anchorY = 0

  function close() {
    if (win && !win.isDestroyed()) win.destroy()
  }

  function bounds() {
    const host = getHost().getBounds()
    return detailBounds(host, screen.getDisplayMatching(host).workArea, anchorY, content)
  }

  function follow() {
    if (win && !win.isDestroyed()) win.setBounds(bounds())
  }

  function show() {
    win.webContents.send('detail:content', content)
    win.showInactive()
  }

  function update(request, quests) {
    if (request === null) {
      close()
      return true
    }
    if (!Number.isInteger(request?.y) || Math.abs(request.y) > 32768) return false
    if (Object.keys(request).length === 1) {
      if (!win) return false
      anchorY = request.y
      follow()
      return true
    }
    if (Object.keys(request).some((key) => !['kind', 'map', 'index', 'y'].includes(key))) return false
    const next = lookup(request, quests)
    if (!next) return false
    content = next
    anchorY = request.y
    const point = request.kind === 'quest' && quests[request.index]
    if (point?.taskId) {
      void guideFor(point).then((extra) => {
        if (content !== next || !win || win.isDestroyed()) return
        Object.assign(next, extra)
        follow()
        if (!win.webContents.isLoadingMainFrame()) show()
      })
    }
    if (win) {
      follow()
      if (!win.webContents.isLoadingMainFrame()) show()
      return true
    }
    const target = createGuideWindow('overlay-detail', {
      ...bounds(), frame: false, thickFrame: false, resizable: false, movable: false,
      maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true,
      focusable: false, show: false, backgroundColor: '#121a1d', parent: getHost(),
    })
    win = target
    // Correct initial Windows frame rounding before showing the panel.
    follow()
    target.setAlwaysOnTop(true, 'screen-saver')
    target.on('closed', () => {
      if (win !== target) return
      win = content = null
      const host = getHost()
      if (host && !host.isDestroyed()) host.webContents.send('overlay:detail-closed')
    })
    target.webContents.on('render-process-gone', close)
    target.webContents.on('did-finish-load', () => {
      if (win === target) show()
    })
    void target.loadURL('app://guide/overlay-detail.html').catch(() => {
      if (win === target) close()
    })
    return true
  }

  return { close, follow, update }
}
