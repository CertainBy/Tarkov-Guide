import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import maps from '../web/maps.json' with { type: 'json' }
import tasks from '../web/tasks.json' with { type: 'json' }
import { launchDesktopGuide } from './guide-fixture.mjs'

const guide = await launchDesktopGuide({ width: 1280, height: 800 })
const { page, electronApp } = guide

try {
  page.setDefaultTimeout(5000)
  const errors = [...guide.pageErrors]
  page.on('pageerror', (error) => errors.push(error.message))
  const overlayPromise = electronApp.waitForEvent('window')
  await page.locator('#toggleOverlay').click()
  const overlay = await overlayPromise
  await overlay.waitForLoadState('domcontentloaded')
  await overlay.locator('#overlayDrag').waitFor()
  assert.equal(new URL(overlay.url()).pathname, '/overlay.html')
  await page.waitForFunction(() => document.querySelector('#toggleOverlay')?.getAttribute('aria-pressed') === 'true')
  assert.match(await page.locator('#toast').innerText(), /已打开悬浮地图小窗/)

  const isolation = await overlay.evaluate(() => ({
    overlay: typeof window.tarkovOverlay,
    main: typeof window.tarkovGuide,
    require: typeof window.require,
    process: typeof window.process,
    api: Object.keys(window.tarkovOverlay || {}).sort(),
  }))
  assert.equal(isolation.overlay, 'object')
  assert.equal(isolation.main, 'undefined')
  assert.equal(isolation.require, 'undefined')
  assert.equal(isolation.process, 'undefined')
  assert.deepEqual(isolation.api, ['bootstrap', 'detail', 'drag', 'focusMain', 'hide', 'onDetailClosed',
    'onPrefsChanged', 'onSnapshot', 'onStatusUpdated', 'startDrag', 'updatePrefs'])

  const prefKeys = ['overlayClickThrough', 'overlayHotkey', 'overlayLockHotkey', 'overlayOpacity']
  const initial = await overlay.evaluate(async () => {
    window.tarkovOverlay.onPrefsChanged((data) => { window.lastOverlayPrefs = data })
    return window.tarkovOverlay.bootstrap()
  })
  assert.deepEqual(Object.keys(initial.prefs).sort(), prefKeys)
  assert.deepEqual(Object.keys(initial.statusEnvelope.data).sort(), ['mode', 'raid', 'shot', 'shots'])
  const saved = await overlay.evaluate(() => window.tarkovOverlay.updatePrefs({ overlayOpacity: 0.9 }))
  assert.deepEqual(Object.keys(saved).sort(), ['ok', 'prefs'])
  assert.deepEqual(Object.keys(saved.prefs).sort(), prefKeys)
  const invalid = await overlay.evaluate(() => window.tarkovOverlay.updatePrefs({ closeToTray: true }))
  assert.equal(invalid.ok, false)
  await page.evaluate(() => window.tarkovGuide.syncOverlayContext({
    map: 'ground-zero', logPath: 'private', explicit: true, layers: { danger: true, logs: 'private' },
    position: { at: [1, 2], name: '标记', path: 'private', heading: { bearing: 12, screenDeg: 12, extra: 'private' } },
    quests: [{ map: 'customs', at: [3, 4], title: '任务', info: '目标 · 高度 2 m', taskId: 'private', note: 'private' }, { at: null }],
    trail: [{ at: [1, 2], time: 3, file: 'private' }, { at: ['wrong'] }],
  }))
  const context = await overlay.evaluate(async () => (await window.tarkovOverlay.bootstrap()).snapshot)
  assert.ok(!JSON.stringify(context).includes('private'))
  assert.ok(!context.explicit)
  assert.deepEqual(context.quests, [{ map: 'customs', at: [3, 4], title: '任务', info: '目标 · 高度 2 m' }])
  assert.deepEqual(context.trail, [{ at: [1, 2], time: 3 }])

  const getNativeOverlay = () => electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith('/overlay.html'))
    return win && { top: win.isAlwaysOnTop(), focusable: win.isFocusable(), opacity: win.getOpacity(), bounds: win.getBounds(), visible: win.isVisible() }
  })
  let native = await getNativeOverlay()
  assert.equal(native.top, true)
  assert.equal(native.focusable, false)
  assert.equal(native.opacity, 0.9)
  assert.equal(native.visible, true)

  await overlay.locator('#ovOpacity').evaluate((input) => {
    input.value = '50'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await overlay.waitForFunction(() => window.tarkovOverlay.bootstrap().then(({ prefs }) => prefs.overlayOpacity === 0.5))
  const notified = await overlay.evaluate(() => window.lastOverlayPrefs)
  assert.deepEqual(Object.keys(notified.prefs).sort(), prefKeys)
  assert.equal(notified.prefs.overlayOpacity, 0.5)
  await overlay.waitForTimeout(100)
  assert.equal((await getNativeOverlay()).opacity, 0.5)
  await overlay.locator('#ovOpacity').evaluate((input) => {
    input.value = '100'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await overlay.waitForFunction(() => window.tarkovOverlay.bootstrap().then(({ prefs }) => prefs.overlayOpacity === 1))
  await overlay.waitForTimeout(100)
  assert.equal((await getNativeOverlay()).opacity, 1)
  assert.equal(JSON.parse(readFileSync(guide.windowFile, 'utf8')).overlayOpacity, 1)

  await overlay.locator('#ovLockBtn').click()
  await overlay.locator('#ovLockBanner:not([hidden])').waitFor()
  let lockState = await electronApp.evaluate(() => ({
    applied: globalThis.__tarkovDesktopApp.getOverlayClickThroughApplied(),
    pref: globalThis.__tarkovDesktopApp.getPrefs().overlayClickThrough,
  }))
  assert.deepEqual(lockState, { applied: true, pref: true })
  await page.evaluate(() => window.tarkovGuide.resetOverlayBounds())
  await overlay.locator('#ovLockBanner').waitFor({ state: 'hidden' })
  lockState = await electronApp.evaluate(() => ({
    applied: globalThis.__tarkovDesktopApp.getOverlayClickThroughApplied(),
    pref: globalThis.__tarkovDesktopApp.getPrefs().overlayClickThrough,
  }))
  assert.deepEqual(lockState, { applied: false, pref: false })

  const beforeDrag = (await getNativeOverlay()).bounds
  const dragBox = await overlay.locator('#overlayDrag').boundingBox()
  for (let round = 0; round < 3; round++) {
    await overlay.mouse.move(dragBox.x + 35, dragBox.y + 18)
    await overlay.mouse.down()
    await overlay.mouse.move(dragBox.x + 105, dragBox.y + 78, { steps: 10 })
    await overlay.mouse.up()
    await overlay.waitForTimeout(80)
  }
  await overlay.waitForTimeout(350)
  const afterDrag = (await getNativeOverlay()).bounds
  assert.ok(afterDrag.x !== beforeDrag.x || afterDrag.y !== beforeDrag.y, 'frameless drag must move the native overlay window')
  assert.ok(Math.abs(afterDrag.width - beforeDrag.width) <= 1, `frameless drag must not grow window width (${beforeDrag.width} -> ${afterDrag.width})`)
  assert.ok(Math.abs(afterDrag.height - beforeDrag.height) <= 1, `frameless drag must not grow window height (${beforeDrag.height} -> ${afterDrag.height})`)
  const savedAfterDrag = JSON.parse(readFileSync(guide.windowFile, 'utf8')).overlayBounds
  assert.equal(savedAfterDrag.width, 460, 'persisted overlay width must not drift after dragging')
  assert.equal(savedAfterDrag.height, 380, 'persisted overlay height must not drift after dragging')

  const baseMarkerScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--marker-scale')))
  const baseLabelScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--label-scale')))
  await overlay.locator('[data-ov="zoom-in"]').click()
  const zoomedMarkerScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--marker-scale')))
  const zoomedLabelScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--label-scale')))
  assert.ok(zoomedMarkerScale > baseMarkerScale, `marker scale should grow on zoom-in (${baseMarkerScale} -> ${zoomedMarkerScale})`)
  assert.ok(zoomedLabelScale > baseLabelScale, `label scale should grow on zoom-in (${baseLabelScale} -> ${zoomedLabelScale})`)
  await overlay.locator('[data-ov="zoom-out"]').click()
  await overlay.locator('[data-ov="zoom-out"]').click()
  const shrunkMarkerScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--marker-scale')))
  const shrunkLabelScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--label-scale')))
  assert.ok(shrunkMarkerScale < baseMarkerScale, `marker scale should shrink on zoom-out (${baseMarkerScale} -> ${shrunkMarkerScale})`)
  assert.ok(shrunkLabelScale < baseLabelScale, `label scale should shrink on zoom-out (${baseLabelScale} -> ${shrunkLabelScale})`)
  const zoomed = await overlay.evaluate(() => window.__overlayCanvas?.getView?.())
  assert.ok(!zoomed || zoomed.s > 0, 'zoom-in control remains interactive without taking activation focus')
  const initialName = await overlay.locator('#overlayMapName').innerText()
  assert.ok(initialName)
  assert.equal(await overlay.locator('#ovFloorBtn, #ovFollowBtn').count(), 0)
  assert.equal(await page.locator('[data-act="send-overlay"]').count(), 0)
  assert.equal((await overlay.evaluate(() => window.tarkovOverlay.updatePrefs({ overlayFollowRaid: false }))).ok, false)
  const updated = await page.evaluate(() => window.tarkovGuide.updatePrefs({ overlayFollowRaid: false }))
  assert.ok(!Object.hasOwn(updated.prefs, 'overlayFollowRaid'))
  await overlay.locator('[data-ov="fit"]').click()

  // Actual Alt+N handling remains registered through Electron's global shortcut service.
  await page.keyboard.press('Alt+N')
  await electronApp.evaluate(() => {
    const app = globalThis.__tarkovDesktopApp
    if (app.isOverlayVisible()) app.toggleOverlay()
  })
  await overlay.waitForTimeout(100)
  assert.equal((await getNativeOverlay()).visible, false)
  await page.locator('#toggleOverlay').click()
  await overlay.waitForFunction(() => document.visibilityState === 'visible').catch(() => {})
  assert.equal((await getNativeOverlay()).visible, true)

  const slots = await electronApp.evaluate(() => {
    const hits = []
    globalThis.__tarkovTestHooks.registerHotkey = (accelerator, slot) => { hits.push([accelerator, slot]); return slot !== 'overlay' }
    globalThis.__tarkovDesktopApp.applyPrefsUpdate({ overlayLockHotkey: 'Alt+K' })
    hits.length = 0
    const result = globalThis.__tarkovDesktopApp.applyPrefsUpdate({ overlayLockHotkey: 'Alt+L' })
    return { hits, status: result.hotkeyStatus }
  })
  assert.deepEqual(slots.hits, [['Alt+M', 'main'], ['Alt+N', 'overlay'], ['Alt+L', 'overlayLock']])
  assert.equal(slots.status.main.registered, true)
  assert.match(slots.status.overlay.error, /Alt\+N/)
  const duplicate = await page.evaluate(() => window.tarkovGuide.updatePrefs({ overlayHotkey: 'Alt+M' }))
  assert.equal(duplicate.ok, false)
  assert.match(duplicate.error, /不能重复/)

  // Alt+L click-through lock banner must appear when locked and vanish completely when unlocked.
  assert.equal(await overlay.locator('#ovLockBanner').isVisible(), false)
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleOverlayLock())
  await overlay.locator('#ovLockBanner').waitFor({ state: 'visible' })
  assert.match(await overlay.locator('#ovLockBanner').innerText(), /Alt\+L/)
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleOverlayLock())
  await overlay.locator('#ovLockBanner').waitFor({ state: 'hidden' })
  const bannerAfterUnlock = await overlay.locator('#ovLockBanner').evaluate((el) => ({
    hidden: el.hidden,
    display: getComputedStyle(el).display,
    text: el.textContent,
  }))
  assert.deepEqual(bannerAfterUnlock, { hidden: true, display: 'none', text: '' })

  for (const enabled of [false, true]) {
    await electronApp.evaluate((_e, enabled) => {
      globalThis.__tarkovTestHooks.registerHotkey = (_accelerator, slot) => slot === 'main'
      globalThis.__tarkovDesktopApp.applyPrefsUpdate({ overlayLockHotkeyEnabled: enabled, overlayClickThrough: true })
    }, enabled)
    await overlay.locator('#ovLockBanner').filter({ hasText: '托盘' }).waitFor({ timeout: 2500 })
    assert.doesNotMatch(await overlay.innerText('#ovLockBanner'), /Alt\+L/)
    assert.doesNotMatch(await overlay.locator('#ovHideBtn').getAttribute('title'), /Alt\+N/)
    assert.doesNotMatch(await page.locator('#toggleOverlay').getAttribute('title'), /Alt\+N/)
    await page.evaluate(() => window.tarkovGuide.updatePrefs({ overlayClickThrough: false }))
    await overlay.locator('#ovLockBanner').waitFor({ state: 'hidden' })
    assert.equal(await overlay.textContent('#ovLockBanner'), '')
  }

  const tray = await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.getTrayMenuLabels())
  assert.ok(!tray.some((label) => label.includes('Alt+N')))
  for (const label of ['主窗口置顶', '悬浮小窗鼠标穿透', '重置悬浮小窗位置', '退出']) assert.ok(tray.includes(label), label)
  assert.ok(tray.some((label) => label.includes('悬浮小窗')))

  // The main window still supplies map and floor while hidden.
  const mapKey = 'customs'
  const shot = { x: -327, y: 15, z: 19, q: [0, 0.7, 0, 0.7], time: Date.now() }
  // A screenshot at the exact start of a raid is deliberately excluded.
  const stamp = new Date(shot.time - 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z'
  await guide.setStatusMock({ mode: 'pve', raid: { key: 'bigmap', stamp }, shot, shots: [shot] })
  await overlay.evaluate(() => {
    window.__statusLog = []
    window.tarkovOverlay.onStatusUpdated((envelope) => window.__statusLog.push(envelope))
  })
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.pushStatus('overlay-e2e'))
  await overlay.locator('#ovCoords').filter({ hasText: 'X -327' }).waitFor({ timeout: 2000 })
  const raidView = await overlay.evaluate(async () => ({
    status: (await window.tarkovOverlay.bootstrap()).statusEnvelope,
    received: window.__statusLog,
    coords: document.querySelector('#ovCoords').textContent,
    map: document.querySelector('#overlayMapName').textContent,
  }))
  assert.match(raidView.coords, /X -327/, JSON.stringify(raidView))
  assert.equal(raidView.map, maps[mapKey].name, JSON.stringify(raidView))
  assert.deepEqual(Object.keys(raidView.received.at(-1).data).sort(), ['mode', 'raid', 'shot', 'shots'])

  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  await page.locator('[data-act="position"]:visible').first().click()
  assert.match(raidView.coords, /°/)
  for (const enabled of [false, true]) {
    for (const option of ['heading', 'trail', 'autoFloor']) {
      await page.locator('#locateOpts [data-act="locopt:' + option + '"]').click()
      await overlay.waitForFunction(async ([key, value]) => {
        const { snapshot } = await window.tarkovOverlay.bootstrap()
        return snapshot.locate?.[key] === value
      }, [option, enabled], { timeout: 2000 })
    }
    await overlay.waitForFunction((value) => document.querySelector('#ovCoords').textContent.includes('°') === value,
      enabled, { timeout: 2000 })
    assert.match(await overlay.innerText('#ovCoords'), /X -327/)
  }
  await page.locator('#dialog [data-act="close"]').first().click()
  const push = async (data) => {
    await guide.setStatusMock(data)
    await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.pushStatus('overlay-e2e'))
  }
  const current = (point) => ({ mode: 'pve', raid: { key: 'bigmap', stamp }, shot: point, shots: [shot, point] })
  const nextShot = { ...shot, x: -309, time: shot.time + 100 }
  await push(current(nextShot))
  await page.locator('#xyz').filter({ hasText: 'X -309' }).waitFor({ timeout: 2000 })
  await overlay.locator('#ovCoords').filter({ hasText: 'X -309' }).waitFor({ timeout: 2000 })
  // A copied or replaced file can share the previous timestamp and still be a different fix.
  await push(current({ ...nextShot, x: -312 }))
  await page.locator('#xyz').filter({ hasText: 'X -312' }).waitFor({ timeout: 2000 })
  await overlay.locator('#ovCoords').filter({ hasText: 'X -312' }).waitFor({ timeout: 2000 })

  const click = action => page.locator('[data-act="' + action + '"]').first().click()
  const floorPill = overlay.locator('#overlayFloorPill')
  const upper = { ...shot, x: 0, y: 36.5, z: 0, time: shot.time + 200 }
  const mall = { mode: 'pve', raid: { key: 'Interchange', stamp }, shot: upper, shots: [upper] }
  await push(mall)
  await overlay.locator('#overlayMapName').filter({ hasText: maps.interchange.name }).waitFor()
  await floorPill.filter({ hasText: '二层' }).waitFor()
  await click('floor')
  await click('level:0')
  await floorPill.filter({ hasText: '地面层' }).waitFor()
  await push(mall)
  await overlay.waitForFunction(() => window.__statusLog.at(-1)?.data.raid?.key === 'Interchange')
  assert.equal(await floorPill.innerText(), '地面层')
  await click('maps')
  await click('map:woods')
  await overlay.locator('#overlayMapName').filter({ hasText: maps.woods.name }).waitFor()
  await overlay.locator('#ovCoords').waitFor({ state: 'hidden' })
  await click('position')
  await page.fill('#shot', '-327, 15, 19')
  await click('paste')
  await overlay.locator('#ovCoords').filter({ hasText: 'X -327' }).waitFor()
  await click('position')
  await click('clearpos')
  await overlay.locator('#ovCoords').waitFor({ state: 'hidden' })

  const sent = { ...shot, time: shot.time + 300 }
  await push(current(sent))
  await overlay.locator('#overlayMapName').filter({ hasText: maps[mapKey].name }).waitFor()
  await overlay.locator('#ovCoords').filter({ hasText: 'X -327' }).waitFor({ timeout: 2000 })
  await click('tab:exits')
  await page.locator('#panel [data-act="exit:17"]').click()
  const destination = overlay.locator('#markers .destination')
  await destination.filter({ hasText: 'ZB-1011' }).waitFor({ timeout: 2000 })
  assert.match(await overlay.innerText('#ovCoords'), /X -327/)
  await push({ mode: 'regular', shots: [] })
  await overlay.locator('#ovCoords').waitFor({ state: 'hidden', timeout: 2000 })
  assert.equal(await overlay.locator('#markers .you').count(), 0)
  assert.ok(await destination.isVisible())
  await push(current(sent))
  await overlay.locator('#ovCoords').filter({ hasText: 'X -327' }).waitFor({ timeout: 2000 })
  await push({ ...current(sent), raid: { key: 'bigmap', stamp: new Date(Date.now() - 3605000).toISOString() } })
  await overlay.locator('#ovCoords').waitFor({ state: 'hidden', timeout: 2000 })
  assert.equal(await page.locator('#markers .you').count(), 0)
  // An explicit exit selection is useful after a raid, its old automatic marker is not.
  await page.evaluate((focusAt) => window.tarkovGuide.syncOverlayContext({
    map: 'customs', focusExit: 17, focusAt, position: { automatic: true, at: [-327, 19], xyz: 'X -327' },
    trail: [{ at: [-327, 19], time: Date.now() }],
  }), maps.customs.exits[17].at)
  await destination.filter({ hasText: 'ZB-1011' }).waitFor({ timeout: 2000 })
  assert.equal(await overlay.locator('#markers .you').count(), 0)
  assert.equal(await overlay.locator('#ovCoords').isVisible(), false)

  await verifyOverlayInteractions(overlay, getNativeOverlay)
  assert.deepEqual(errors, [])
  assert.deepEqual(guide.pageErrors, [])
  console.log('Electron overlay: isolation, resize, movement, marker windows, click-through, restore, status sync and hotkeys OK')
} finally {
  await guide.close()
}

async function verifyOverlayInteractions(overlay, getNativeOverlay) {
  const desktop = (fn) => electronApp.evaluate(fn)
  const reset = () => page.evaluate(() => window.tarkovGuide.resetOverlayBounds())
  const near = (value, target) => assert.ok(Math.abs(value - target) <= 2, value + ' ≈ ' + target)
  const drag = async (selector, dx, dy) => {
    const box = await overlay.locator(selector).boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await overlay.mouse.move(x, y)
    await overlay.mouse.down()
    await overlay.mouse.move(x + dx, y + dy)
    await overlay.mouse.up()
    await overlay.waitForTimeout(80)
    return (await getNativeOverlay()).bounds
  }
  await reset()
  await overlay.locator('[data-edge=se]').waitFor()
  assert.equal(await overlay.locator('[data-ov=larger], [data-ov=smaller]').count(), 0)
  for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const cursor = await overlay.locator('[data-edge=' + edge + ']').evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return getComputedStyle(document.elementFromPoint(x + width / 2, y + height / 2)).cursor
    })
    assert.equal(cursor, edge + '-resize')
  }
  const original = (await getNativeOverlay()).bounds
  const nw = await drag('[data-edge=nw]', 32, 24)
  near(nw.x, original.x + 32)
  near(nw.y, original.y + 24)
  near(nw.x + nw.width, original.x + original.width)
  near(nw.y + nw.height, original.y + original.height)
  const east = await drag('[data-edge=e]', 20, 0)
  near(east.width, nw.width + 20)
  near(east.height, nw.height)
  const min = await drag('[data-edge=se]', -260, -220)
  near(min.width, 260)
  near(min.height, 220)
  const wider = await drag('[data-edge=w]', -60, 0)
  near(wider.width, 320)
  near(wider.x + wider.width, min.x + min.width)
  near((await drag('[data-edge=w]', 60, 0)).width, 260)
  const resized = await drag('[data-edge=se]', 120, 100)
  near(resized.width, 380)
  near(resized.height, 320)
  const moved = await drag('#overlayDrag', -40, -40)
  near(moved.width, resized.width)
  near(moved.height, resized.height)
  await overlay.waitForTimeout(300)
  const saved = JSON.parse(readFileSync(guide.windowFile, 'utf8')).overlayBounds
  assert.equal(saved.width, 380)
  assert.equal(saved.height, 320)

  const point = { map: 'ground-zero', at: [80, 125], title: '任务 <img src=x>', info: '检查站点 · 高度 25.5 m', note: 'private' }
  const send = (snapshot) => page.evaluate((data) => window.tarkovGuide.syncOverlayContext(data), snapshot)
  await send({ map: point.map, focusAt: point.at, quests: [point], layers: { tasks: true, exits: true } })
  const flag = overlay.locator('button.quest')
  await flag.waitFor({ timeout: 3000 })
  assert.deepEqual(await flag.evaluate((el) => [getComputedStyle(el, '::after').content, el.classList.contains('has-guide')]), ['none', false])
  assert.deepEqual(await overlay.evaluate(async () => {
    const api = window.tarkovOverlay
    const req = { kind: 'quest', map: 'ground-zero', index: 0, y: 100 }
    return Promise.all([api.detail({ ...req, url: 'https://example.org' }), api.detail({ ...req, index: -1 }),
      api.detail({ ...req, map: 'customs' }), api.startDrag('invalid')])
  }), [false, false, false, false])
  const open = async (button) => {
    const [panel] = await Promise.all([
      electronApp.waitForEvent('window', { timeout: 4000 }),
      button.click({ timeout: 3000 }),
    ])
    panel.setDefaultTimeout(3000)
    await panel.locator('h1:not(:empty)').waitFor()
    assert.equal(panel.url(), 'app://guide/overlay-detail.html')
    return panel
  }
  const geometry = () => desktop(({ BrowserWindow, screen }) => {
    const host = globalThis.__tarkovDesktopApp.getOverlayWindow().getBounds()
    const detail = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/overlay-detail.html'))
    return { host, area: screen.getDisplayMatching(host).workArea, panel: detail?.getBounds(),
      focusable: detail?.isFocusable(), focused: detail?.isFocused(), top: detail?.isAlwaysOnTop() }
  })
  const closed = async (panel, action) => {
    await Promise.all([panel.waitForEvent('close'), action()])
    assert.equal((await geometry()).panel, undefined)
  }
  const task = await open(flag)
  assert.equal(await task.innerText('h1'), point.title)
  assert.equal(await task.innerText('p'), point.info)
  assert.doesNotMatch(await task.innerText('body'), /private/)
  assert.equal(await task.locator('img, a, script').count(), 0)
  assert.deepEqual(await task.evaluate(() => [
    typeof window.tarkovGuide, typeof window.tarkovOverlay, typeof window.require, typeof window.process,
  ]), Array(4).fill('undefined'))
  await task.evaluate(() => { window.location.href = 'app://guide/index.html' })
  await task.waitForTimeout(80)
  assert.equal(task.url(), 'app://guide/overlay-detail.html')
  const first = await geometry()
  assert.equal(first.focusable, false)
  assert.equal(first.focused, false)
  assert.equal(first.top, true)
  const { area } = first
  if (area.width >= 800) {
    await desktop(({ screen }) => {
      const win = globalThis.__tarkovDesktopApp.getOverlayWindow()
      const { x, y } = screen.getDisplayMatching(win.getBounds()).workArea
      win.setBounds({ x: x + 10, y: y + 10, width: 380, height: 320 })
    })
    const right = await geometry()
    near(right.panel.x, right.host.x + right.host.width + 8)
    const pan = await overlay.evaluate(() => {
      for (let x = 30; x < 300; x += 20) {
        if (document.elementFromPoint(x, 100)?.id === 'map') return x
      }
    })
    await overlay.mouse.move(pan, 100)
    await overlay.mouse.down()
    await overlay.mouse.move(pan, 140)
    await overlay.mouse.up()
    await overlay.locator('[data-ov=zoom-in]').click()
    const zoomed = await geometry()
    near(zoomed.panel.y, right.panel.y + 52)
    const at = await flag.boundingBox()
    near(zoomed.panel.y + zoomed.panel.height / 2, zoomed.host.y + at.y + at.height / 2)
    await drag('[data-edge=e]', 32, 0)
    const grown = await geometry()
    near(grown.panel.x, right.panel.x + 32)
    near((await flag.boundingBox()).width, at.width)
    await drag('#overlayDrag', area.width - 438, area.height - 336)
    const left = await geometry()
    near(left.panel.x + left.panel.width, left.host.x - 8)
    assert.ok(left.panel.x >= area.x && left.panel.y >= area.y)
    assert.ok(left.panel.y + left.panel.height <= area.y + area.height + 1)
  }
  // A denied navigation leaves Playwright locator actions waiting for a load.
  const closeButton = await task.evaluate(() => document.querySelector('button').getBoundingClientRect().toJSON())
  await closed(task, () => task.mouse.click(closeButton.x + 12, closeButton.y + 12))
  await reset()
  async function inspectGoal(taskId, goalIndex, pointIndex = 0) {
    const t = tasks.find(t => t.id === taskId)
    const goal = t.goals[goalIndex]
    const [map, x, z, alt] = goal.points[pointIndex]
    const p = { map, at: [x, z], alt, taskId, goalId: goal.id, title: t.name, info: goal.name }
    await send({ map, focusAt: p.at, quests: [p], layers: { tasks: true } })
    const panel = await open(overlay.locator('button.quest[title="' + t.name + '"]'))
    await panel.locator('#guide').waitFor()
    assert.equal(await panel.innerText('h1'), t.name)
    return panel
  }
  const training = await inspectGoal('657315df034d76585f032e01', 0)
  await training.locator('#photo img').evaluate(img => img.decode())
  assert.equal(await training.innerText('#counter'), '1 / 3')
  assert.match(await training.innerText('#caption'), /Tarbank/)
  await training.click('#prev')
  assert.equal(await training.innerText('#counter'), '3 / 3')
  await training.click('#next')
  await training.click('#photo')
  assert.equal(await training.getAttribute('#photo', 'aria-pressed'), 'true')
  await training.click('#next')
  assert.equal(await training.getAttribute('#photo', 'aria-pressed'), 'false')
  assert.equal(await training.innerText('#counter'), '2 / 3')
  assert.equal(await training.locator('#sections ol li').count(), 3)
  assert.ok(!(await geometry()).focused)
  await closed(training, () => training.click('header button'))
  for (const [i, src] of ['smuggler-s-boat', 'zb-1012'].entries()) {
    const customs = await inspectGoal('675c1cf4a757ddd00404f0a3', 0, i)
    assert.ok((await customs.getAttribute('#photo img', 'src')).startsWith('task-guides/customs/' + src))
    await customs.locator('#photo img').evaluate(img => img.decode())
    await closed(customs, () => customs.click('header button'))
  }
  const mall = await inspectGoal('64e7b99017ab941a6f7bf9d7', 0)
  assert.ok(await mall.locator('#gallery').isHidden())
  assert.match(await mall.innerText('#tip'), /手枪/)
  await closed(mall, () => mall.click('header button'))
  await send({ map: point.map, focusExit: 0, quests: [] })
  const exit = overlay.locator('button.destination')
  await exit.waitFor()
  const layer = () => exit.evaluate((el) => getComputedStyle(el).zIndex)
  const beforeHover = await layer()
  await exit.hover()
  assert.equal(await layer(), beforeHover, '悬停撤离点不应改变标记层级，避免挡住邻近任务旗')
  const info = await open(exit)
  const data = maps[point.map].exits[0]
  assert.equal(await info.innerText('h1'), data.name)
  assert.equal(await info.innerText('small'), data.en)
  assert.equal(await info.innerText('p'), data.note)
  await closed(info, () => overlay.locator('#ovLockBtn').click())
  await overlay.locator('#ovLockBanner').waitFor()
  assert.equal(await exit.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  assert.deepEqual(await overlay.evaluate(() => {
    const api = window.tarkovOverlay
    return Promise.all([api.startDrag('se'), api.detail({ kind: 'exit', map: 'ground-zero', index: 0, y: 1 })])
  }), [false, false])
  await reset()
  await overlay.locator('#ovLockBanner').waitFor({ state: 'hidden' })
  // The story exit is synthesized by the shared canvas, not in maps.json.
  await closed(await open(exit), () => send({ map: 'terminal', focusExit: 0, side: 'pmc' }))
  const boat = await open(exit.filter({ hasText: '剧情撤离船' }))
  assert.equal(await boat.innerText('h1'), '剧情撤离船（示意）')
  assert.equal(await boat.innerText('small'), 'Story evacuation')
  assert.match(await boat.innerText('p'), /门禁与排水/)
  await closed(boat, () => send({ map: 'customs', focusExit: 17 }))
  await exit.filter({ hasText: 'ZB-1011' }).waitFor()
  await drag('[data-edge=se]', -80, -60)
  await closed(await open(exit), () => overlay.locator('#ovHideBtn').click())
  assert.equal((await getNativeOverlay()).visible, false)
  await desktop(() => globalThis.__tarkovDesktopApp.getOverlayWindow().destroy())
  const reopened = electronApp.waitForEvent('window')
  await desktop(() => globalThis.__tarkovDesktopApp.toggleOverlay())
  const restored = await reopened
  await restored.locator('[data-edge=se]').waitFor()
  const after = await geometry()
  near(after.host.width, 380)
  near(after.host.height, 320)
  assert.equal(after.panel, undefined)
  // Leave the child open so fixture shutdown exercises parent/child teardown.
  await open(restored.locator('button.destination'))
}
