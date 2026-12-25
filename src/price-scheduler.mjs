export const PRICE_REFRESH_INTERVAL_MS = 2 * 60 * 60 * 1000

export function formatPriceError(err) {
  const raw = typeof err === 'string' ? err : err?.message
  const msg = typeof raw === 'string' ? raw.trim().replace(/^Error:\s*/i, '') : ''
  if (/aborted|timeout|timed out|ETIMEDOUT/i.test(msg) || ['TimeoutError', 'AbortError'].includes(err?.name)) {
    return '请求超时'
  }
  if (!msg) return '网络连接失败'
  if (/PvE data unavailable/i.test(msg)) return 'PvE 报价服务暂不可用'
  if (/Stale or incomplete PvE prices/i.test(msg)) return '报价数据不完整或已过期'
  if (/offline|fetch failed|ECONN|ENOTFOUND|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/i.test(msg)) {
    return '网络连接失败'
  }
  return msg
}

export function createPriceScheduler({
  update,
  getAsOf = () => null,
  enabled = true,
  intervalMs = PRICE_REFRESH_INTERVAL_MS,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onUpdate = () => {},
}) {
  let isEnabled = Boolean(enabled)
  let started = false
  let stopped = false
  let timer = null
  let pending = null
  let updating = false
  let lastSuccessAt = null
  let lastAttemptAt = null
  let lastError = ''
  let lastTrigger = ''
  let nextRefreshAt = null
  let lastAsOf = null

  function readAsOf() {
    if (lastSuccessAt !== null) return lastAsOf
    try {
      const value = getAsOf()
      if (Number.isFinite(value) && value > 0) lastAsOf = value
    } catch {
      // Preserve last known timestamp if reading current snapshot fails.
    }
    return lastAsOf
  }

  function getStatus() {
    return {
      enabled: isEnabled,
      updating,
      asOf: readAsOf(),
      lastSuccessAt,
      lastAttemptAt,
      lastError,
      lastTrigger,
      nextRefreshAt,
    }
  }

  function clearScheduled() {
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
    nextRefreshAt = null
  }

  function scheduleIn(delayMs) {
    clearScheduled()
    if (!started || stopped || !isEnabled) return
    const wait = Math.max(1, Math.round(delayMs))
    nextRefreshAt = now() + wait
    timer = setTimer(() => {
      timer = null
      if (stopped || !isEnabled) return
      void refresh('timer').catch(() => {})
    }, wait)
  }

  function emit(prices = null) {
    if (stopped) return
    try {
      onUpdate({ prices, status: getStatus() })
    } catch {
      // Listener errors must never break scheduler state transitions.
    }
  }

  function refresh(reason = 'manual') {
    if (stopped) return Promise.reject(new Error('价格刷新调度器已停止'))
    if (pending) return pending

    updating = true
    lastTrigger = reason
    clearScheduled()
    const run = Promise.resolve()
      .then(() => update({ reason, force: reason === 'timer' || reason === 'resume' }))
      .then((next) => {
        if (!Number.isFinite(next?.asOf) || next.asOf <= 0 || !next.prices ||
            typeof next.prices !== 'object' || Array.isArray(next.prices)) {
          throw new Error('Stale or incomplete PvE prices')
        }
        const finishedAt = now()
        lastAsOf = next.asOf
        lastSuccessAt = finishedAt
        lastAttemptAt = finishedAt
        lastError = ''
        updating = false
        if (!stopped && isEnabled) scheduleIn(intervalMs)
        emit(next)
        return next
      })
      .catch((err) => {
        const finishedAt = now()
        lastAttemptAt = finishedAt
        lastError = formatPriceError(err)
        updating = false
        if (!stopped && isEnabled) scheduleIn(intervalMs)
        emit(null)
        throw err
      })
      .finally(() => {
        if (pending === run) pending = null
      })

    pending = run
    emit(null)
    return run
  }

  function start() {
    if (started || stopped) return
    started = true
    if (!isEnabled || pending) return
    if (lastAttemptAt !== null) {
      scheduleIn(intervalMs - (now() - lastAttemptAt))
      return
    }
    // Non-blocking startup refresh on next tick so app launch is never delayed.
    timer = setTimer(() => {
      timer = null
      if (stopped || !isEnabled) return
      void refresh('startup').catch(() => {})
    }, 0)
  }

  function setEnabled(nextEnabled) {
    const target = Boolean(nextEnabled)
    if (target === isEnabled) return getStatus()
    isEnabled = target
    if (!isEnabled) {
      clearScheduled()
      emit(null)
      return getStatus()
    }
    if (started && !stopped && !updating) {
      const elapsed = lastAttemptAt === null ? 0 : now() - lastAttemptAt
      scheduleIn(intervalMs - Math.max(0, elapsed))
    }
    emit(null)
    return getStatus()
  }

  function onResume() {
    if (!started || stopped || !isEnabled || updating) return false
    const currentNow = now()
    if (nextRefreshAt === null || currentNow >= nextRefreshAt) {
      void refresh('resume').catch(() => {})
      return true
    }
    // Re-arm timer against wall-clock drift after OS sleep.
    scheduleIn(nextRefreshAt - currentNow)
    emit(null)
    return false
  }

  function stop() {
    stopped = true
    clearScheduled()
  }

  return {
    start,
    stop,
    refresh,
    setEnabled,
    onResume,
    getStatus,
  }
}
