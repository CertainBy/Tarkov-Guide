const states = {
  missing: '尚未创建',
  unreadable: '无法读取',
  empty: '暂无图片',
  plain: '文件名无坐标',
  coordinates: '有坐标文件',
}

export function folderControls({ $, btn, icon, esc, sync, bridge = window.tarkovGuide }) {
  let busy = false
  let config
  const html =
    '<div id="folderControls"><div class="folder-actions">' +
    btn('folder:pick', icon('folder-open', 17) + '选择文件夹', 'secondary') +
    btn('folder:edit', '输入路径', 'textlink') +
    btn('folder:reset', '恢复默认', 'textlink') +
    '</div><div id="folderEditor" hidden>' +
    '<input id="folderPath" spellcheck="false" placeholder="粘贴截图文件夹的完整路径" aria-label="截图文件夹路径">' +
    btn('folder:save', '保存', 'primary') +
    '</div><small id="folderNote"></small></div><p id="folderHint" role="status"></p>'

  function controls() {
    const box = $('folderControls')
    if (!box) return
    box.hidden = !config
    if (!config) return
    box.querySelector('[data-act="folder:pick"]').hidden = !config.canPick
    box.querySelector('[data-act="folder:reset"]').hidden = !config.custom
    box.querySelector('[data-act="folder:edit"]').textContent = $('folderEditor').hidden
      ? '输入路径'
      : '收起输入'
    for (const field of box.querySelectorAll('button,input')) field.disabled = busy
    $('folderNote').textContent = config.temporary ? '使用 EFT_SHOTS 启动，修改仅在本次运行生效。' : ''
  }

  function update(result) {
    config = result?.shotConfig
    $('shotFolders').innerHTML = (result?.shotFolders || [])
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
          esc(states[state]) +
          '</b></div>'
        )
      })
      .join('')
    const hint = $('folderHint')
    if (!config) {
      hint.textContent = result ? '暂时无法获取截图目录配置。' : '正在读取本机目录状态…'
      hint.dataset.offline = 'true'
    } else if (hint.dataset.offline) {
      delete hint.dataset.offline
      hint.textContent = ''
    }
    controls()
  }

  function edit(show) {
    $('folderEditor').hidden = !show
    controls()
    if (!show) return
    const input = $('folderPath')
    input.value = config?.custom || ''
    input.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing) action('save')
    }
    input.oninput = () => ($('folderHint').textContent = '')
    input.focus()
    input.select()
  }

  async function action(name) {
    if (!config || busy) return
    const hint = $('folderHint')
    hint.className = 'muted'
    hint.textContent = ''
    if (name === 'edit') return edit($('folderEditor').hidden)
    const payload = { action: name }
    if (name === 'save') payload.path = $('folderPath').value
    busy = true
    controls()
    hint.textContent = name === 'pick' ? '请在 Windows 窗口中选择截图文件夹。' : '正在更新目录…'
    try {
      const data = await bridge.changeScreenshotFolder(payload)
      if (!data?.ok) throw new Error(data?.error || '目录更新失败。')
      if (!data.cancelled) await sync()
      if (hint !== $('folderHint')) return
      if (data.cancelled) {
        hint.textContent = '已取消，原目录保持不变。'
      } else {
        edit(false)
        hint.className = 'green'
        hint.textContent = name === 'reset' ? '已恢复默认目录。' : '已应用新目录。'
      }
    } catch (error) {
      if (hint !== $('folderHint')) return
      hint.textContent = error?.message || '目录更新失败。'
      hint.className = 'red'
      if (name === 'pick') edit(true)
    } finally {
      busy = false
      controls()
    }
  }

  return { html, update, action }
}

export function logFolderControls({ $, btn, icon, esc, sync, maps, mapKey, bridge = window.tarkovGuide }) {
  let busy = false
  let config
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

  function controls() {
    const box = $('logFolderControls')
    if (!box) return
    box.hidden = !config
    if (!config) return
    box.querySelector('[data-act="logfolder:pick"]').hidden = !config.canPick
    box.querySelector('[data-act="logfolder:reset"]').hidden = !config.custom
    box.querySelector('[data-act="logfolder:edit"]').textContent = $('logFolderEditor').hidden
      ? '输入路径'
      : '收起输入'
    for (const field of box.querySelectorAll('button,input')) field.disabled = busy
    $('logFolderNote').textContent = config.temporary ? '使用 EFT_LOGS 启动，修改仅在本次运行生效。' : ''
  }

  function update(result) {
    const statusEl = $('logStatus')
    const rowEl = $('logFolderRow')
    if (!statusEl || !rowEl) return
    config = result?.logConfig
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
    const hint = $('logFolderHint')
    if (hint) {
      if (!config) {
        hint.textContent = result ? '' : '正在读取本机日志配置…'
        hint.dataset.offline = 'true'
      } else if (hint.dataset.offline) {
        delete hint.dataset.offline
        hint.textContent = ''
      }
    }
    controls()
  }

  function edit(show) {
    const editor = $('logFolderEditor')
    if (!editor) return
    editor.hidden = !show
    controls()
    if (!show) return
    const input = $('logFolderPath')
    input.value = config?.custom || ''
    input.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing) action('save')
    }
    input.oninput = () => {
      if ($('logFolderHint')) $('logFolderHint').textContent = ''
    }
    input.focus()
    input.select()
  }

  async function action(name) {
    if (!config || busy) return
    const hint = $('logFolderHint')
    hint.className = 'muted'
    hint.textContent = ''
    if (name === 'edit') return edit($('logFolderEditor').hidden)
    const payload = { action: name }
    if (name === 'save') payload.path = $('logFolderPath').value
    busy = true
    controls()
    hint.textContent = name === 'pick' ? '请在 Windows 窗口中选择游戏安装目录或 Logs 文件夹。' : '正在更新日志目录…'
    try {
      const data = await bridge.changeLogFolder(payload)
      if (!data?.ok) throw new Error(data?.error || '日志目录更新失败。')
      if (!data.cancelled) await sync({ forceTasks: true })
      if (hint !== $('logFolderHint')) return
      if (data.cancelled) {
        hint.textContent = '已取消，原日志目录保持不变。'
      } else {
        edit(false)
        hint.className = 'green'
        hint.textContent =
          name === 'reset'
            ? '已恢复自动检测日志目录。'
            : data.pendingCreation
              ? '已识别游戏目录，将在启动游戏生成 Logs 后自动连接。'
              : data.autoResolved
                ? '已自动定位到 Logs 子目录并应用。'
                : '已应用新日志目录。'
      }
    } catch (error) {
      if (hint !== $('logFolderHint')) return
      hint.textContent = error?.message || '日志目录更新失败。'
      hint.className = 'red'
      if (name === 'pick') edit(true)
    } finally {
      busy = false
      controls()
    }
  }

  return { html, update, action }
}
