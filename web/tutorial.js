const pages = [
  {
    chapter: '截图定位',
    title: '设置截图键和截图目录',
    path: '游戏设置 → 控制 → 键盘与鼠标 → 截图',
    action: '要换键，点「截图」（Screenshot）右侧的按键栏，按新键并保存。',
    tip: '按游戏截图键截一张图。系统和 Steam 截图没有坐标。',
    folders: true,
  },
  {
    chapter: '战术地图',
    title: '找自己和撤离点',
    path: '进 PvE 战局 → 按游戏截图键 → 看地图蓝点',
    action: '默认会根据战局日志切换地图。每次截图，蓝点都会更新到你当时的位置。能从坐标判断楼层时，地图也会自动切层。',
    tip: '地图或楼层不对时，再到左上角手动切换。点「撤离点」，选 PMC 或 Scav，查看出口位置和条件。',
  },
  {
    chapter: '任务手册',
    title: '固定本局任务',
    path: '任务手册 → 刷新进度 → 进行中',
    action: '刷新后，手册会列出 PvE 日志里的任务。选好这局要做的任务，打开详情看攻略，点「固定到本局」。',
    tip: '地图上标记太多时，勾选「只看固定任务」。',
  },
  {
    chapter: '任务树',
    title: '查前置和后续任务',
    path: '任务树 → 搜索任务名 → 按 Enter',
    action: '把鼠标移到任务卡上，往上看前置，往下看后续。卡片显示进度，连线标明触发条件。',
    tip: '拖动空白处能把边上的任务移到中间。滚轮缩放，点卡片查看进度来源。',
  },
  {
    chapter: '悬浮地图',
    title: '打开悬浮小窗',
    path: '点右上角的小窗按钮，或按默认快捷键 Alt + N',
    action: '小窗始终跟随主窗口。切换地图、楼层或更新位置时，两边会一起变。',
    tip: '拖顶栏移动小窗。把鼠标移到边缘或四角，看到双向箭头后按住左键拖动，就能调整大小。滚轮只缩放地图。',
  },
  {
    chapter: '物品价值',
    title: '查物品能卖多少钱',
    path: '物品价值 → 搜索「显卡」或 GPU',
    action: '点开显卡，比较商人回收价和跳蚤低价。背包快满时，按每格价值排序，看看带走哪件更划算。',
    tip: '留意扫描时间，过期报价仅供参考。',
  },
  {
    chapter: '弹药与护甲',
    title: '对比弹药或护甲',
    path: '弹药与护甲 → 选一件装备 → 设为对照',
    action: '在同一页再选一件，就能对比参数。弹药看穿透和伤害，护甲看固定防护和实际装上的插板。',
    tip: '点插板槽查看兼容插板。空槽不提供防护。',
  },
]

export function createTutorial({ $, btn, esc, dlg, modal, folders, updateShotDialog }) {
  let index = 0

  function updateScreenshots(result) {
    const hint = $('lessonShotCheck')
    if (!hint) return
    const custom = result?.shotConfig?.custom
    const paths = result?.shotFolders || []
    const checked = custom ? paths.filter(row => row.path === custom) : paths
    const coordinates = checked.some(row => row.state === 'coordinates')
    const ready = coordinates || checked.some(row => row.state === 'plain')
    const message = folders.busy ? '正在更新目录…'
      : !result ? '等待读取目录…'
      : coordinates ? '已找到带坐标的截图。'
      : ready ? '已找到图片。定位需要带坐标的截图。'
      : '检测到图片后就能继续。'
    if (hint.textContent !== message) hint.textContent = message
    hint.classList.toggle('green', ready && !folders.busy)
    const waiting = folders.busy || !ready
    $('lessonChapter').disabled = waiting
    $('lessonNext').disabled = waiting
    $('lessonNext').textContent = waiting ? '等待截图' : '继续了解'
    $('lessonSkip').textContent = waiting ? '跳过教程' : '进入地图'
  }

  function show(next) {
    index = next
    const page = pages[index]
    const last = index === pages.length - 1
    $('lessonChapter').selectedIndex = index
    $('lessonStep').textContent = '第 ' + (index + 1) + ' / ' + pages.length + ' 步'
    $('lessonProgress').value = index + 1
    $('lessonTitle').textContent = page.title
    $('lessonContent').innerHTML =
      '<p class="lesson-path">' + esc(page.path) + '</p>' +
      '<p>' + esc(page.action) + '</p>' +
      '<p class="lesson-tip">' + esc(page.tip) + '</p>' +
      (page.folders
        ? '<section class="lesson-folders" aria-label="截图目录">' +
          '<p><strong>游戏截图目录</strong><span id="lessonShotCheck" role="status"></span></p>' +
          folders.html + folders.statusHtml + '</section>'
        : '')
    $('lessonBody').scrollTop = 0
    const back = $('lessonBack')
    const forward = $('lessonNext')
    const hideFocusedBack = !index && document.activeElement === back
    back.hidden = !index
    $('lessonSkip').hidden = last
    $('lessonSkip').textContent = '跳过'
    forward.dataset.act = last ? 'intro:done' : 'intro:next'
    forward.textContent = last ? '完成' : '下一步'
    if (page.folders) updateShotDialog()
    if (hideFocusedBack) (forward.disabled ? $('lessonTitle') : forward).focus()
  }

  function open() {
    if (dlg.open && $('quickStart')) return
    const returnFocus = dlg.open ? $('settings') : $('area')
    const options = pages.map(({ chapter }, i) =>
      '<option>' + (i + 1) + ' · ' + esc(chapter) + '</option>').join('')
    modal('新手教程',
      '<section id="quickStart" aria-labelledby="lessonTitle">' +
        '<div class="lesson-nav"><select id="lessonChapter" aria-label="跳转到教程章节">' + options + '</select>' +
        '<span id="lessonStep"></span></div>' +
        '<progress id="lessonProgress" aria-label="教程进度" max="' + pages.length + '"></progress>' +
        '<div id="lessonBody" class="lesson-body" tabindex="0" role="region" aria-labelledby="lessonTitle">' +
        '<h3 id="lessonTitle" aria-live="polite" tabindex="-1"></h3>' +
        '<div id="lessonContent"></div></div>' +
        '<div class="lesson-actions">' +
        btn('intro:skip', '跳过', 'textlink', '', ' id="lessonSkip"') +
        btn('intro:back', '上一步', 'secondary', '', ' id="lessonBack"') +
        btn('intro:next', '下一步', 'primary', '', ' id="lessonNext"') +
        '</div></section>', 'tutorial')
    $('lessonChapter').onchange = ({ target }) => {
      if (target.disabled) target.selectedIndex = index
      else show(target.selectedIndex)
    }
    show(0)
    $('lessonTitle').focus({ preventScroll: true })
    dlg.addEventListener('close', () => {
      if (!dlg.open) returnFocus.focus()
    }, { once: true })
  }

  function action(name) {
    if (name === 'open') return open()
    if (!dlg.open || !$('quickStart')) return
    if (name === 'skip' || name === 'done') return dlg.requestClose()
    if (name === 'next' && !$('lessonNext').disabled && index < pages.length - 1) show(index + 1)
    if (name === 'back' && index > 0) show(index - 1)
  }

  return { action, updateScreenshots }
}
