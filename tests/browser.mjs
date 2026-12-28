import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { locations } from '../web/landmarks.js'
import maps from '../web/maps.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }
import { launchDesktopGuide } from './guide-fixture.mjs'

mkdirSync('.work', { recursive: true })
const guide = await launchDesktopGuide({ width: 1280, height: 800 })
const p = guide.page

try {
  p.setDefaultTimeout(4000)
  const errors = []
  p.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })

  // Verify pure Electron protocol & sandbox isolation
  assert.ok(p.url().startsWith('app://guide/'), 'must load via app://guide/ custom protocol, got ' + p.url())
  const sec = await p.evaluate(() => ({
    hasBridge: typeof window.tarkovGuide === 'object' && typeof window.tarkovGuide.bootstrap === 'function',
    hasRequire: typeof window.require !== 'undefined',
    hasProcess: typeof window.process !== 'undefined',
  }))
  assert.equal(sec.hasBridge, true)
  assert.equal(sec.hasRequire, false)
  assert.equal(sec.hasProcess, false)
  assert.equal(await p.title(), 'Tarkov-Guide')
  assert.equal(await p.locator('.brand strong').innerText(), 'Tarkov-Guide')
  assert.equal(
    await p.locator('[data-act="stock"],[data-act="hideout"],[data-act="tab:stock"]').count(),
    0,
  )

  const click = (a) =>
    p
      .locator('[data-act="' + a + '"]')
      .first()
      .click()
  const snap = async (n) => {
    await p.waitForTimeout(100)
    await p.screenshot({ path: '.work/' + n + '.png' })
  }

  let seen = 0,
    levels = 0
  for (const k of Object.keys(locations)) {
    await click('maps')
    await click('map:' + k)
    await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
    assert.equal(await p.locator('#area strong').innerText(), maps[k].name)
    assert.equal(
      await p.locator('#lines polyline,.way,[data-act="course"],[data-act="tab:guide"]').count(),
      0,
    )
    assert.ok((await p.locator('.marker.label').count()) > 0, 'visible landmarks on ' + k)
    seen++
    await snap('map-' + k)
    const m = maps[k]
    if (m.layers.length + (m.ground ? 1 : 0) > 1) {
      for (let j = 0; j < m.layers.length + (m.ground ? 1 : 0); j++) {
        await click('floor')
        await click('level:' + j)
        await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
        levels++
      }
    }
    await click('tab:exits')
    assert.equal(
      await p.locator('#panel .row').count(),
      k === 'terminal' ? 1 : m.exits.filter((e) => e.side !== 'scav').length,
    )
    await click('side:scav')
  }
  console.log('Maps / floor selections', seen, levels)

  await click('maps')
  await click('map:ground-zero')
  await click('tab:exits')
  await click('exit:4')
  assert.ok(await p.locator('#panel .chosen').count())
  await click('landmarks')
  await click('land:0')
  assert.equal(await p.locator('.you').count(), 1)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  assert.match(await p.locator('#legend').innerText(), /我的位置/)
  await click('landmarks')
  await p.fill('#landSearch', '天际')
  assert.ok((await p.locator('#landResults .row').count()) >= 1)
  await p.locator('#landResults .row').first().click()
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  await click('position')
  await p.fill('#shot', '2026-12-19[06-28]_-16.1, 24.2, 335.00_-0.09, 0.1, 0.1, 1_1.01 (0).png')
  await click('paste')
  assert.equal(await p.locator('.loc').innerText(), '截图位置')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.match(await p.locator('#xyz').innerText(), /X -16\.1\s+Y 24\.2\s+Z 335\s+·\s+朝向/)
  const coords = await p.locator('#xyz').boundingBox()
  const notice = await p.locator('#toast').boundingBox()
  assert.ok(
    notice.y + notice.height <= coords.y || notice.x >= coords.x + coords.width,
    'coordinates visible during notice',
  )
  await click('position')
  await p.fill('#shot', '2026-12-19[06-30]_43.0, 24.2, 150.00_0, 0.707, 0, 0.707_2.01 (0).png')
  await click('paste')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  assert.equal(await p.locator('#lines polyline').count(), 0)
  await snap('heading-trail')
  await click('position')
  await click('locopt:heading')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  assert.doesNotMatch(await p.locator('#xyz').innerText(), /朝向/)
  await click('locopt:trail')
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)
  await click('locopt:heading')
  await click('locopt:trail')
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  await click('clearpos')
  assert.equal(await p.locator('#xyz').count(), 0)
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)

  // Auto-floor switching via screenshot Y height on Interchange
  await click('maps')
  await click('map:interchange')
  await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
  assert.match(await p.locator('[data-act="floor"]').innerText(), /地面层/)
  assert.equal(await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count(), 0)
  await click('position')
  await p.fill('#shot', '2026-12-19[07-01]_0.0, 28.0, 0.0_0, 0.707, 0, 0.707_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /一层/)
  assert.ok((await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count()) >= 1)
  await snap('interchange-1f')
  await click('position')
  await p.fill('#shot', '2026-12-19[07-02]_0.0, 36.5, 0.0_0, 0, 0, 1_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /二层/)
  assert.equal(await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).count(), 0)
  await snap('interchange-2f')
  await click('position')
  await click('locopt:autoFloor')
  await p.fill('#shot', '2026-12-19[07-03]_0.0, 28.0, 0.0_0, 0, 0, 1_1.0 (0).png')
  await click('paste')
  assert.match(await p.locator('[data-act="floor"]').innerText(), /二层/)
  await click('position')
  await click('locopt:autoFloor')
  await click('clearpos')

  // Search English shop name in landmark modal and verify auto-switch to its floor + non-directional pulse dot
  await click('landmarks')
  await p.fill('#landSearch', 'Kiba')
  assert.ok((await p.locator('#landResults .row', { hasText: 'Kiba 枪店' }).count()) >= 1)
  await snap('landmark-search')
  await p.locator('#landResults .row', { hasText: 'Kiba 枪店' }).first().click()
  assert.match(await p.locator('[data-act="floor"]').innerText(), /一层/)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'dot')
  await snap('dot-no-heading')
  await p.locator('.marker.label', { hasText: 'Kiba 枪店' }).first().click()
  assert.match(await p.locator('#bubble .bubble-sub').innerText(), /Kiba/)
  await click('hide')

  // Zooming in on Streets reveals Tier-2 buildings and Tier-3 street names
  await click('maps')
  await click('map:streets-of-tarkov')
  await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
  await click('zoom:1')
  await click('zoom:1')
  assert.ok((await p.locator('.marker.label.tier-2').count()) > 0, 'tier-2 buildings appear on zoom')
  assert.ok((await p.locator('.marker.label.tier-3').count()) > 0, 'tier-3 streets appear on zoom')
  await snap('streets-zoomed')

  // Task notes immediately saved to main-process snapshot & persisted across immediate reload (no localStorage)
  await click('maps')
  await click('map:ground-zero')
  await click('tab:goals')
  await click('maptasks')
  await click('open:657315ddab5a49b71f098853')
  await p.selectOption('#taskstate', 'active')
  await click('change:1:1')
  await click('pin:657315ddab5a49b71f098853')
  await p.fill('#note', '保留绷带')
  await click('showgoal:0:ground-zero')
  await snap('taskmark')
  assert.ok(await p.locator('.marker.quest').count())
  // Immediately reload without waiting for debounce: main-process memory snapshot preserves last note!
  await p.reload({ waitUntil: 'domcontentloaded' })
  await p.locator('#navigation button').first().waitFor()
  assert.equal(await p.evaluate(() => localStorage.length), 0, 'must not write to browser localStorage')
  await click('tasks')
  await click('filter:pins')
  await click('open:657315ddab5a49b71f098853')
  assert.equal(await p.inputValue('#note'), '保留绷带')
  assert.equal(await p.locator('.counter span').innerText(), '1 / 3')
  await click('complete')
  assert.equal(await p.inputValue('#taskstate'), 'done')
  await click('backlist')
  await click('newtask')
  await p.fill('#customname', '学习地图')
  await p.fill('#customgoals', '获取钥匙\n到地下室')
  await click('create')
  await click('tick:0')
  await click('backlist')
  await click('category:custom')
  assert.equal(await p.locator('#taskrows .row').count(), 1)
  assert.match(await p.locator('#taskrows').innerText(), /学习地图/)
  await click('close')

  // Desktop features: always-on-top pin toggle, settings data dir, manual update check, native backup export/import
  await click('toggle-pin')
  await p.locator('#pinWindow.pinned').waitFor()
  assert.equal(
    await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()),
    true,
  )
  const savedWin = JSON.parse(readFileSync(guide.windowFile, 'utf8'))
  assert.equal(savedWin.alwaysOnTop, true)
  await click('toggle-pin')
  assert.equal(await p.locator('#pinWindow.pinned').count(), 0)

  await click('settings')
  assert.equal(await p.locator('#dataDirPath').innerText(), guide.dataDir)
  assert.ok((await p.locator('#appVersion').innerText()).includes(pkg.version))
  assert.equal(await p.locator('.update-row', { has: p.locator('#appVersion') }).locator('strong').innerText(), 'Tarkov-Guide')
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks.checkUpdate = async () => ({
      status: 'update-available',
      version: '0.3.0',
      url: 'https://github.com/CertainBy/Tarkov-Guide/releases/tag/v0.3.0',
      error: '',
    })
    globalThis.__tarkovTestHooks.openedUrls = []
    globalThis.__tarkovTestHooks.openExternal = (u) => globalThis.__tarkovTestHooks.openedUrls.push(u)
  })
  await click('check-update')
  await p.locator('#updateStatus').filter({ hasText: 'v0.3.0' }).waitFor()
  await p.locator('#updateStatus [data-act="ext"]').click()
  const openedUrls = await guide.setHook(() => globalThis.__tarkovTestHooks.openedUrls)
  assert.deepEqual(openedUrls, ['https://github.com/CertainBy/Tarkov-Guide/releases/tag/v0.3.0'])

  // Hotkey conflict warning, closeToTray hiding behavior, and visibility toggle
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks.registerHotkey = () => false
  })
  await click('hotkey-record')
  await p.keyboard.press('Control+Shift+KeyK')
  await p.locator('#hotkeyHint.red').filter({ hasText: '已被其他程序占用' }).waitFor()
  await guide.setHook(() => {
    globalThis.__tarkovTestHooks.registerHotkey = () => true
  })
  await click('hotkey-reset')
  await p.locator('#hotkeyHint.green').filter({ hasText: 'Alt+M' }).waitFor()

  // Toggle visibility (Alt+M / tray action): visible -> hide -> show
  await guide.setHook(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  assert.equal(
    await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
    false,
  )
  await guide.setHook(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  assert.equal(
    await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
    true,
  )

  // Close-to-tray hides window instead of quitting when enabled, and toggling keeps settings scroll position
  await p.locator('[data-act="pref:closeToTray"]').scrollIntoViewIfNeeded()
  const scrollBeforeToggle = await p.locator('#inside').evaluate((el) => el.scrollTop)
  assert.ok(scrollBeforeToggle > 100, 'settings dialog should be scrolled to closeToTray')
  await click('pref:closeToTray')
  await p.waitForTimeout(80)
  const scrollAfterToggle = await p.locator('#inside').evaluate((el) => el.scrollTop)
  assert.ok(
    Math.abs(scrollAfterToggle - scrollBeforeToggle) <= 2,
    `settings toggle must preserve scrollTop (${scrollBeforeToggle} -> ${scrollAfterToggle})`,
  )
  assert.equal(JSON.parse(readFileSync(guide.windowFile, 'utf8')).closeToTray, true)
  await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await p.waitForTimeout(150)
  assert.equal(
    await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
    false,
  )
  await guide.setHook(() => globalThis.__tarkovDesktopApp.toggleVisibility())
  assert.equal(
    await guide.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
    true,
  )
  await click('pref:closeToTray')
  await click('close')

  // Tray quit must check flushSync error and stay alive when user cancels quit
  const flushCancelCheck = await guide.electronApp.evaluate(() => {
    const store = globalThis.__tarkovDesktopApp.getStateStore()
    const origFlush = store.flushSync
    let prompted = ''
    globalThis.__tarkovTestHooks.onFlushError = (msg) => {
      prompted = msg
      return false
    }
    store.flushSync = () => {
      throw new Error('simulated disk full on tray quit')
    }
    try {
      globalThis.__tarkovDesktopApp.requestUserQuit()
      return { prompted, alive: !globalThis.__tarkovDesktopApp.win.isDestroyed() }
    } finally {
      store.flushSync = origFlush
      delete globalThis.__tarkovTestHooks.onFlushError
    }
  })
  assert.match(flushCancelCheck.prompted, /simulated disk full/)
  assert.equal(flushCancelCheck.alive, true)

  // Verify reloadState blocks stale pre-reload saveState until fresh bootstrap, and unsaved badge stays visible at <=1190px
  const reloadGuardOk = await p.evaluate(async () => {
    const reloaded = await window.tarkovGuide.reloadState()
    const staleWrite = await window.tarkovGuide.saveState({ stale: true })
    const staleReset = await window.tarkovGuide.saveStateNow({ stale: true })
    const reboost = await window.tarkovGuide.bootstrap()
    return { reloadedOk: reloaded?.ok, staleBlocked: !staleWrite.ok && !staleReset.ok, hasState: Boolean(reboost?.state) }
  })
  assert.deepEqual(reloadGuardOk, { reloadedOk: true, staleBlocked: true, hasState: true })

  await guide.setViewport(900, 800)
  const unsavedVis = await p.evaluate(() => {
    const el = document.getElementById('status')
    const hiddenNormal = getComputedStyle(el).display === 'none'
    el.classList.add('unsaved')
    const visibleUnsaved = getComputedStyle(el).display !== 'none'
    el.classList.remove('unsaved')
    return { hiddenNormal, visibleUnsaved }
  })
  assert.deepEqual(unsavedVis, { hiddenNormal: true, visibleUnsaved: true })
  await guide.setViewport(1280, 800)

  // License reader in-app modal
  await click('settings')
  await p.locator('#dialog [data-act="credits"]').click()
  assert.match(await p.innerText('#inside'), /免责声明/)
  for (const url of ['https://escapefromtarkov.fandom.com/', 'https://tarkov.dev/maps']) {
    assert.equal(await p.locator('#dialog [data-act="ext"][data-url="' + url + '"]').count(), 1)
  }
  await click('license:lucide.txt')
  assert.match(await p.locator('.license-text').innerText(), /ISC License|MIT License|Lucide/i)
  await p.locator('#dialog [data-act="credits"]').click()
  await click('close')

  // Export & import v1 backup via IPC native dialog hooks + #promptDialog
  await click('settings')
  // Exporting directly over internal dataDir state.json must be rejected cleanly
  await guide.setExportPath(guide.stateFile)
  await click('export')
  const blockMsg = await guide.confirmPrompt()
  assert.match(blockMsg, /不能直接覆盖程序内部数据文件/)

  const exportFile = join(guide.root, 'exported-backup.json')
  await guide.setExportPath(exportFile)
  await click('export')
  await p.locator('#toast').filter({ hasText: '已导出备份' }).waitFor()
  const backup = JSON.parse(readFileSync(exportFile, 'utf8'))
  assert.equal(backup.format, 1)
  await guide.setImportPayload({ path: exportFile })
  const reread = await p.evaluate(() => window.tarkovGuide.importBackup())
  assert.deepEqual(reread, { ok: true, cancelled: false, state: backup.state })
  backup.state.learned = ['ground-zero:1']
  backup.state.layers = { exits: false }
  backup.state.hideout = { levels: { legacy: 1 }, targets: {}, held: {} }
  backup.state.manual['657315ddab5a49b71f098853'].held = { legacyGoal: 2 }
  await guide.setImportPayload({ cancelled: false, text: JSON.stringify(backup) })
  await click('import')
  const reloadDone = p.waitForEvent('load')
  await guide.confirmPrompt()
  await reloadDone
  await p.locator('#navigation button').first().waitFor()
  await click('tasks')
  await p.fill('#query', '学习地图')
  assert.equal(await p.locator('#taskrows .row').count(), 1)
  await click('close')

  // State written cleanly to disk state.json without legacy hideout/held/learned fields
  await p.evaluate(() => window.tarkovGuide.flushState())
  const diskState = JSON.parse(readFileSync(guide.stateFile, 'utf8'))
  assert.equal(diskState.custom[0].name, '学习地图')
  assert.deepEqual(diskState.layers, { labels: true, exits: false, danger: true, tasks: true, switches: false })
  assert.equal('hideout' in diskState, false)
  assert.equal('learned' in diskState, false)
  assert.equal('held' in diskState.manual['657315ddab5a49b71f098853'], false)

  // Narrow viewport + live status polling mock
  await click('maps')
  await click('map:ground-zero')
  await guide.setViewport(390, 844)
  await snap('phone')
  const response = {
    count: 1,
    tasks: {},
    logsFound: true,
    shotsFound: true,
    mode: 'pve',
    raid: { key: 'Woods', stamp: new Date(Date.now() - 15000).toISOString() },
    shotConfig: { custom: 'D:\\Documents\\CustomShots\\Screenshots', temporary: false, canPick: true },
    shotFolders: [
      { path: 'D:\\Documents\\CustomShots\\Screenshots', state: 'plain' },
      { path: 'D:\\Documents\\Escape from Tarkov\\Screenshots', state: 'missing' },
    ],
    shot: null,
  }
  await guide.setStatusMock(response)
  await p.reload({ waitUntil: 'domcontentloaded' })
  await p.locator('#area strong').filter({ hasText: '森林' }).waitFor({ timeout: 5000 })
  assert.equal(await p.locator('.you').count(), 0)
  await click('position')
  assert.match(await p.locator('#shotFolders').innerText(), /CustomShots[\s\S]*无坐标/)
  assert.match(await p.locator('#shotFolders').innerText(), /尚未创建/)
  await p.fill('#shot', 'EscapeFromTarkov_example.jpg')
  await click('paste')
  assert.match(await p.locator('#shotHint').innerText(), /文件名/)
  await snap('screenshot-waiting')

  response.shotFolders[1].state = 'coordinates'
  const t1 = Date.now() - 5000
  const t2 = Date.now()
  response.shot = { x: -327, y: 15, z: 19, q: [0, 0.707, 0, 0.707], time: t2 }
  response.shots = [
    { x: -252, y: 15, z: -37, q: [0, 0.707, 0, 0.707], time: t1 },
    response.shot,
  ]
  await guide.setStatusMock(response)
  await p.locator('#shotStatus').filter({ hasText: 'X -327' }).waitFor({ timeout: 9000 })
  assert.equal(await p.inputValue('#shot'), 'EscapeFromTarkov_example.jpg')
  assert.match(await p.locator('#shotFolders').innerText(), /有坐标/)
  await click('close')
  assert.equal(await p.locator('.you').count(), 1)
  assert.equal(await p.locator('.you').getAttribute('data-mode'), 'heading')
  assert.equal(await p.locator('#lines .trail-seg').count(), 1)
  assert.match(await p.locator('#xyz').innerText(), /X -327\s+Y 15\s+Z 19\s+·\s+朝向/)
  await snap('screenshot-located')

  // Clearing position records trail cutoff so next shot C does not resurrect cleared A/B
  await click('position')
  await click('clearpos')
  assert.equal(await p.locator('#lines .trail-seg').count(), 0)
  const t3 = Date.now() + 1000
  response.shot = { x: 10, y: 15, z: -3, q: [0, 1, 0, 0], time: t3 }
  response.shots = [...response.shots, response.shot]
  await guide.setStatusMock(response)
  await p.locator('#xyz').filter({ hasText: 'X 10' }).waitFor({ timeout: 9000 })
  assert.equal(await p.locator('#lines .trail-seg').count(), 0, 'cleared shots A/B do not resurrect when C arrives')

  // Auto-switch raid closes stale map-scoped landmark modal instead of indexing wrong map
  await click('landmarks')
  assert.equal(await p.locator('#dialog').evaluate((el) => el.open), true)
  response.raid = { key: 'bigmap', stamp: new Date(Date.now() + 2000).toISOString() }
  response.shot = null
  response.shots = []
  await guide.setStatusMock(response)
  await p.locator('#area strong').filter({ hasText: '海关' }).waitFor({ timeout: 9000 })
  assert.equal(await p.locator('#dialog').evaluate((el) => el.open), false)

  console.log(
    'Electron desktop: maps, landmarks, screenshot, task status, pins, reload, notes, backup, pin/update/license OK',
  )
  assert.deepEqual(errors, [])
} finally {
  await guide.close()
}

// A syntactically valid but unusable archive must still get a working recovery UI.
const invalidData = mkdtempSync(join(tmpdir(), 'pve-archive-'))
const original = Buffer.from('  {"custom":null,"hideout":{"legacy":true}} \r\n')
let recovered
try {
  writeFileSync(join(invalidData, 'state.json'), original)
  recovered = await launchDesktopGuide({ dataDir: invalidData })
  assert.match(await recovered.confirmPrompt(), /本地存档已保护隔离/)
  const copy = readdirSync(invalidData).find((name) => name.startsWith('state.json.corrupt-'))
  assert.deepEqual(readFileSync(join(invalidData, copy)), original)
  await recovered.page.locator('#settings').click()
  await recovered.page.locator('#desktopPrefsBox').waitFor({ timeout: 4000 })
} finally {
  await recovered?.close()
  rmSync(invalidData, { recursive: true, force: true })
}
