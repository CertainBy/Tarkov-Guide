import { shotName } from './shot-name.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { localStamp } from '../web/core.js'
import bundledTasks from '../web/tasks.json' with { type: 'json' }
import bundledItems from '../web/items.json' with { type: 'json' }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const appLogLine = (stamp, text) => stamp + '|test|Info|application|' + text + '\r\n'
const noteLine = (stamp, type, id) =>
  stamp +
  '|push-notifications|Got notification | ChatMessageReceived\r\n' +
  JSON.stringify({ message: { type, templateId: id + ' description' } }, null, 2) +
  '\r\n'

const firstTask = bundledTasks[0]
const secondTask = bundledTasks[1]
const thirdTask = bundledTasks[2]
const sharedItemId = '590c695186f7741e566b64a2'
const bundleHash = createHash('sha256')
  .update(readFileSync('web/tasks.json'))
  .update('\0')
  .update(readFileSync('web/items.json'))
  .digest('hex')

// 1. Instant screenshot positioning (< 1.5s) + YYYY-MM + fresh raid + auto/manual task log + note-edit safety + catalog hot-swap + 360px layout
{
  const guide = await launchDesktopGuide({ width: 1280, height: 800 })
  const { page, logs, game, windowFile } = guide
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  try {
    const sessionDir = join(logs, 'log_sync_e2e')
    mkdirSync(sessionDir, { recursive: true })
    const appLogPath = join(sessionDir, 'session application_000.log')
    const noteLogPath = join(sessionDir, 'session push-notifications_000.log')

    const t0 = localStamp(new Date(Date.now() - 20000))
    writeFileSync(
      appLogPath,
      appLogLine(t0, 'Session mode: Pve') + appLogLine(t0, 'Location: Sandbox'),
    )
    writeFileSync(noteLogPath, '')

    // Wait for initial PvE raid recognition on Ground Zero
    await page.locator('#area strong').filter({ hasText: '中心区' }).waitFor({ timeout: 5000 })
    await guide.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.reconcileWatchers())
    assert.equal(await guide.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.scannerThreaded()), true)

    // 1a. Real screenshot write must locate in < 1500ms (issue #1 acceptance criterion)
    const startMs = Date.now()
    writeFileSync(join(game, shotName('14.5, 3.2, -10.97_0, 0, 0, 1_1.png')), '')
    await page.locator('#xyz').filter({ hasText: 'X 14.5' }).waitFor({ timeout: 1500 })
    const shotLatency = Date.now() - startMs
    assert.ok(shotLatency < 1500, `expected instant screenshot sync < 1500ms, got ${shotLatency}ms`)

    // 1b. Newly created YYYY-MM subfolder screenshot also locates in < 1500ms
    const monthDir = join(game, localStamp().slice(0, 7))
    mkdirSync(monthDir, { recursive: true })
    await sleep(180)
    const monthStart = Date.now()
    writeFileSync(join(monthDir, shotName('25.4, 3.2, -15.1_0, 0, 0, 1_1.png')), '')
    await page.locator('#xyz').filter({ hasText: 'X 25.4' }).waitFor({ timeout: 1500 })
    assert.ok(Date.now() - monthStart < 1500, 'YYYY-MM subfolder screenshot should trigger < 1500ms')

    // 1c. Fresh raid + immediate screenshot (50ms later) switches map & plots shot in < 1500ms
    const tRaid2 = localStamp(new Date(Date.now() - 1000))
    const raid2Start = Date.now()
    writeFileSync(
      appLogPath,
      appLogLine(t0, 'Session mode: Pve') +
        appLogLine(t0, 'Location: Sandbox') +
        appLogLine(tRaid2, 'Location: Woods'),
    )
    await sleep(60)
    writeFileSync(join(game, shotName('-327, 15, 19_0, 0.707, 0, 0.707_1.png')), '')
    await page.locator('#area strong').filter({ hasText: '森林' }).waitFor({ timeout: 1500 })
    await page.locator('#xyz').filter({ hasText: 'X -327' }).waitFor({ timeout: 1500 })
    assert.ok(Date.now() - raid2Start < 1500, 'fresh raid + shot should locate < 1500ms')

    // 1d. Auto mode: local log task accept appears rapidly without waiting 5s
    const tTask1 = localStamp(new Date(Date.now() + 100))
    const logStart = Date.now()
    writeFileSync(noteLogPath, noteLine(tTask1, 10, firstTask.id))
    // First in Line also proves the Therapist conversation in Tour.
    await page.locator('#navigation .badge').filter({ hasText: /^2$/ }).waitFor({ timeout: 1500 })
    assert.ok(Date.now() - logStart < 1500, 'auto task log sync should update < 1500ms via watcher')

    // 1d-2. Editing #note while task completes in background must NOT allow stale Complete button to reopen task
    await page.locator('[data-act="tasks"]').first().click()
    await page.locator('#taskrows [data-act="open:' + firstTask.id + '"]').click()
    await page.locator('#note').focus()
    await page.locator('#note').fill('正在编辑笔记')
    const tTask1Done = localStamp(new Date(Date.now() + 150))
    writeFileSync(noteLogPath, noteLine(tTask1, 10, firstTask.id) + noteLine(tTask1Done, 12, firstTask.id))
    await page.locator('#navigation .badge').filter({ hasText: /^1$/ }).waitFor({ timeout: 1500 })
    // #note keeps focus and text while editing
    assert.equal(await page.inputValue('#note'), '正在编辑笔记')
    // Blurring #note refreshes detail to show done state and button changes to "改回进行中"
    await page.locator('#note').blur()
    await page.locator('#dialog [data-act="complete"]').filter({ hasText: '改回进行中' }).waitFor({ timeout: 2000 })
    assert.equal(await page.inputValue('#taskstate'), 'done')
    // Re-activate firstTask for subsequent tests
    const tTask1Active = localStamp(new Date(Date.now() + 200))
    writeFileSync(
      noteLogPath,
      noteLine(tTask1, 10, firstTask.id) +
        noteLine(tTask1Done, 12, firstTask.id) +
        noteLine(tTask1Active, 10, firstTask.id),
    )
    await page.locator('#navigation .badge').filter({ hasText: /^2$/ }).waitFor({ timeout: 1500 })
    await page.locator('#dialog [data-act="backlist"]').click()

    // 1e. Switch to Manual mode in Task Manual -> persists to window.json, preserves focus/DOM without clobbering
    await page.locator('#taskSyncBar').waitFor({ timeout: 3000 })
    await page.locator('#taskSyncAutoBtn').click()
    await page.locator('#taskSyncAutoBtn').filter({ hasText: '日志手动刷新' }).waitFor({ timeout: 3000 })
    assert.equal(JSON.parse(readFileSync(windowFile, 'utf8')).taskLogAutoRefresh, false)

    // Write second task accept in Manual mode -> MUST NOT auto-merge, pending dot/count appears
    const tTask2 = localStamp(new Date(Date.now() + 250))
    writeFileSync(
      noteLogPath,
      noteLine(tTask1, 10, firstTask.id) +
        noteLine(tTask1Done, 12, firstTask.id) +
        noteLine(tTask1Active, 10, firstTask.id) +
        noteLine(tTask2, 10, secondTask.id),
    )
    await page.locator('#taskSyncLogBtn .pending-dot:not([hidden])').waitFor({ timeout: 1500 })
    assert.equal(await page.locator('#navigation .badge').innerText(), '2', 'manual mode must not auto-merge new tasks')

    // Isolation check: screenshot STILL updates in < 1500ms even while task log sync is Manual!
    await page.locator('#dialog [data-act="close"]').click()
    const isoStart = Date.now()
    writeFileSync(join(game, shotName('-252, 15, -37_0, 0.707, 0, 0.707_1.png')), '')
    await page.locator('#xyz').filter({ hasText: 'X -252' }).waitFor({ timeout: 1500 })
    assert.ok(Date.now() - isoStart < 1500, 'screenshot positioning must stay < 1500ms in manual task mode')
    assert.equal(await page.locator('#navigation .badge').innerText(), '2', 'screenshot sync must not auto-merge tasks in manual mode')

    // Folder changes refresh the source, raid and pending count, never consume pending tasks.
    const otherLogs = join(guide.root, 'other', 'Logs')
    const otherSession = join(otherLogs, 'log_manual')
    mkdirSync(otherSession, { recursive: true })
    writeFileSync(join(otherSession, 'test application_000.log'),
      appLogLine(t0, 'Session mode: Pve') + appLogLine(t0, 'Location: Sandbox'))
    writeFileSync(join(otherSession, 'test push-notifications_000.log'), noteLine(tTask2, 10, thirdTask.id))
    const folderAction = async (action, message, path) => {
      await page.locator('[data-act="logfolder:' + action + '"]').click()
      await page.locator('#logFolderHint').filter({ hasText: message }).waitFor({ timeout: 3000 })
      assert.equal(await page.locator('#navigation .badge').innerText(), '2', action + ' merged pending tasks')
      await page.locator('#logFolderRow').filter({ hasText: path }).waitFor({ timeout: 3000 })
      assert.ok(await page.locator('#settingsTaskLogBtn .pending-dot').isVisible())
    }
    await page.locator('#settings').click()
    await page.locator('[data-act="logfolder:edit"]').click()
    await page.fill('#logFolderPath', logs)
    await folderAction('save', '已应用', logs)
    await guide.setPickLogFolder(otherLogs)
    await folderAction('pick', '已应用', otherLogs)
    await page.locator('#area strong').filter({ hasText: '中心区' }).waitFor({ timeout: 2000 })
    await guide.setPickLogFolder('')
    await folderAction('pick', '取消', otherLogs)
    await folderAction('reset', '已恢复', logs)
    await page.locator('#dialog [data-act="close"]').click()

    // Click manual refresh inside Task Manual -> merges secondTask + shows inline feedback inside modal!
    await page.locator('[data-act="tasks"]').first().click()
    await page.locator('#taskSyncLogBtn').click()
    await page.locator('#taskSyncStatus').filter({ hasText: '已同步 1 项任务进度' }).waitFor({ timeout: 3000 })
    assert.equal(await page.locator('#navigation .badge').innerText(), '3')
    await page.locator('#taskSyncLogBtn').click()
    await page.locator('#taskSyncStatus').filter({ hasText: '任务进度已是最新' }).waitFor({ timeout: 3000 })

    // Reload page in Manual mode -> process-level initialTaskLogSynced prevents re-merging a 3rd task on reload!
    const tTask3 = localStamp(new Date(Date.now() + 300))
    writeFileSync(
      noteLogPath,
      noteLine(tTask1, 10, firstTask.id) +
        noteLine(tTask1Done, 12, firstTask.id) +
        noteLine(tTask1Active, 10, firstTask.id) +
        noteLine(tTask2, 10, secondTask.id) +
        noteLine(tTask3, 10, thirdTask.id),
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('#navigation .badge').waitFor({ timeout: 5000 })
    await sleep(600)
    assert.equal(await page.locator('#navigation .badge').innerText(), '3', 'reload must not replay startup sync in manual mode')

    // Quick refresh from sidebar 「本局任务」 merges the 3rd task
    await page.locator('[data-act="tab:goals"]').click()
    await page.locator('[data-act="refresh-task-logs:sidebar"] .pending-dot').waitFor({ timeout: 1500 })
    await page.locator('[data-act="refresh-task-logs:sidebar"]').click()
    await page.locator('#navigation .badge').filter({ hasText: /^4$/ }).waitFor({ timeout: 3000 })

    // 1f. Online Task Catalog: failure keeps local data, success hot-swaps Task Manual + Stock + Market (both quest-only & shared items!) + history back + concurrent reset
    const newItemId = '699999999999999999999999'
    const updatedTasks = structuredClone(bundledTasks)
    updatedTasks[0].name = '新手上路 · 在线热更新'
    updatedTasks[0].goals.push({
      id: '699999999999999999999991',
      name: '上交在线测试专属芯片',
      n: 2,
      optional: false,
      points: [],
      supply: { group: 'give', ids: [newItemId], flags: ['战局中找到', '任务专用'] },
    })
    const updatedItems = {
      ...structuredClone(bundledItems),
      [sharedItemId]: {
        ...bundledItems[sharedItemId],
        name: '力百汀热更新译名',
      },
      [newItemId]: { name: '在线测试专属芯片', en: 'Online Test Quest Chip', short: '测试芯片' },
    }

    await guide.setHook(
      (_e, { nextTasks, nextItems, baseTasks, baseItems }) => {
        globalThis.__tarkovTestHooks._catalogRev = 1
        globalThis.__tarkovTestHooks._catalogFail = true
        globalThis.__tarkovTestHooks._catalogDelayed = false
        globalThis.__tarkovTestHooks._catalogResetGen = 0
        globalThis.__tarkovTestHooks.updateTaskCatalog = async () => {
          const startGen = globalThis.__tarkovTestHooks._catalogResetGen
          if (globalThis.__tarkovTestHooks._catalogDelayed) {
            await new Promise((resolve) => {
              globalThis.__tarkovTestHooks._resolveCatalogDelay = resolve
            })
          }
          if (globalThis.__tarkovTestHooks._catalogResetGen !== startGen) {
            const err = new Error('任务资料已重置，已取消本次更新')
            err.code = 'RESET_SUPERSEDED'
            throw err
          }
          if (globalThis.__tarkovTestHooks._catalogFail) throw new Error('离线测试失败')
          globalThis.__tarkovTestHooks._catalogRev++
          return {
            tasks: structuredClone(nextTasks),
            items: structuredClone(nextItems),
            source: 'cache',
            updatedAt: Date.now(),
            revision: globalThis.__tarkovTestHooks._catalogRev,
          }
        }
        globalThis.__tarkovTestHooks.resetTaskCatalog = () => {
          globalThis.__tarkovTestHooks._catalogResetGen++
          globalThis.__tarkovTestHooks._catalogRev++
          return {
            tasks: structuredClone(baseTasks),
            items: structuredClone(baseItems),
            source: 'bundle',
            updatedAt: null,
            revision: globalThis.__tarkovTestHooks._catalogRev,
          }
        }
      },
      { nextTasks: updatedTasks, nextItems: updatedItems, baseTasks: bundledTasks, baseItems: bundledItems },
    )

    // Failure shows inline error inside Task Manual and keeps original task name
    await page.locator('[data-act="tasks"]').first().click()
    await page.locator('#taskSyncCatalogBtn').click()
    await page.locator('#taskSyncStatus').filter({ hasText: /离线测试失败/ }).waitFor({ timeout: 3000 })
    assert.match(await page.locator('#taskrows').innerText(), new RegExp(firstTask.name))

    // Success hot-swaps Task Manual WITHOUT reload
    await guide.setHook(() => {
      globalThis.__tarkovTestHooks._catalogFail = false
    })
    await page.locator('#taskSyncCatalogBtn').click()
    await page.locator('#taskSyncStatus').filter({ hasText: /任务资料已更新/ }).waitFor({ timeout: 3000 })
    assert.match(await page.locator('#taskrows').innerText(), /新手上路 · 在线热更新/)

    // Narrow viewport (360px) Task Manual has no horizontal overflow
    await guide.setViewport(360, 780)
    assert.ok(await page.locator('#inside').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await guide.setViewport(1280, 800)
    await page.locator('#dialog [data-act="close"]').click()

    // Hot-swap visible in Market modal (物品价值) for BOTH new quest-only item AND shared item
    await page.locator('[data-act="market"]').first().click()
    await page.fill('#marketSearch', '力百汀热更新译名')
    await page.locator('#refDetail').filter({ hasText: '力百汀热更新译名' }).waitFor({ timeout: 3000 })
    await page.fill('#marketSearch', '在线测试专属芯片')
    await page.locator('#refDetail').filter({ hasText: '在线测试专属芯片' }).waitFor({ timeout: 3000 })
    assert.doesNotMatch(await page.locator('#refDetail').innerText(), /任务用途|藏身处升级/)
    await page.locator('#dialog [data-act="close"]').click()

    // Concurrent update superseded by Reset in Settings
    await guide.setHook(() => {
      globalThis.__tarkovTestHooks._catalogDelayed = true
    })
    await page.locator('#settings').click()
    await page.locator('#settingsTaskCatalogUpdate').click()
    await page.locator('#settingsTaskCatalogStatus').filter({ hasText: /正在从 Tarkov.dev/ }).waitFor({ timeout: 3000 })
    await page.locator('#settingsTaskCatalogReset').click()
    await guide.confirmPrompt()
    await page.locator('#taskCatalogSummary').filter({ hasText: /内置任务资料/ }).waitFor({ timeout: 3000 })
    await guide.setHook(() => {
      globalThis.__tarkovTestHooks._catalogDelayed = false
      globalThis.__tarkovTestHooks._resolveCatalogDelay?.()
    })
    await sleep(200)
    assert.match(await page.locator('#taskCatalogSummary').innerText(), /内置任务资料/)

    assert.deepEqual(errors, [])
    console.log('Sync E2E (1): <1.5s watch, YYYY-MM, fresh raid, note-edit safety, manual/auto isolation, reload guard, hot-swap (shared+quest) & concurrent reset OK')
  } finally {
    await guide.close()
  }
}

// 2. Fresh process startup: Manual mode syncs ONCE at startup; watcher-disabled 5s fallback works
{
  const sharedRoot = mkdtempSync(join(tmpdir(), 'pve-sync-startup-'))
  let guide = null
  try {
    const logsDir = join(sharedRoot, 'Logs')
    const gameDir = join(sharedRoot, 'Screenshots')
    const dataDir = join(sharedRoot, 'data')
    const userDataDir = join(sharedRoot, 'userData')
    const sessionDir = join(logsDir, 'log_boot')
    for (const d of [sessionDir, gameDir, dataDir, userDataDir]) mkdirSync(d, { recursive: true })

    const t0 = localStamp(new Date(Date.now() - 15000))
    const noteLogPath = join(sessionDir, 'boot push-notifications_000.log')
    writeFileSync(
      join(sessionDir, 'boot application_000.log'),
      appLogLine(t0, 'Session mode: Pve') + appLogLine(t0, 'Location: Sandbox'),
    )
    writeFileSync(noteLogPath, noteLine(t0, 10, firstTask.id))
    writeFileSync(
      join(dataDir, 'window.json'),
      JSON.stringify({
        bounds: { width: 1280, height: 800 },
        maximized: false,
        alwaysOnTop: false,
        closeToTray: false,
        hotkeyEnabled: true,
        hotkey: 'Alt+M',
        taskLogAutoRefresh: false,
        taskCatalogAutoUpdate: false,
      }),
    )

    guide = await launchDesktopGuide({
      width: 1280,
      height: 800,
      logs: logsDir,
      game: gameDir,
      dataDir,
      userDataDir,
      extraEnv: { TARKOV_GUIDE_DISABLE_WATCH: '1' },
    })
    const errors = []
    guide.page.on('pageerror', (e) => errors.push(e.message))

    // One startup notification contributes First in Line and Tour.
    await guide.page.locator('#navigation .badge').filter({ hasText: /^2$/ }).waitFor({ timeout: 5000 })

    // Subsequent runtime task event does NOT auto-merge in Manual mode
    const t1 = localStamp(new Date(Date.now() + 100))
    writeFileSync(noteLogPath, noteLine(t0, 10, firstTask.id) + noteLine(t1, 10, secondTask.id))

    // Meanwhile, with watcher disabled (TARKOV_GUIDE_DISABLE_WATCH=1), 5s fallback STILL locates a new screenshot!
    writeFileSync(join(gameDir, shotName('12.5, 3.2, -11.5_0, 0, 0, 1_1.png')), '')
    await guide.page.locator('#xyz').filter({ hasText: 'X 12.5' }).waitFor({ timeout: 8500 })
    // A late-opened overlay must start on the first poll and receive the next one even in the tray.
    const opening = guide.electronApp.waitForEvent('window')
    await guide.page.locator('#toggleOverlay').click()
    const overlay = await opening
    const coords = (x) => overlay.locator('#ovCoords').filter({ hasText: 'X ' + x })
    await coords(12.5).waitFor({ timeout: 3500 })
    await guide.electronApp.evaluate(() => globalThis.__tarkovDesktopApp.toggleVisibility())
    writeFileSync(join(gameDir, shotName('25.4, 3.2, -15.1_0, 0.707, 0, 0.707_1.png')), '')
    await Promise.all([
      guide.page.locator('#xyz').filter({ hasText: 'X 25.4' }).waitFor({ timeout: 8100 }),
      coords(25.4).waitFor({ timeout: 8100 }),
    ])
    const latest = await overlay.evaluate(async () => (await window.tarkovOverlay.bootstrap()).statusEnvelope)
    assert.equal(latest.data.shot.x, 25.4)
    assert.deepEqual(latest.data.shots.map((shot) => shot.x), [12.5, 25.4])
    assert.deepEqual(Object.keys(latest.data).sort(), ['mode', 'raid', 'shot', 'shots'])
    assert.equal(
      await guide.page.locator('#navigation .badge').innerText(),
      '2',
      'manual mode must not merge second task during fallback poll',
    )
    assert.deepEqual(errors, [])
    console.log('Sync E2E (2): manual startup single-sync + disabled-watcher 5s fallback OK')
  } finally {
    await guide?.close({ keepRoot: true })
    rmSync(sharedRoot, { recursive: true, force: true })
  }
}

// 3. Real 24-hour startup auto-update gate (23h cache skipped; 25h cache updates once per process launch)
{
  const sharedRoot = mkdtempSync(join(tmpdir(), 'pve-sync-autoupdate-'))
  let guide = null
  try {
    const logsDir = join(sharedRoot, 'Logs')
    const gameDir = join(sharedRoot, 'Screenshots')
    const dataDir = join(sharedRoot, 'data')
    const userDataDir = join(sharedRoot, 'userData')
    for (const d of [logsDir, gameDir, dataDir, userDataDir]) mkdirSync(d, { recursive: true })

    // Write a REAL 23-hour-old tasks.json cache so taskFeed.shouldAutoUpdate() returns false!
    writeFileSync(
      join(dataDir, 'tasks.json'),
      JSON.stringify({
        format: 1,
        asOf: Date.now() - 23 * 3600000,
        appVersion: '0.1.0',
        bundleHash,
        tasks: bundledTasks,
        items: bundledItems,
      }),
    )
    writeFileSync(
      join(dataDir, 'window.json'),
      JSON.stringify({
        bounds: { width: 1280, height: 800 },
        maximized: false,
        alwaysOnTop: false,
        closeToTray: false,
        hotkeyEnabled: true,
        hotkey: 'Alt+M',
        taskLogAutoRefresh: true,
        taskCatalogAutoUpdate: false,
      }),
    )

    guide = await launchDesktopGuide({
      width: 1280,
      height: 800,
      logs: logsDir,
      game: gameDir,
      dataDir,
      userDataDir,
    })
    const errors = []
    guide.page.on('pageerror', (e) => errors.push(e.message))

    // Enable startup auto-update via Settings UI
    await guide.page.locator('#settings').click()
    await guide.page.locator('#dialog [data-act="pref:taskCatalogAutoUpdate"]').click()
    await guide.page.locator('#dialog [data-act="pref:taskCatalogAutoUpdate"].on').waitFor({ timeout: 3000 })
    assert.equal(JSON.parse(readFileSync(join(dataDir, 'window.json'), 'utf8')).taskCatalogAutoUpdate, true)
    await guide.page.locator('#dialog [data-act="close"]').click()

    const autoTasks = structuredClone(bundledTasks)
    autoTasks[0].name = '新手上路 · 24h自动更新'

    // 3a. With real 23h cache (NO mocked shouldAutoUpdate!), startup check must NOT invoke updateTaskCatalog
    await guide.setHook(
      (_e, { nextTasks, nextItems }) => {
        globalThis.__tarkovTestHooks._autoCalls = 0
        globalThis.__tarkovTestHooks.updateTaskCatalog = async () => {
          globalThis.__tarkovTestHooks._autoCalls++
          return {
            tasks: structuredClone(nextTasks),
            items: structuredClone(nextItems),
            source: 'cache',
            updatedAt: Date.now(),
            revision: 99,
          }
        }
        globalThis.__tarkovDesktopApp.resetStartupCatalogCheck()
      },
      { nextTasks: autoTasks, nextItems: bundledItems },
    )
    await guide.page.reload({ waitUntil: 'domcontentloaded' })
    await guide.page.locator('[data-act="tasks"]').first().waitFor({ timeout: 5000 })
    await sleep(300)
    assert.equal(
      await guide.electronApp.evaluate(() => globalThis.__tarkovTestHooks._autoCalls),
      0,
      '23h-old cache must NOT trigger startup auto-update',
    )
    await guide.close({ keepRoot: true })
    guide = null

    // 3b. Rewrite tasks.json cache as 25h old -> real taskFeed.shouldAutoUpdate() returns true!
    writeFileSync(
      join(dataDir, 'tasks.json'),
      JSON.stringify({
        format: 1,
        asOf: Date.now() - 25 * 3600000,
        appVersion: '0.1.0',
        bundleHash,
        tasks: bundledTasks,
        items: bundledItems,
      }),
    )
    // Start with taskCatalogAutoUpdate disabled for boot, attach spy, enable & resetStartupCatalogCheck without mocking shouldAutoUpdate!
    writeFileSync(
      join(dataDir, 'window.json'),
      JSON.stringify({
        bounds: { width: 1280, height: 800 },
        maximized: false,
        alwaysOnTop: false,
        closeToTray: false,
        hotkeyEnabled: true,
        hotkey: 'Alt+M',
        taskLogAutoRefresh: true,
        taskCatalogAutoUpdate: false,
      }),
    )
    guide = await launchDesktopGuide({
      width: 1280,
      height: 800,
      logs: logsDir,
      game: gameDir,
      dataDir,
      userDataDir,
    })
    guide.page.on('pageerror', (e) => errors.push(e.message))
    await guide.setHook(
      (_e, { nextTasks, nextItems }) => {
        globalThis.__tarkovTestHooks._autoCalls = 0
        globalThis.__tarkovTestHooks.updateTaskCatalog = async () => {
          globalThis.__tarkovTestHooks._autoCalls++
          return {
            tasks: structuredClone(nextTasks),
            items: structuredClone(nextItems),
            source: 'cache',
            updatedAt: Date.now(),
            revision: 99,
          }
        }
        globalThis.__tarkovDesktopApp.applyPrefsUpdate({ taskCatalogAutoUpdate: true })
        globalThis.__tarkovDesktopApp.resetStartupCatalogCheck()
      },
      { nextTasks: autoTasks, nextItems: bundledItems },
    )
    await guide.page.reload({ waitUntil: 'domcontentloaded' })
    await guide.page.locator('[data-act="tasks"]').first().waitFor({ timeout: 5000 })
    await guide.page.locator('[data-act="tasks"]').first().click()
    await guide.page.locator('#taskrows').filter({ hasText: '新手上路 · 24h自动更新' }).waitFor({ timeout: 5000 })

    // Reloading again in the same process must NOT run startup auto-update a second time
    await guide.page.reload({ waitUntil: 'domcontentloaded' })
    await guide.page.locator('[data-act="tasks"]').first().waitFor({ timeout: 5000 })
    await sleep(300)
    assert.equal(
      await guide.electronApp.evaluate(() => globalThis.__tarkovTestHooks._autoCalls),
      1,
      '25h-old cache must trigger startup auto-update exactly once per process',
    )
    assert.deepEqual(errors, [])
    console.log('Sync E2E (3): real 24h startup auto-update gate (23h skip / 25h trigger once) OK')
  } finally {
    await guide?.close({ keepRoot: true })
    rmSync(sharedRoot, { recursive: true, force: true })
  }
}
