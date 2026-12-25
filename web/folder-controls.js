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
