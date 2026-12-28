import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createPriceScheduler, formatPriceError, PRICE_REFRESH_INTERVAL_MS } from '../src/price-scheduler.mjs'

const interval = 2 * 60 * 60 * 1000
const snapshot = { asOf: 123, prices: { gpu: { low: 500000 } } }

function fixture(options = {}) {
  const timers = new Map()
  const calls = []
  const events = []
  let time = 1000
  let seq = 0
  const scheduler = createPriceScheduler({
    now: () => time,
    setTimer(fn, delay) {
      timers.set(++seq, { fn, at: time + delay })
      return seq
    },
    clearTimer: (id) => timers.delete(id),
    getAsOf: () => 99,
    onUpdate: (event) => events.push(event),
    update: (args) => {
      calls.push(args)
      return snapshot
    },
    ...options,
  })
  return {
    ...scheduler, timers, calls, events,
    advance(ms) { time += ms },
    async fire() {
      assert.equal(timers.size, 1)
      const [id, timer] = timers.entries().next().value
      assert.equal(timer.at, time)
      timers.delete(id)
      timer.fn()
      await setImmediate()
    },
  }
}

test('异步启动仅更新一次，之后每两小时强制更新，停止后清理定时器', async () => {
  assert.equal(PRICE_REFRESH_INTERVAL_MS, interval)
  const s = fixture()
  s.start()
  s.start()
  assert.equal(s.calls.length, 0)
  assert.equal(s.getStatus().asOf, 99)
  await s.fire()
  assert.deepEqual(s.calls, [{ reason: 'startup', force: false }])
  assert.equal(s.events[0].status.updating, true)
  assert.equal(s.events[1].prices, snapshot)
  assert.equal(s.getStatus().asOf, snapshot.asOf)
  for (let i = 1; i <= 2; i++) {
    assert.equal(s.getStatus().nextRefreshAt, 1000 + i * interval)
    s.advance(interval)
    await s.fire()
    assert.deepEqual(s.calls[i], { reason: 'timer', force: true })
  }
  s.stop()
  s.start()
  assert.equal(s.timers.size, 0)
  assert.equal(s.getStatus().nextRefreshAt, null)
  assert.equal(s.onResume(), false)
  await assert.rejects(s.refresh(), /已停止/)
})

test('唤醒时按剩余毫秒重新设定定时器，到期只补刷一次并从完成时间重新计时', async () => {
  const s = fixture()
  s.start()
  await s.fire()
  const previous = [...s.timers.keys()][0]
  s.advance(interval - 10)
  assert.equal(s.onResume(), false)
  assert.equal(s.timers.has(previous), false)
  assert.equal(s.getStatus().nextRefreshAt, 1000 + interval)
  assert.equal(s.calls.length, 1)
  s.advance(10)
  assert.equal(s.onResume(), true)
  assert.equal(s.onResume(), false)
  await s.refresh()
  assert.deepEqual(s.calls[1], { reason: 'resume', force: true })
  s.advance(interval)
  await s.fire()
  assert.equal(s.calls.length, 3)
})

test('停用时可手动更新，重新启用按原到期时间刷新，未启动时不创建定时器', async () => {
  const s = fixture({ enabled: false })
  s.setEnabled(true)
  assert.equal(s.onResume(), false)
  await s.refresh()
  assert.equal(s.timers.size, 0)
  s.setEnabled(false)
  s.start()
  assert.equal(s.timers.size, 0)
  await s.refresh()
  assert.equal(s.getStatus().enabled, false)
  assert.equal(s.timers.size, 0)
  s.advance(3000)
  s.setEnabled(true)
  assert.equal(s.getStatus().nextRefreshAt, 1000 + interval)
  s.setEnabled(false)
  assert.equal(s.timers.size, 0)
  s.advance(interval)
  assert.equal(s.onResume(), false)
  s.setEnabled(true)
  s.advance(1)
  await s.fire()
  assert.equal(s.calls.at(-1).reason, 'timer')
})

test('启动、手动与唤醒共用进行中的请求，中途停用或停止不会重排或发出停止后的通知', async () => {
  for (const stop of [false, true]) {
    const gate = Promise.withResolvers()
    let count = 0
    const s = fixture({ update: () => { count++; return gate.promise } })
    s.start()
    await s.fire()
    const manual = s.refresh()
    assert.equal(s.refresh('timer'), manual)
    assert.equal(s.onResume(), false)
    if (stop) s.stop()
    else s.setEnabled(false)
    gate.resolve(snapshot)
    assert.equal(await manual, snapshot)
    assert.equal(count, 1)
    assert.equal(s.timers.size, 0)
    assert.equal(s.getStatus().updating, false)
    if (stop) assert.equal(s.events.length, 1)
    else assert.equal(s.events.at(-1).status.enabled, false)
  }
})

test('首次与后续失败保留扫描时间和上次成功记录，错误不会取消两小时后的重试', async () => {
  const outcomes = [Error('offline'), snapshot, { asOf: 0, prices: {} }, snapshot]
  const s = fixture({ update: () => {
    const value = outcomes.shift()
    if (value instanceof Error) throw value
    return value
  } })
  s.start()
  await s.fire()
  assert.deepEqual(s.getStatus(), {
    enabled: true, updating: false, lastTrigger: 'startup', lastResult: '', lastError: '网络连接失败，请检查网络或代理后重试',
    asOf: 99, lastSuccessAt: null, lastAttemptAt: 1000, nextRefreshAt: 1000 + interval,
  })
  s.advance(interval)
  await s.fire()
  assert.equal(s.getStatus().lastError, '')
  s.advance(interval)
  await s.fire()
  assert.equal(s.events.at(-1).prices, null)
  assert.deepEqual(s.getStatus(), {
    enabled: true, updating: false, lastTrigger: 'timer', lastResult: '', lastError: '报价数据不完整或已过期，请稍后重试',
    asOf: 123, lastSuccessAt: 1000 + interval, lastAttemptAt: 1000 + 2 * interval,
    nextRefreshAt: 1000 + 3 * interval,
  })
  s.advance(interval)
  await s.fire()
  assert.equal(s.events.at(-1).prices, snapshot)
})

test('报价错误区分网络、超时、服务与数据异常，其他错误保留原因', () => {
  for (const [err, expected] of [
    ['Error: PvE data unavailable', 'PvE 报价服务暂不可用，请稍后重试'],
    [Error('Stale or incomplete PvE prices'), '报价数据不完整或已过期，请稍后重试'],
    [Error('net::ERR_INTERNET_DISCONNECTED'), '网络连接失败，请检查网络或代理后重试'],
    [Error('net::ERR_NAME_NOT_RESOLVED'), '无法解析 json.tarkov.dev，请检查 DNS 后重试'],
    [Error('PvE data unavailable (HTTP 429)'), '请求过于频繁（HTTP 429），请稍后重试'],
    [Error('PvE data unavailable (HTTP 503)'), 'PvE 报价服务暂不可用（HTTP 503），请稍后重试'],
    [Error('Expired PvE scan'), '上游报价已超过 24 小时，请稍后重试'],
    [Error('incomplete PvE prices'), '返回的报价不完整，请稍后重试'],
    [Error('Cannot save PvE prices', { cause: { code: 'ENOSPC' } }), '磁盘空间不足，请清理后重试'],
    [{ name: 'TimeoutError' }, '请求超时，请检查网络后重试'], [Error('ETIMEDOUT'), '请求超时，请检查网络后重试'],
    [new DOMException('cancelled', 'AbortError'), '请求超时，请检查网络后重试'],
    [null, '网络连接失败，请检查网络或代理后重试'], [{ message: 123 }, '网络连接失败，请检查网络或代理后重试'], [' Error: disk full ', 'disk full'],
  ]) assert.equal(formatPriceError(err), expected)
})

test('自动刷新后手动查询仍联网，复用结果时不改成功时间或顺延自动刷新', async () => {
  const s = fixture()
  s.start()
  await s.fire()
  assert.equal(s.getStatus().lastResult, 'updated')
  s.advance(2000)
  await s.refresh()
  assert.deepEqual(s.calls.at(-1), { reason: 'manual', force: true })
  const checked = s.getStatus()
  assert.equal(checked.lastResult, 'sameScan')
  s.advance(3000)
  await s.refresh()
  assert.deepEqual(s.calls.at(-1), { reason: 'manual', force: false })
  assert.equal(s.getStatus().lastResult, 'reused')
  assert.equal(s.getStatus().lastSuccessAt, checked.lastSuccessAt)
  assert.equal(s.getStatus().nextRefreshAt, checked.nextRefreshAt)
})
