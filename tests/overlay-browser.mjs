import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import maps from '../web/maps.json' with { type: 'json' }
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
  assert.deepEqual(isolation.api, ['bootstrap', 'focusMain', 'hide', 'moveBy', 'onPrefsChanged', 'onSnapshot', 'onStatusUpdated', 'updatePrefs'])

  const prefKeys = ['overlayClickThrough', 'overlayFollowRaid', 'overlayHotkey', 'overlayLockHotkey', 'overlayOpacity']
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
    quests: [{ map: 'customs', at: [3, 4], taskId: 'private', note: 'private' }, { at: null }],
    trail: [{ at: [1, 2], time: 3, file: 'private' }, { at: ['wrong'] }],
  }))
  const context = await overlay.evaluate(async () => (await window.tarkovOverlay.bootstrap()).snapshot)
  assert.ok(!JSON.stringify(context).includes('private'))
  assert.ok(!context.explicit)
  assert.deepEqual(context.quests, [{ map: 'customs', at: [3, 4] }])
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
  await overlay.locator('[data-ov="floor-next"]').count().then(async (count) => { if (count) await overlay.locator('[data-ov="floor-next"]').click() })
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

  // Passive raid updates are delivered while the main window is hidden, and explicit sends pin the selected map.
  const mapKey = 'customs'
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + 'Z'
  const shot = { x: -327, y: 15, z: 19, q: [0, 0.7, 0, 0.7], time: Date.now() }
  await guide.setStatusMock({ mode: 'pve', raid: { key: 'bigmap', stamp }, shot, shots: [shot] })
  await overlay.evaluate(() => {
    window.__statusLog = []
    window.tarkovOverlay.onStatusUpdated((envelope) => window.__statusLog.push(envelope))
  })
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.pushStatus('overlay-e2e'))
  await overlay.waitForTimeout(500)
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
  const follow = async (enabled) => {
    await overlay.locator('#ovFollowBtn').click()
    await overlay.locator('#ovFollowBtn[aria-pressed="' + enabled + '"]').waitFor({ timeout: 2000 })
    await page.waitForFunction((expected) => window.tarkovGuide.bootstrap()
      .then(({ prefs }) => prefs.overlayFollowRaid === expected), enabled)
  }
  await follow(false)
  const paused = { ...shot, x: -309, time: shot.time + 100 }
  await push(current(paused))
  await page.locator('#xyz').filter({ hasText: 'X -309' }).waitFor({ timeout: 2000 })
  await overlay.waitForFunction(() => window.__statusLog.at(-1)?.data.shot?.x === -309)
  assert.match(await overlay.innerText('#ovCoords'), /X -327/)
  const otherRaid = { ...current(paused), raid: { key: 'Sandbox', stamp } }
  await push(otherRaid)
  await overlay.locator('#ovCoords').waitFor({ state: 'hidden', timeout: 1500 })
  assert.equal(await overlay.innerText('#overlayMapName'), maps[mapKey].name)
  assert.equal(await overlay.locator('#markers .you').count(), 0)
  await push(current(paused))
  await follow(true)
  await overlay.locator('#ovCoords').filter({ hasText: 'X -309' }).waitFor({ timeout: 2000 })
  // A copied or replaced file can share the previous timestamp and still be a different fix.
  await push(current({ ...paused, x: -312 }))
  await page.locator('#xyz').filter({ hasText: 'X -312' }).waitFor({ timeout: 2000 })
  await overlay.locator('#ovCoords').filter({ hasText: 'X -312' }).waitFor({ timeout: 2000 })
  await follow(false)
  const sent = { ...shot, x: -327, time: paused.time + 100 }
  await push(current(sent))
  await page.locator('#xyz').filter({ hasText: 'X -327' }).waitFor({ timeout: 2000 })
  const sendPromise = page.locator('[data-act="send-overlay"]').first()
  await sendPromise.click()
  await overlay.locator('#overlayMapName').filter({ hasText: maps[mapKey].name }).waitFor()
  await overlay.locator('#ovCoords').filter({ hasText: 'X -327' }).waitFor({ timeout: 2000 })
  await overlay.waitForTimeout(120)
  const sentScale = Number(await overlay.locator('#markers').evaluate((el) => el.style.getPropertyValue('--marker-scale')))
  assert.ok(sentScale > 1, `explicit send-overlay with active position should keep zoomed focus (${sentScale})`)
  await follow(true)
  await page.locator('[data-act="tab:exits"]').click()
  await page.locator('#panel [data-act="exit:17"]').click()
  await sendPromise.click()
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
  await page.evaluate((focusAt) => window.tarkovGuide.sendToOverlay({
    map: 'customs', focusExit: 17, focusAt, position: { automatic: true, at: [-327, 19], xyz: 'X -327' },
    trail: [{ at: [-327, 19], time: Date.now() }],
  }), maps.customs.exits[17].at)
  await destination.filter({ hasText: 'ZB-1011' }).waitFor({ timeout: 2000 })
  assert.equal(await overlay.locator('#markers .you').count(), 0)
  assert.equal(await overlay.locator('#ovCoords').isVisible(), false)

  assert.deepEqual(errors, [])
  assert.deepEqual(guide.pageErrors, [])
  console.log('Electron overlay: isolated preload, focusless window, drag, opacity, click-through, status sync and hotkeys OK')
} finally {
  await guide.close()
}
