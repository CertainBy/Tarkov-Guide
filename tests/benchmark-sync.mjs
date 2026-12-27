// Optional end-to-end measurement. All files, including Electron profiles, are disposable fixtures.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { localStamp } from '../web/core.js'
import { launchDesktopGuide } from './guide-fixture.mjs'
import { shotName } from './shot-name.mjs'

function populate(logs, game, count) {
  const past = new Date(Date.now() - 86400000)
  for (let i = 0; i < count; i++) {
    const folder = join(game, '2025-' + String(1 + i % 12).padStart(2, '0'))
    if (i < 12) mkdirSync(folder, { recursive: true })
    const file = join(folder, shotName('1, 2, 3_0, 0, 0, 1_' + i + '.png', past))
    writeFileSync(file, '')
    utimesSync(file, past, past)
  }
  for (let i = 0; i < 100; i++) {
    const folder = join(logs, 'log_' + String(i).padStart(3, '0'))
    mkdirSync(folder, { recursive: true })
    const stamp = localStamp(new Date(Date.now() - (100 - i) * 60000))
    writeFileSync(join(folder, 'client application_000.log'),
      stamp + '|application|Session mode: Pve\n' + stamp + '|application|Location: Sandbox\n')
    writeFileSync(join(folder, 'client push-notifications_000.log'), '')
  }
}

async function measure(history) {
  const root = mkdtempSync(join(tmpdir(), 'pve-sync-benchmark-'))
  const game = join(root, 'Shots')
  const logs = join(root, 'Logs')
  let app, driverProbe
  try {
    mkdirSync(game)
    populate(logs, game, history)
    const entryPoint = process.argv[2] ? resolve(process.argv[2]) : undefined
    app = await launchDesktopGuide({ logs, game, entryPoint })
    const { page, electronApp } = app
    await page.locator('#status').filter({ hasText: '日志已连接' }).waitFor({ timeout: 10000 })
    const threaded = await electronApp.evaluate(() => globalThis.__tarkovDesktopApp.scannerThreaded?.() ?? false)
    await page.evaluate(() => {
      window.arrivals = {}
      new MutationObserver(() => {
        const x = document.getElementById('xyz')?.textContent.match(/^X (\S+)/)?.[1]
        if (x) window.arrivals[x] ??= Date.now()
      }).observe(document.getElementById('mapTools'), { childList: true, subtree: true })
    })
    const samples = []
    const timeouts = []
    let driverLag = 0
    for (let i = -2; i < 30; i++) {
      if (i === 0) {
        // A second clock distinguishes driver stalls from Electron-only lag.
        let lastTick = performance.now()
        driverProbe = setInterval(() => {
          const now = performance.now()
          driverLag = Math.max(driverLag, now - lastTick - 5)
          lastTick = now
        }, 5)
        await electronApp.evaluate(() => {
          let last = performance.now()
          globalThis.maxDelay = 0
          globalThis.probe = setInterval(() => {
            const now = performance.now()
            globalThis.maxDelay = Math.max(globalThis.maxDelay, now - last - 5)
            last = now
          }, 5)
        })
      }
      const x = 12.25 + i
      const path = join(game, shotName(x + ', 3.2, -11.5_0, 0, 0, 1_1.png'))
      const start = Date.now()
      writeFileSync(path, '')
      try {
        const arrival = await page.waitForFunction((x) => window.arrivals[x], x, { timeout: 1700 })
        if (i >= 0) samples.push((await arrival.jsonValue()) - start)
      } catch (error) {
        if (error.name !== 'TimeoutError' || i < 0) throw error
        timeouts.push({ index: i, elapsedMs: Date.now() - start, x })
      }
      await delay(120)
    }
    const lag = await electronApp.evaluate(() => {
      clearInterval(globalThis.probe)
      return globalThis.maxDelay
    })
    const sorted = samples.toSorted((a, b) => a - b)
    const mid = sorted.length / 2
    const median = mid % 1 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
    console.log(JSON.stringify({ history, threaded, median, p95, max: sorted.at(-1), missed: timeouts.length,
      below200: samples.filter((n) => n < 200).length, maxMainTimerDelayMs: +lag.toFixed(1),
      maxDriverTimerDelayMs: +driverLag.toFixed(1), timeouts, samples }))
    if (timeouts.length || sorted.at(-1) >= 1500 || app.pageErrors.length) process.exitCode = 1
  } finally {
    clearInterval(driverProbe)
    await app?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  }
}

for (const history of [0, 10000]) await measure(history)
