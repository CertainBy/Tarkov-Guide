import { desktopDefaults, opacityPercent, preferenceToggles, shortcutKeys } from './desktop-defaults.js'
import { formatClock, formatDateTime } from './time.js'
import { priceUpdateLabel } from './market.js'

function dataDirSourceLabel(source) {
  if (source === 'portable') return '同级 data\\'
  if (source === 'appdata') return 'AppData 回退'
  return '自定义目录'
}
function eventToAccelerator(e) {
  const mods = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  const ignore = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
  ])
  if (ignore.has(e.code)) return null
  let keyToken = ''
  if (/^Key([A-Z])$/.test(e.code)) keyToken = e.code.slice(3)
  else if (/^Digit([0-9])$/.test(e.code)) keyToken = e.code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) keyToken = e.code
  else {
    const special = {
      Space: 'Space',
      Tab: 'Tab',
      Insert: 'Insert',
      Delete: 'Delete',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
    }
    keyToken = special[e.code] || ''
  }
  if (!keyToken) return null
  const isFn = /^F([1-9]|1[0-9]|2[0-4])$/.test(keyToken)
  if (!mods.length && !isFn) return null
  return [...mods, keyToken].join('+')
}
const HOTKEY_SLOTS = {
  main: {
    prefKey: shortcutKeys.main,
    enabledKey: shortcutKeys.main + 'Enabled',
    defaultKey: desktopDefaults.hotkey,
    hintId: 'hotkeyHint',
    action: 'hotkey-record',
    label: '主窗口显隐',
  },
  overlay: {
    prefKey: shortcutKeys.overlay,
    enabledKey: shortcutKeys.overlay + 'Enabled',
    defaultKey: desktopDefaults.overlayHotkey,
    hintId: 'overlayHotkeyHint',
    action: 'hotkey-record:overlay',
    label: '悬浮小窗显隐',
  },
  overlayLock: {
    prefKey: shortcutKeys.overlayLock,
    enabledKey: shortcutKeys.overlayLock + 'Enabled',
    defaultKey: desktopDefaults.overlayLockHotkey,
    hintId: 'overlayLockHotkeyHint',
    action: 'hotkey-record:overlayLock',
    label: '悬浮小窗穿透切换',
  },
}

export function cleanupOption(btn, icon, enabled) {
  return btn(
    'pref:autoDeleteScreenshots',
    '<div><strong>战局结束后自动删除定位截图</strong>' +
      '<small>默认关闭。开启后，离局时只将本局新增的定位截图移入回收站。旧截图和普通图片会保留。</small></div>' +
      icon(enabled ? 'square-check' : 'square', 19),
    'row locate-opt ' + (enabled ? 'on' : ''), '', ' aria-pressed="' + Boolean(enabled) + '"',
  )
}

export function createSettingsView({
  ui: { $, btn, icon, esc, modal, dlg }, desktopMeta, readError, bridge, logFoldersUi,
  taskProgress, taskCatalogSummaryText, getModel, applyPrefs, toast,
}) {
  let updateState = { busy: false, result: null }
  let recordingHotkey = ''
  let hotkeyCaptureHandler = null

  function stopHotkeyCapture() {
    recordingHotkey = ''
    if (hotkeyCaptureHandler) {
      window.removeEventListener('keydown', hotkeyCaptureHandler, true)
      hotkeyCaptureHandler = null
    }
  }

  function hotkeySlotStatus(slot) {
    const cfg = HOTKEY_SLOTS[slot]
    const { hotkeyStatus, desktopPrefs } = getModel()
    const entry = hotkeyStatus?.[slot] || (slot === 'main' ? hotkeyStatus : null)
    const enabled = Boolean(desktopPrefs[cfg.enabledKey])
    const accel = desktopPrefs[cfg.prefKey] || cfg.defaultKey
    if (!enabled) return { cls: 'muted', text: cfg.label + '快捷键已关闭。' }
    if (entry?.registered) return { cls: 'green', text: '已生效：按 ' + accel + ' 可随时切换' + cfg.label + '。' }
    return {
      cls: 'red',
      text: entry?.error || '快捷键 ' + accel + ' 注册失败，请更换组合键。',
    }
  }
  function startHotkeyCapture(slot = 'main') {
    const cfg = HOTKEY_SLOTS[slot] || HOTKEY_SLOTS.main
    stopHotkeyCapture()
    recordingHotkey = slot
    const statusEl = $(cfg.hintId)
    const recBtn = document.querySelector('[data-act="' + cfg.action + '"]')
    if (recBtn) {
      recBtn.classList.add('hotkey-recording')
      recBtn.textContent = '请按下新快捷键（Esc 取消）'
    }
    if (statusEl) {
      statusEl.className = 'muted'
      statusEl.textContent = '请按下组合键（如 ' + cfg.defaultKey + '、Ctrl+Shift+M）或 F1-F12 功能键…'
    }
    hotkeyCaptureHandler = async (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        stopHotkeyCapture()
        settings()
        return
      }
      const accel = eventToAccelerator(e)
      if (!accel) return
      stopHotkeyCapture()
      const res = await bridge.updatePrefs({ [cfg.prefKey]: accel, [cfg.enabledKey]: true })
      applyPrefs(res)
      refresh()
      if (res && !res.ok && $(cfg.hintId)) {
        $(cfg.hintId).className = 'red'
        $(cfg.hintId).textContent = res.error || '快捷键设置失败。'
      }
    }
    window.addEventListener('keydown', hotkeyCaptureHandler, true)
  }
  function toggleCapture(id) {
    const slot = Object.hasOwn(HOTKEY_SLOTS, id) ? id : 'main'
    if (recordingHotkey !== slot) return startHotkeyCapture(slot)
    stopHotkeyCapture()
    refresh()
  }

  async function resetHotkey(id) {
    const cfg = Object.hasOwn(HOTKEY_SLOTS, id) ? HOTKEY_SLOTS[id] : HOTKEY_SLOTS.main
    applyPrefs(await bridge.updatePrefs({ [cfg.prefKey]: cfg.defaultKey, [cfg.enabledKey]: true }))
    refresh()
  }

  function updateSettingsSyncSection() {
    if (!dlg.open || !$('desktopPrefsBox')) return
    const { result, taskLogBusy, taskLogNotice, taskCatalogMeta, taskCatalogBusy, taskCatalogNotice,
      taskCatalogResetting, desktopPrefs } = getModel()
    logFoldersUi.update(result)
    const logStatusEl = $('settingsTaskLogStatus')
    if (logStatusEl) {
      const info = taskLogBusy
        ? { cls: 'muted', text: '正在读取本机游戏日志…' }
        : taskLogNotice.text
          ? taskLogNotice
          : {
              cls: taskProgress.pending > 0 ? 'gold' : 'muted',
              text:
                taskProgress.pending > 0
                  ? '检测到 ' + taskProgress.pending + ' 项任务进度待同步，可点击按钮立即刷新。'
                  : taskProgress.lastSyncAt
                    ? '最近同步 · ' + formatClock(taskProgress.lastSyncAt)
                    : '等待读取本机 PvE 任务日志。',
            }
      logStatusEl.className = 'sync-inline-status ' + info.cls
      logStatusEl.textContent = info.text
    }
    const logBtn = $('settingsTaskLogBtn')
    if (logBtn) {
      logBtn.disabled = taskLogBusy
      const lbl = logBtn.querySelector('.btn-label')
      if (lbl) lbl.textContent = taskLogBusy ? '同步中…' : '刷新任务进度'
      const dot = logBtn.querySelector('.pending-dot')
      if (dot) dot.hidden = taskProgress.pending <= 0
    }
    const catalogMetaEl = $('taskCatalogSummary')
    if (catalogMetaEl) catalogMetaEl.textContent = taskCatalogSummaryText()
    const catalogStatusEl = $('settingsTaskCatalogStatus')
    if (catalogStatusEl) {
      const info = taskCatalogBusy
        ? { cls: 'muted', text: '正在从 Tarkov.dev 获取最新 PvE 任务资料…' }
        : taskCatalogNotice.text
          ? taskCatalogNotice
          : {
              cls: 'muted',
              text: desktopPrefs.taskCatalogAutoUpdate
                ? '已开启启动自动检查（每 24 小时最多联网一次），也可随时手动更新。'
                : '点「更新资料」可先查看任务变化，再决定是否更新。',
            }
      catalogStatusEl.className = 'sync-inline-status ' + info.cls
      catalogStatusEl.textContent = info.text
    }
    const updateBtn = $('settingsTaskCatalogUpdate')
    if (updateBtn) {
      updateBtn.disabled = taskCatalogBusy
      const lbl = updateBtn.querySelector('.btn-label')
      if (lbl) lbl.textContent = taskCatalogBusy ? '更新中…' : '更新资料'
    }
    const resetBtn = $('settingsTaskCatalogReset')
    if (resetBtn) {
      resetBtn.hidden = taskCatalogMeta.source !== 'cache'
      resetBtn.disabled = taskCatalogResetting
    }
    updateSettingsPriceSection()
  }
  function priceSummaryText(priceStatus) {
    if (Number.isFinite(priceStatus?.asOf)) {
      return '本地报价 · 最新扫描 ' + formatDateTime(priceStatus.asOf)
    }
    return '本地 PvE 报价缓存'
  }
  function updateSettingsPriceSection() {
    const { desktopPrefs, priceStatus } = getModel()
    const summaryEl = $('priceCatalogSummary')
    if (summaryEl) summaryEl.textContent = priceSummaryText(priceStatus)
    const btnEl = $('settingsPriceUpdate')
    if (btnEl) {
      btnEl.disabled = Boolean(priceStatus?.updating)
      const lbl = btnEl.querySelector('.btn-label')
      if (lbl) lbl.textContent = priceStatus?.updating ? '更新中…' : priceStatus?.lastError ? '重试更新' : '立即更新报价'
    }
    const statusEl = $('settingsPriceStatus')
    if (!statusEl) return
    let info
    if (priceStatus?.updating) {
      info = { cls: 'muted', text: '正在从 Tarkov.dev 获取最新 PvE 报价…' }
    } else if (priceStatus?.lastError) {
      const cachedText = Number.isFinite(priceStatus?.asOf)
        ? ' · 已保留本地缓存（' + formatDateTime(priceStatus.asOf) + '）'
        : ' · 已保留本地缓存'
      const attemptText = Number.isFinite(priceStatus?.lastAttemptAt)
        ? ' · 尝试于 ' + formatClock(priceStatus.lastAttemptAt)
        : ''
      info = {
        cls: 'red',
        text: '更新失败，' + priceStatus.lastError + cachedText + attemptText,
      }
    } else if (Number.isFinite(priceStatus?.lastSuccessAt)) {
      const nextText =
        desktopPrefs.priceAutoRefresh !== false && Number.isFinite(priceStatus?.nextRefreshAt)
          ? ' · 下次自动刷新 ' + formatClock(priceStatus.nextRefreshAt)
          : ''
      const result = priceUpdateLabel(priceStatus.lastResult)
      info = { cls: 'green', text: result + '（' + formatClock(priceStatus.lastSuccessAt) + '）' + nextText }
    } else if (desktopPrefs.priceAutoRefresh !== false) {
      const nextText = Number.isFinite(priceStatus?.nextRefreshAt)
        ? '，下次自动刷新 ' + formatClock(priceStatus.nextRefreshAt)
        : ''
      info = {
        cls: 'muted',
        text: '已开启自动更新' + nextText + '。',
      }
    } else {
      info = {
        cls: 'muted',
        text: '自动更新已关闭，仅在手动点击「更新报价」时联网。',
      }
    }
    statusEl.className = 'sync-inline-status ' + info.cls
    statusEl.textContent = info.text
  }

  function renderUpdateStatus() {
    if (updateState.busy) return '<span class="muted">正在查询 GitHub Releases…</span>'
    const r = updateState.result
    if (!r) return '<span class="muted">不会后台检查更新，点上方按钮才会查询新版本。</span>'
    if (r.status === 'update-available') {
      return (
        '<span class="green">发现新版本 v' +
        esc(r.version) +
        '</span> ' +
        '<button class="textlink" data-act="ext" data-url="' +
        esc(r.url) +
        '">前往下载 ' +
        icon('external-link', 14) +
        '</button>'
      )
    }
    if (r.status === 'up-to-date') {
      return '<span class="green">当前已是最新版本（v' + esc(desktopMeta.version) + '）。</span>'
    }
    if (r.status === 'no-release') {
      return '<span class="muted">仓库暂未发布正式版本，当前版本为 v' + esc(desktopMeta.version) + '。</span>'
    }
    return '<span class="red">' + esc(r.error || '检查更新失败，请稍后重试。') + '</span>'
  }
  async function checkUpdate() {
    if (updateState.busy) return
    updateState = { busy: true, result: null }
    if ($('updateStatus')) $('updateStatus').innerHTML = renderUpdateStatus()
    try {
      const res = await bridge.checkUpdate()
      updateState = { busy: false, result: res }
    } catch {
      updateState = {
        busy: false,
        result: { status: 'error', version: '', url: '', error: '检查更新失败，请检查网络连接。' },
      }
    }
    if ($('updateStatus')) $('updateStatus').innerHTML = renderUpdateStatus()
  }

  function refresh() {
    if (dlg.open && $('desktopPrefsBox') && !recordingHotkey && document.activeElement?.id !== 'settingsOverlayOpacity') {
      settings()
    }
  }

  function settings() {
    const { state, desktopPrefs, overlayVisible, saveError, taskCatalogMeta, priceStatus, hotkeyStatus } = getModel()
    const alreadyOpen = dlg.open && Boolean($('desktopPrefsBox'))
    const prevScrollTop = alreadyOpen ? $('inside')?.scrollTop || 0 : 0
    const activeEl = alreadyOpen && dlg.contains(document.activeElement) ? document.activeElement : null
    const activeAct = activeEl?.dataset?.act || ''
    const activeId = activeEl?.id || ''
    const logDraft = alreadyOpen && logFoldersUi.captureDraft()
    const hkHint = hotkeySlotStatus('main')
    const ovHkHint = hotkeySlotStatus('overlay')
    const lockHkHint = hotkeySlotStatus('overlayLock')
    const ovOpacityPct = opacityPercent(desktopPrefs.overlayOpacity)
    modal(
      '同步与设置',
      '<h3>本机 PvE 日志</h3>' +
        logFoldersUi.html +
        '<p class="muted">可直接选游戏安装目录，程序会自动识别其中的 Logs 或 build\\Logs。' +
        btn('position', '截图文件夹与定位设置 ' + icon('arrow-right', 14), 'textlink') +
        '</p>' +
        cleanupOption(btn, icon, desktopPrefs.autoDeleteScreenshots) +
        '<p>监听本机游戏日志和截图目录（每 5 秒检查一次），按 PvE 模式和时间同步任务状态，不会覆盖手动标记、目标勾选、固定和笔记。想让某条任务重新跟随日志，在任务详情里点「恢复日志同步」。</p>' +
        btn(
          'follow',
          '<span>新战局开始时自动切换 PvE 地图</span>' + icon(state.follow ? 'square-check' : 'square', 19),
          'row locate-opt ' + (state.follow ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(state.follow) + '"',
        ) +
        btn(
          'pref:taskLogAutoRefresh',
          '<div><strong>自动同步本机任务进度</strong><small>关闭后只在启动时同步一次，中途点「刷新进度」手动同步；战局切图和截图定位不受影响</small></div>' +
            icon(desktopPrefs.taskLogAutoRefresh !== false ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.taskLogAutoRefresh !== false ? 'on' : ''),
          '',
          ' aria-pressed="' + (desktopPrefs.taskLogAutoRefresh !== false) + '"',
        ) +
        '<div class="update-row"><div><strong>本机任务进度</strong><small id="settingsTaskLogStatus" class="sync-inline-status muted" role="status"></small></div>' +
        btn(
          'refresh-task-logs:settings',
          icon('refresh-cw', 15) + '<span class="btn-label">刷新任务进度</span><i class="pending-dot" aria-hidden="true" hidden></i>',
          'secondary',
          '',
          ' id="settingsTaskLogBtn"',
        ) +
        '</div>' +
        '<h3>任务资料库（Tarkov.dev）</h3>' +
        '<div class="update-row"><div><strong>PvE 任务与任务物品</strong><small id="taskCatalogSummary">' +
        esc(taskCatalogSummaryText()) +
        '</small></div><div class="update-actions">' +
        btn(
          'update-task-catalog',
          icon('download', 15) + '<span class="btn-label">更新资料</span>',
          'secondary',
          '',
          ' id="settingsTaskCatalogUpdate"',
        ) +
        btn(
          'reset-task-catalog',
          '恢复内置',
          'textlink',
          '恢复应用内置的任务资料',
          ' id="settingsTaskCatalogReset"' + (taskCatalogMeta.source !== 'cache' ? ' hidden' : ''),
        ) +
        '</div></div>' +
        btn(
          'pref:taskCatalogAutoUpdate',
          '<div><strong>启动时检查任务资料</strong><small>默认关闭。开启后，如果距上次更新已满 24 小时，启动时会自动更新。</small></div>' +
            icon(desktopPrefs.taskCatalogAutoUpdate ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.taskCatalogAutoUpdate ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(desktopPrefs.taskCatalogAutoUpdate) + '"',
        ) +
        '<p id="settingsTaskCatalogStatus" class="sync-inline-status muted" role="status"></p>' +
        '<h3>物品报价（Tarkov.dev）</h3>' +
        '<div class="update-row"><div><strong>PvE 物品报价</strong><small id="priceCatalogSummary">' +
        esc(priceSummaryText(priceStatus)) +
        '</small></div>' +
        btn(
          'update-prices-settings',
          icon('refresh-cw', 15) + '<span class="btn-label">立即更新报价</span>',
          'secondary',
          '',
          ' id="settingsPriceUpdate"',
        ) +
        '</div>' +
        btn(
          'pref:priceAutoRefresh',
          '<div><strong>自动更新 PvE 物品报价</strong><small>启动时更新，之后每 2 小时更新一次。休眠期间错过的更新会在唤醒后补上。更新失败时保留上次报价。</small></div>' +
            icon(desktopPrefs.priceAutoRefresh !== false ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.priceAutoRefresh !== false ? 'on' : ''),
          '',
          ' aria-pressed="' + (desktopPrefs.priceAutoRefresh !== false) + '"',
        ) +
        '<p id="settingsPriceStatus" class="sync-inline-status muted" role="status"></p>' +
        '<h3>桌面窗口与快捷键</h3><div id="desktopPrefsBox">' +
        btn(
          'pref:alwaysOnTop',
          '<span>窗口置顶（始终保持在最前）</span>' +
            icon(desktopPrefs.alwaysOnTop ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.alwaysOnTop ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(desktopPrefs.alwaysOnTop) + '"',
        ) +
        btn(
          'pref:closeToTray',
          '<span>关闭窗口时最小化到系统托盘</span>' +
            icon(desktopPrefs.closeToTray ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.closeToTray ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(desktopPrefs.closeToTray) + '"',
        ) +
        btn(
          'pref:hotkeyEnabled',
          '<span>启用全局显隐快捷键</span>' +
            icon(desktopPrefs.hotkeyEnabled ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.hotkeyEnabled ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(desktopPrefs.hotkeyEnabled) + '"',
        ) +
        '<div class="hotkey-row">' +
        '<span class="hotkey-key" id="hotkeyValue">' +
        esc(desktopPrefs.hotkey) +
        '</span>' +
        btn('hotkey-record', icon('keyboard', 16) + '修改快捷键', 'secondary') +
        (desktopPrefs.hotkey !== desktopDefaults.hotkey ? btn('hotkey-reset', '恢复 ' + desktopDefaults.hotkey, 'textlink') : '') +
        '</div><p id="hotkeyHint" class="' +
        hkHint.cls +
        '" role="status">' +
        esc(hkHint.text) +
        '</p>' +
        '<h3>独立悬浮地图小窗</h3>' +
        '<div class="update-row"><div><strong>置顶悬浮地图</strong><small>' +
        (overlayVisible ? '拖动边角调整大小，点击任务旗或撤离点查看详情。' :
          '已隐藏，' + (hotkeyStatus.overlay?.registered ? '按 ' + esc(hotkeyStatus.overlay.hotkey) + ' 或' : '') + '点按钮打开') +
        '</small></div><div class="update-actions">' +
        btn(
          'toggle-overlay',
          icon('picture-in-picture-2', 15) + (overlayVisible ? '隐藏小窗' : '打开小窗'),
          'secondary',
        ) +
        btn('reset-overlay-bounds', '重置位置', 'textlink', '将悬浮小窗放回主屏默认位置并解锁穿透') +
        '</div></div>' +
        '<div class="opacity-row"><label for="settingsOverlayOpacity"><strong>悬浮窗透明度</strong><small>50%–100%，默认 90%</small></label>' +
        '<div class="opacity-control"><input id="settingsOverlayOpacity" type="range" min="50" max="100" step="5" value="' +
        ovOpacityPct +
        '" aria-label="悬浮窗透明度"><output id="settingsOverlayOpacityVal">' +
        ovOpacityPct +
        '%</output></div></div>' +
        btn(
          'pref:overlayFollowRaid',
          '<div><strong>悬浮窗跟随 PvE 战局与截图</strong><small>新战局自动切图并同步截图定位；也可在主窗点「发到小窗」手动推送</small></div>' +
            icon(desktopPrefs.overlayFollowRaid !== false ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.overlayFollowRaid !== false ? 'on' : ''),
          '',
          ' aria-pressed="' + (desktopPrefs.overlayFollowRaid !== false) + '"',
        ) +
        btn(
          'pref:overlayClickThrough',
          '<div><strong>鼠标穿透</strong><small>开启后鼠标点击直接落回游戏。' +
            (hotkeyStatus.overlayLock?.registered ? '按 ' + esc(hotkeyStatus.overlayLock.hotkey) + ' 或' : '') +
            '右键托盘图标解锁</small></div>' +
            icon(desktopPrefs.overlayClickThrough ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.overlayClickThrough ? 'on' : ''),
          '',
          ' aria-pressed="' + Boolean(desktopPrefs.overlayClickThrough) + '"',
        ) +
        btn(
          'pref:overlayHotkeyEnabled',
          '<span>启用悬浮窗显隐快捷键</span>' +
            icon(desktopPrefs.overlayHotkeyEnabled !== false ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.overlayHotkeyEnabled !== false ? 'on' : ''),
          '',
          ' aria-pressed="' + (desktopPrefs.overlayHotkeyEnabled !== false) + '"',
        ) +
        '<div class="hotkey-row">' +
        '<span class="hotkey-key" id="overlayHotkeyValue">' +
        esc(desktopPrefs.overlayHotkey) +
        '</span>' +
        btn('hotkey-record:overlay', icon('keyboard', 16) + '修改快捷键', 'secondary') +
        (desktopPrefs.overlayHotkey !== desktopDefaults.overlayHotkey ? btn('hotkey-reset:overlay', '恢复 ' + desktopDefaults.overlayHotkey, 'textlink') : '') +
        '</div><p id="overlayHotkeyHint" class="' +
        ovHkHint.cls +
        '" role="status">' +
        esc(ovHkHint.text) +
        '</p>' +
        btn(
          'pref:overlayLockHotkeyEnabled',
          '<span>启用鼠标穿透切换快捷键</span>' +
            icon(desktopPrefs.overlayLockHotkeyEnabled !== false ? 'square-check' : 'square', 19),
          'row locate-opt ' + (desktopPrefs.overlayLockHotkeyEnabled !== false ? 'on' : ''),
          '',
          ' aria-pressed="' + (desktopPrefs.overlayLockHotkeyEnabled !== false) + '"',
        ) +
        '<div class="hotkey-row">' +
        '<span class="hotkey-key" id="overlayLockHotkeyValue">' +
        esc(desktopPrefs.overlayLockHotkey) +
        '</span>' +
        btn('hotkey-record:overlayLock', icon('keyboard', 16) + '修改快捷键', 'secondary') +
        (desktopPrefs.overlayLockHotkey !== desktopDefaults.overlayLockHotkey ? btn('hotkey-reset:overlayLock', '恢复 ' + desktopDefaults.overlayLockHotkey, 'textlink') : '') +
        '</div><p id="overlayLockHotkeyHint" class="' +
        lockHkHint.cls +
        '" role="status">' +
        esc(lockHkHint.text) +
        '</p></div>' +
        '<h3>本地存档与数据目录</h3>' +
        (readError
          ? '<div class="warn-banner" role="alert">读取 state.json 失败（' +
            esc(readError) +
            '），已暂停自动保存以免覆盖原档。解除文件占用或权限问题后可重新读取，或导入备份覆盖。<div class="warn-actions">' +
            btn('reload-state', '重新读取存档', 'textlink') +
            btn('open-data-dir', '打开数据文件夹', 'textlink') +
            '</div></div>'
          : '') +
        (!readError && saveError
          ? '<div class="warn-banner" id="saveErrorBanner" role="alert">本次修改尚未写入硬盘（' +
            esc(saveError) +
            '）。建议先导出一份备份，或检查目录权限后重试。<div class="warn-actions">' +
            btn('retry-save', '重试保存', 'textlink') +
            btn('export', '立即导出备份', 'textlink') +
            '</div></div>'
          : '') +
        '<div class="desktop-path"><div><span class="path-tag">' +
        esc(dataDirSourceLabel(desktopMeta.dataDirSource)) +
        '</span><code id="dataDirPath">' +
        esc(desktopMeta.dataDir) +
        '</code></div>' +
        btn('open-data-dir', icon('folder-open', 16) + '打开数据文件夹', 'secondary') +
        '</div>' +
        '<p>进度自动保存在本机 state.json，兼容旧网页版导出的第 1 版 JSON 备份。' +
        (typeof state.since === 'string' && state.since
          ? '只同步 ' + esc(state.since.slice(0, 16)) + ' 后的新记录。'
          : '默认读取所有可用 PvE 历史。') +
        '</p>' +
        '<div class="formactions">' +
        btn('export', icon('download') + '导出备份', 'secondary') +
        btn('import', icon('upload') + '导入备份', 'secondary') +
        '</div>' +
        btn('reset', '从新档开始记录', 'textlink') +
        '<h3>版本与更新</h3><div class="update-row"><div><strong>Tarkov-Guide</strong><small id="appVersion">' +
        (desktopMeta.version ? '当前版本 v' + esc(desktopMeta.version) : '版本未知') +
        '</small></div>' +
        btn('check-update', icon('refresh-cw', 16) + '检查更新', 'secondary') +
        '</div><p id="updateStatus" role="status">' +
        renderUpdateStatus() +
        '</p>' +
        btn('credits', '数据来源与许可说明', 'textlink') +
        '<div class="formactions">' +
        btn('intro:open', icon('circle-help', 18) + '重新打开新手教程', 'secondary') +
        '</div>',
    )
    updateSettingsSyncSection()
    if (logDraft) logFoldersUi.restoreDraft(logDraft)
    const opacitySlider = $('settingsOverlayOpacity')
    if (opacitySlider) {
      opacitySlider.oninput = (e) => {
        const pct = opacityPercent(e.target.valueAsNumber / 100)
        if ($('settingsOverlayOpacityVal')) $('settingsOverlayOpacityVal').textContent = pct + '%'
        void bridge.updatePrefs({ overlayOpacity: pct / 100 })
      }
    }
    if (alreadyOpen && $('inside')) {
      $('inside').scrollTop = prevScrollTop
      const nextFocus =
        (activeId && $(activeId)) ||
        (activeAct && dlg.querySelector('[data-act="' + CSS.escape(activeAct) + '"]')) ||
        null
      if (nextFocus && typeof nextFocus.focus === 'function') {
        nextFocus.focus({ preventScroll: true })
      }
      $('inside').scrollTop = prevScrollTop
    }
  }

  async function togglePreference(id) {
    if (!preferenceToggles.includes(id)) return
    const next = !getModel().desktopPrefs[id]
    const res = await bridge.updatePrefs({ [id]: next })
    applyPrefs(res)
    if (res?.ok === false && res.error) toast(res.error)
    refresh()
  }

  function credits() {
    const links = [
      ['Tarkov.dev · PvE 地图与撤离数据', 'https://json.tarkov.dev/pve/maps'],
      ['Tarkov.dev · PvE 商人任务', 'https://json.tarkov.dev/pve/tasks'],
      ['任务攻略与实景图 · Escape from Tarkov Wiki', 'https://escapefromtarkov.fandom.com/'],
      ['地图资料 · Tarkov.dev', 'https://tarkov.dev/maps'],
      ['交互地图 · Shebuka 与地图项目贡献者', 'https://github.com/the-hideout/tarkov-dev-svg-maps'],
      ['地图许可 CC BY-NC-SA 4.0', 'https://creativecommons.org/licenses/by-nc-sa/4.0/'],
      ['地图坐标与分层 · Tarkov.dev', 'https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json'],
      ['日志事件参考 · TarkovMonitor', 'https://github.com/the-hideout/TarkovMonitor'],
      ['Tarkov.dev · 物品名称与缩略图', 'https://tarkov.dev/items'],
      ['Tarkov.dev · PvE 报价、弹药与护甲', 'https://json.tarkov.dev/pve/items'],
      ['进度记录参考 · TarkovTracker', 'https://tarkovtracker.org/'],
      ['中文地图参考 · Tarkov Task Map', 'https://tarkovtaskmap.github.io/zh/'],
      [
        '中心区配图 · GGRecon / Battlestate Games',
        'https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/',
      ],
      ['撤离点参考 · Tarkov.help', 'https://tarkov.help/en/map/' + getModel().key],
      ['Lucide 图标许可', 'lucide.txt'],
      ['Tarkov.dev 代码许可', 'tarkov-dev.txt'],
    ]
    modal(
      '数据来源与说明',
      '<h3>免责声明</h3><p>Tarkov-Guide 是玩家制作的非官方工具，仅供个人非商业使用。部分任务攻略和实景图取自 Escape from Tarkov Wiki，部分地图资料取自 Tarkov.dev。原作权利归各自权利人所有。</p>' +
      '<p>SVG 地图经过中文标注、配色、转向和分层调整，沿用 CC BY-NC-SA 4.0。实验室和迷宫底图来自 Tarkov.dev，破冰船底图来自 TarkovBOT.eu。</p>' +
      '<p>任务资料未涵盖全部剧情分支和随机任务。物价、危险区和撤离条件可能变化，请以游戏内信息为准。</p>' +
        links
          .map(([name, url]) =>
            url.startsWith('https://')
              ? '<button class="row" data-act="ext" data-url="' +
                esc(url) +
                '">' +
                esc(name) +
                icon('external-link', 15) +
                '</button>'
              : btn('license:' + url, esc(name) + icon('file-text', 15), 'row'),
          )
          .join(''),
    )
  }

  const actions = {
    settings,
    credits,
    async license(id) {
      try {
        const res = await bridge.readLicense(id)
        modal(
          btn('credits', icon('arrow-left'), 'square', '返回说明') + esc(res.name),
          '<pre class="license-text">' + esc(res.text) + '</pre>',
          'wide',
        )
      } catch {
        toast('无法读取许可文件。')
      }
    },
    'update-prices-settings'() {
      void bridge.updatePrices().catch(() => {})
    },
    pref: togglePreference,
    'hotkey-record': toggleCapture,
    'hotkey-reset': resetHotkey,
    'check-update': checkUpdate,
    async 'open-data-dir'() {
      const res = await bridge.openDataDir()
      if (res && !res.ok) toast('无法打开数据文件夹：' + res.error)
    },
    async 'reset-overlay-bounds'() {
      const res = await bridge.resetOverlayBounds()
      applyPrefs(res)
      refresh()
      toast('悬浮小窗已回到默认位置并解锁穿透')
    },
    async 'toggle-pin'() {
      await togglePreference('alwaysOnTop')
      toast(getModel().desktopPrefs.alwaysOnTop ? '已开启窗口置顶' : '已取消窗口置顶')
    },
  }

  function action(cmd, id) {
    if (!Object.hasOwn(actions, cmd)) return false
    void actions[cmd](id)
    return true
  }

  return { settings, refresh, stopHotkeyCapture, action, updateSettingsSyncSection, updateSettingsPriceSection }
}
