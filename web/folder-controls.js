const states = {
  missing: '尚未创建',
  unreadable: '无法读取',
  empty: '暂无图片',
  plain: '文件名无坐标',
  coordinates: '有坐标文件',
}

function folderEditor({ $, prefix, sync, change, env, pickHint, updating, cancelled, applied, onBusyChange }) {
  const field = (suffix) => $(prefix + suffix)
  const command = prefix.toLowerCase()
  let busy = false
  let config

  function controls() {
    const box = field('Controls')
    if (!box) return
    box.hidden = !config
    if (!config) return
    const button = (name) => box.querySelector('[data-act="' + command + ':' + name + '"]')
    button('pick').hidden = !config.canPick
    button('reset').hidden = !config.custom
    button('edit').textContent = field('Editor').hidden ? '输入路径' : '收起输入'
    for (const el of box.querySelectorAll('button,input')) el.disabled = busy
    field('Note').textContent = config.temporary ? '使用 ' + env + ' 启动，修改仅在本次运行生效。' : ''
    // A settings refresh may recreate an open editor. Wire the new input once.
    const input = field('Path')
    if (!input.onkeydown) {
      input.onkeydown = (event) => {
        if (event.key === 'Enter' && !event.isComposing) void action('save')
      }
      input.oninput = () => { field('Hint').textContent = '' }
    }
  }

  function update(next, offlineHint) {
    config = next
    const hint = field('Hint')
    if (!hint) return
    if (!config) {
      hint.textContent = offlineHint
      hint.dataset.offline = 'true'
    } else if (hint.dataset.offline) {
      delete hint.dataset.offline
      hint.textContent = ''
    }
    controls()
  }

  function edit(show) {
    const editor = field('Editor')
    if (!editor) return
    editor.hidden = !show
    controls()
    if (!show) return
    const input = field('Path')
    input.value = config?.custom || ''
    input.focus()
    input.select()
  }

  async function action(name) {
    if (!config || busy) return
    const hint = field('Hint')
    hint.className = 'muted'
    hint.textContent = ''
    if (name === 'edit') return edit(field('Editor').hidden)
    const payload = { action: name }
    if (name === 'save') payload.path = field('Path').value
    busy = true
    controls()
    onBusyChange?.()
    hint.textContent = name === 'pick' ? pickHint : updating
    try {
      const data = await change(payload)
      if (!data?.ok) throw new Error(data?.error || '目录更新失败。')
      if (!data.cancelled) await sync()
      if (hint !== field('Hint')) return
      if (data.cancelled) {
        hint.textContent = cancelled
      } else {
        edit(false)
        hint.className = 'green'
        hint.textContent = applied(name, data)
      }
    } catch (error) {
      if (hint !== field('Hint')) return
      hint.textContent = error?.message || '目录更新失败。'
      hint.className = 'red'
      if (name === 'pick') edit(true)
    } finally {
      busy = false
      controls()
      onBusyChange?.()
    }
  }

  function captureDraft() {
    const input = field('Path')
    if (!input || field('Editor').hidden) return null
    return { value: input.value, start: input.selectionStart, end: input.selectionEnd }
  }

  function restoreDraft(draft) {
    const input = field('Path')
    if (!draft || !input) return
    field('Editor').hidden = false
    input.value = draft.value
    input.setSelectionRange(draft.start, draft.end)
    controls()
  }

  return { action, update, captureDraft, restoreDraft, get busy() { return busy } }
}

export function folderControls({ $, btn, icon, esc, sync, bridge = window.tarkovGuide, onBusyChange }) {
  const editor = folderEditor({
    $, prefix: 'folder', sync, change: bridge.changeScreenshotFolder, env: 'EFT_SHOTS', onBusyChange,
    pickHint: '请在 Windows 窗口中选择截图文件夹。', updating: '正在更新目录…',
    cancelled: '已取消，原目录保持不变。',
    applied: (name) => name === 'reset' ? '已恢复默认目录。' : '已应用新目录。',
  })
  const html =
    '<div id="folderControls"><div class="folder-actions">' +
    btn('folder:pick', icon('folder-open', 17) + '选择文件夹', 'secondary') +
    btn('folder:edit', '输入路径', 'textlink') +
    btn('folder:reset', '恢复默认', 'textlink') +
    '</div><div id="folderEditor" hidden>' +
    '<input id="folderPath" spellcheck="false" placeholder="粘贴截图文件夹的完整路径" aria-label="截图文件夹路径">' +
    btn('folder:save', '保存', 'primary') +
    '</div><small id="folderNote"></small></div><p id="folderHint" role="status"></p>'

  function update(result) {
    const config = result?.shotConfig
    const rows = (result?.shotFolders || [])
      .map(({ path, state }) => {
        const selected = config?.custom === path
        const label = selected ? '已选' : config?.temporary ? '临时' : '默认'
        return (
          '<div><span>' +
          (config ? '<em>' + label + '</em>' : '') +
          esc(path) +
          '</span><b class="' +
          (state === 'coordinates' ? 'green' : 'muted') +
          '">' +
          esc(states[state] || '状态未知') +
          '</b></div>'
        )
      })
      .join('')
    const hint = result ? '暂时无法获取截图目录配置。' : '正在读取本机目录状态…'
    const status = $('shotFolders')
    const content = rows || hint
    if (status.innerHTML !== content) status.innerHTML = content
    if ($('folderControls')) editor.update(config, hint)
  }

  return {
    html, statusHtml: '<div id="shotFolders" role="status"></div>', update, action: editor.action,
    get busy() { return editor.busy },
  }
}

export function logFolderControls({ $, btn, icon, esc, sync, maps, mapKey, bridge = window.tarkovGuide }) {
  const editor = folderEditor({
    $, prefix: 'logFolder', sync, change: bridge.changeLogFolder, env: 'EFT_LOGS',
    pickHint: '请在 Windows 窗口中选择游戏安装目录或 Logs 文件夹。', updating: '正在更新日志目录…',
    cancelled: '已取消，原日志目录保持不变。',
    applied(name, data) {
      if (name === 'reset') return '已恢复自动检测日志目录。'
      if (data.pendingCreation) return '已识别游戏目录，将在启动游戏生成 Logs 后自动连接。'
      return data.autoResolved ? '已自动定位到 Logs 子目录并应用。' : '已应用新日志目录。'
    },
  })
  const html =
    '<div class="shot-info"><div class="shot-title">' +
    icon('database') +
    '<strong id="logStatus" role="status"></strong></div><div id="logFolderRow"></div></div>' +
    '<div id="logFolderControls"><div class="folder-actions">' +
    btn('logfolder:pick', icon('folder-open', 17) + '选择日志目录', 'secondary') +
    btn('logfolder:edit', '输入路径', 'textlink') +
    btn('logfolder:reset', '恢复自动检测', 'textlink') +
    '</div><div id="logFolderEditor" hidden>' +
    '<input id="logFolderPath" spellcheck="false" placeholder="粘贴游戏安装目录或 Logs 文件夹完整路径" aria-label="游戏日志文件夹路径">' +
    btn('logfolder:save', '保存', 'primary') +
    '</div><small id="logFolderNote"></small></div><p id="logFolderHint" role="status"></p>'

  function update(result) {
    const statusEl = $('logStatus')
    const rowEl = $('logFolderRow')
    if (!statusEl || !rowEl) return
    const config = result?.logConfig
    const last = result?.raid
    const summary = result
      ? (result.logsFound
          ? '已找到日志目录，含 ' + result.count + ' 组 PvE 记录。'
          : '没有找到游戏日志目录。') +
        (result.unreadable ? ' 有 ' + result.unreadable + ' 组无法读取。' : '') +
        (last
          ? ' 最近战局：' + (maps[mapKey(last.key)]?.name || last.key) + ' · ' + last.stamp.slice(0, 16)
          : '')
      : '正在读取本机日志状态…'
    if (statusEl.textContent !== summary) statusEl.textContent = summary
    if (result?.logPath) {
      const label = config?.custom ? '已选' : config?.temporary ? '临时' : '自动检测'
      const stateText = result.logsFound ? (result.count ? '已连接' : '已找到目录') : '未找到'
      const stateCls = result.logsFound && result.count ? 'green' : result.logsFound ? 'gold' : 'red'
      rowEl.innerHTML =
        '<div><span><em>' +
        esc(label) +
        '</em>' +
        esc(result.logPath) +
        '</span><b class="' +
        stateCls +
        '">' +
        esc(stateText) +
        '</b></div>'
    } else {
      rowEl.innerHTML = ''
    }
    editor.update(config, result ? '' : '正在读取本机日志配置…')
  }

  return { html, update, action: editor.action, captureDraft: editor.captureDraft, restoreDraft: editor.restoreDraft }
}
