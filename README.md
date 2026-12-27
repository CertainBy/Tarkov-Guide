# Tarkov-Guide

Tarkov-Guide 是面向 Windows x64 的《逃离塔科夫》PvE 中文离线副屏桌面工具，仅供个人非商业使用。地图、任务手册、物品估价与装备资料均随包内置，解压即用，无需登录账号或安装 Node.js。

默认情况下，物品报价在启动后后台刷新一次，之后每 2 小时补刷；任务资料更新和版本检查仅在手动点击（或在设置中显式开启自动检查）时联网。

## 快速上手

1. 从 [CertainBy/Tarkov-Guide 的 GitHub Releases](https://github.com/CertainBy/Tarkov-Guide/releases) 下载便携包 `Tarkov-Guide-Portable-x.y.z-x64.zip`，解压到可写目录后双击 `Tarkov-Guide.exe`。
2. 切图看撤离点：点左上角地图名切换 13 张地图，在「撤离点」按 PMC 或 Scav 查看出口位置与条件，进局后以游戏内清单为准。
3. 查建筑与找位置：点「选择地标定位」点选核心地标，或按中英文搜索建筑、商铺和街道。滚轮放大后会逐步显示次级建筑与街道名，多层地图的室内房间随楼层切换。左上角切换楼层与图层，指北针随底图旋转。
4. 游戏内截图定位：在 PvE 战局内按游戏截图键，文件名会自动写入坐标与视角四元数。左下角显示 X、Y、Z 与面朝方位；带视角数据时蓝点尖角指向朝向，无朝向或手选地标时显示脉冲圆点。连续截图会自动画出最近 10 个点的轨迹，多层地图可按 Y 高度自动切层，三项开关都在「截图定位」里。
5. 打开「任务手册」查看条件、前置任务、所需钥匙和攻略。勾选目标、调整计数或写下笔记。点「固定到本局」把任务放在侧栏顶部。目标下方的实景图可全屏查看，完成后默认折叠。
6. 查估价与装备：在「物品价值」按中文、英文或缩写搜物资，对比商人回收价、跳蚤低价和每格价值；在「弹药与护甲」按口径、穿透、等级或部位筛选，点「设为对照」可并排比较两件装备。
7. 备份进度：在右上角「同步与设置」导出 JSON 备份。旧网页版导出的第 1 版（`format: 1`）备份仍可直接导入，废弃字段会自动清理。导入会覆盖当前进度，建议先导出再导入。

窄屏下「物品价值」和「弹药与护甲」会简写为「估价」和「装备」。点列表项查看详情，点左上角箭头返回，按 `Esc` 回到地图。

## 任务手册与本局任务

- 选择「主线剧情」「商人」「特殊」「日常 / 重复」或「自建」查看该类任务，再按状态、地图或关键词筛选。部分重复任务只有日志模板，可点「自建任务」补记。找不到对应资料的日志放在「未收录」。
- 内置剧情和特别章节由你手动记录。打开章节查看说明和条件，在「分支 / 结局」中单选，改回「未设置」即可清空。选择随进度备份保存。
- 「本局任务」依次列出已固定、本图进行中、可折叠的通用进行中和本图其他任务。「查看全部」和手册的地图筛选都包含掷弹兵等通用任务。缺少地图资料的任务可选「地图未收录」查找。
- 点目标下方的地图位置可临时定位。关闭气泡、按 Esc 或切图即可清除预览，原有固定和图层开关保持不变。手册和侧栏都把最近固定的任务排在前面，完成后仍保留，点「取消固定」移除。
- 手动设置任务状态后，详情会并列显示手动状态和最新 PvE 日志。点「恢复日志同步」让该任务重新跟随已同步的日志。启动、刷新日志、切换日志目录和更新资料都会保留手动状态、目标计数、勾选、固定和笔记。
- 手册与设置页显示任务资料版本。手动点「更新资料」可先查看变更再决定是否更新，取消会保留原资料。内置剧情独立于在线目录。

## 副屏主窗与独立悬浮小窗

主窗口保留深色原生标题栏与 Windows 11 贴边分屏，自动记住多屏位置和尺寸；断开副屏后再次启动，会自动回到主屏可见区域。右上角图钉切换置顶；点 `×` 默认直接退出，可在设置里改为最小化到系统托盘。

单屏游玩或想把地图贴在画面角落时，可以打开独立悬浮地图小窗：

- 只保留战术地图与精简顶栏，始终置顶；唤出、拖动和缩放不抢游戏前台焦点，点顶栏「切回主窗口」可返回完整界面。
- 按住顶栏移动位置，拖边框调整大小（最小 260×220），画布支持拖动、滚轮缩放与切楼层；透明度可在 50%–100% 间调节（默认 90%），位置与设置自动保存。
- 按 `Alt+L` 或点顶栏锁图标开启鼠标穿透后，鼠标点击直接落回游戏，窗顶显示「穿透中」提示条。
- 默认跟随 PvE 新战局自动切图并同步截图定位、朝向和轨迹，主窗收到托盘后也会继续更新。需要临时看另一张图或某个撤离点时，在主窗地图左上角点「发到小窗」即可推送过去。
- 快捷键通过系统 `RegisterHotKey` 注册，不注入也不读取游戏进程，在设置页均可修改或关闭。若快捷键冲突或需要解锁穿透，右键系统托盘图标可随时显隐窗口、解除穿透或重置小窗位置。

| 默认快捷键 | 作用 |
| --- | --- |
| `Alt+M` | 隐藏或唤出主窗口 |
| `Alt+N` | 隐藏或显示独立悬浮地图小窗 |
| `Alt+L` | 切换悬浮小窗鼠标穿透（锁定 / 解锁） |

## Windows SmartScreen 首次运行提示

本项目未附带商业代码签名证书。首次运行 `Tarkov-Guide.exe` 时，Windows Defender SmartScreen 可能弹出「Windows 已保护你的电脑」。确认压缩包来自 [CertainBy/Tarkov-Guide 发布页](https://github.com/CertainBy/Tarkov-Guide/releases) 后，点「更多信息」→「仍要运行」即可。

## 本地数据目录与存档

程序优先读写 `Tarkov-Guide.exe` 同级的 `data\` 目录；若该目录不可写，自动改用 `%APPDATA%\Tarkov-Guide\`。更新便携版时保留旧的 `data\` 目录即可延续全部进度。

首次启动且目标目录尚无 `state.json` 时，程序会从旧版 `%APPDATA%\TarkovPvEGuide\` 复制已有数据，跳过同名文件并清理废弃字段，旧目录保持原样。若通过 `TARKOV_GUIDE_DATA_DIR` 指定了目录，则跳过自动迁移。

- `state.json`：任务进度、笔记、自建任务、固定任务和地图偏好。采用原子写入；读到损坏存档时会重命名为 `state.json.corrupt-<时间戳>` 保留现场。
- `window.json`：主窗与悬浮小窗的多屏几何、置顶、托盘、透明度、穿透、快捷键及同步偏好（不写入进度备份）。
- `logs.txt`：自定义游戏日志目录路径（不写入进度备份）。
- `screenshots.txt`：自定义截图目录路径（不写入进度备份）。
- `prices.json`：自动或手动刷新后的 PvE 报价缓存。
- `icons\`：按需从 Tarkov.dev CDN 缓存的物品缩略图（`<id>.webp`）。
- `tasks.json`：手动或按需刷新后的 Tarkov.dev PvE 任务与物品缓存（不写入进度备份，设置页可一键恢复内置版本）。
- `task-guides\`：本地任务点位实景图索引与 WebP 图片。

任务点位实景图优先读取 `data/task-guides/` 中的本地 WebP，始终离线可用。代码同时保留了 Tarkov Wiki 在线图片直连能力（白名单仅限 `https://static.wikia.nocookie.net`，带 `no-referrer`、480px/1280px 双级缩放及原图重试）；由于 Wiki 图片 CDN 在 Electron 请求下会触发 Cloudflare 拦截，`onlineTaskGuides` 默认关闭且设置入口暂未开放，未导入本地图的点位保持纯地图坐标显示。

在「同步与设置」里可以查看当前实际数据目录、点「打开数据文件夹」，也可手动点「检查更新」查询 `CertainBy/Tarkov-Guide` 的最新 Release，有新版时用默认浏览器打开下载页。

## 游戏日志与截图定位

程序会自动从 Windows 卸载注册表、BSG 启动器配置（`%APPDATA%\Battlestate Games\BsgLauncher\settings`）和 Steam 库（`libraryfolders.vdf`，含 `build\Logs`）探测游戏日志目录，并实时监听日志与截图目录变化（每 5 秒兜底检查一次）。

若关闭任务进度自动刷新，每次启动程序仍会同步一次。之后更换日志目录只更新战局和待同步数量。点「刷新进度」或重新开启自动刷新才会合并任务变更。主窗和小窗共用后台扫描结果，暂停小窗跟随不会停止主窗定位。

### 手动指定游戏日志目录

若自动探测未命中（如绿色搬家目录、重装系统或自定义 Steam 库），可在「同步与设置 → 本机 PvE 日志」中点「选择日志目录」或「输入路径」。可以直接选游戏安装根目录，程序会自动识别其中的 `Logs` 或 `build\Logs`（若尚未启动过游戏，也会在 `Logs` 生成后自动连接）；点「恢复自动检测」可清除自定义路径。

### 选择截图目录

点地图左下角的「截图定位」（已有定位时显示「截图位置」或「手选位置」），或从右上角设置进入「截图文件夹与定位设置」：

1. 点「选择文件夹」选中游戏保存截图的目录，或点「输入路径」粘贴完整路径后回车保存。
2. 新目录立即生效且重启保留；点「恢复默认」可清除自定义路径。取消或路径无效时保留原配置。
3. 程序会同时扫描自定义目录和游戏默认目录，取本局内最新的有效位置。切换目录不会移动、重命名或删除任何截图。

### 常见截图状态

- **文件名无坐标**：第三方截图工具、Steam 或系统自带截图只含时间或序号，不含坐标。若 `Print Screen` 被占用，请在塔科夫「设置 → 控制 → 截图」改绑一个空闲键，保存后在局内按一次。
- **尚未创建**：游戏首次截图后会在系统「文档」下自动生成 `Escape from Tarkov\Screenshots`，无需手动创建。
- **有坐标文件**需要本局为 PvE、日志已连接、当前地图一致且文件修改时间晚于本局开始。程序同时核对文件名时间，精确到分钟的文件名按整分钟判断。原地连拍会更新朝向和高度，水平距离上一个轨迹点不足 0.5 米时不新增点。未连接日志时，切到对应地图粘贴原文件名回车也能手动定位。

以 `2026-09-04[18-33]_7.86, 38.06, -27.57_-0.03307, -0.13322, 0.00384, -0.99053_21.87 (0).png` 为例，第一组三个数是 `X, Y, Z` 坐标，第二组四个数是视角四元数。手动框可直接粘贴整段文件名，也可以只输 `7.86, 38.06, -27.57`。

## 物品价值

- 收录 5,462 件 PvE 物品，支持中英文名与缩写检索（如「显卡」「GPU」「Graphics card」），按回收价、跳蚤低价或每格价值排序。
- 金额统一按卢布显示。商人回收取 `sellToTrader` 折算卢布后的最高值，外币附注原价。每格参考取商人回收价与跳蚤最近低价中的较高者，除以基础 `宽 × 高` 四舍五入；缺跳蚤低价时改用 24 小时均价。未扣跳蚤手续费，也不计堆叠、改装、残余耐久和商人解锁条件。
- 顶部显示整批数据的最新扫描时间，详情显示单件扫描时间，均为本机时间。禁售、无报价和过期分开标注。扫描时间不明或距扫描已满 24 小时的跳蚤价仅作核对，不参与每格估值。无价物品不按 0 计价。
- 自动报价刷新默认开启：启动时后台刷一次，之后每 2 小时及休眠唤醒到期补刷；设置页可关闭或随时手动刷新。一分钟内重复手动刷新会复用刚拿到的结果。刷新失败时保留上次缓存并标明时间和原因；离线首次启动使用随包内置的 `web/prices.json`。报价不写入进度备份。
- 常用物资和装备缩略图已随包内置；其余物品在浏览列表或详情时，由主进程校验 24 位 ID 与 WebP 文件头后按需从 Tarkov.dev CDN 拉取（最大并发 4，404 负缓存，渲染进程不直接请求外链），缓存到 `data/icons/<id>.webp`，离线或失败时显示统一占位图。
- 带弹药或护甲数据的物品可直接点「查看装备参数」跳转对比。

## 弹药与护甲

- 收录 200 种有弹道数据的弹种，可组合搜索中英文名、口径和型号，按最低穿透、最低单丸伤害和弹丸数筛选。霰弹按 `单丸伤害 × 弹丸数` 显示；穿透值是弹道参数，不直接等于击穿概率。
- 收录 343 件防弹衣、装甲胸挂、头盔面罩、插板、护甲附件与护目镜，支持按类别、资料等级、部位和材质筛选。资料等级、总耐久与材质是汇总属性；分部位看「固定防护」，点插板槽查看兼容插板，空槽不提供插板防护。
- 「设为对照」在当前窗口内记住选中的装备，换搜索词或筛选条件后仍可对比；切换弹药/护甲页签、清空筛选或关闭弹窗后清除。

## 能力边界与隐私

- 当前快照包含 13 张地图、144 条按角色区分的撤离记录和 502 项 Tarkov.dev PvE 任务，另附内置剧情及特别章节。夜间工厂、21+ 中心区与特殊实验室共用基础图；码头单列剧情撤离船示意方向；破冰船分 16 层，水平坐标为估算。
- 室内外叠层、门锁、开关与危险区边界可能随游戏版本调整，撤离请始终以局内清单、费用和倒计时为准。
- 日志同步按 `application` 日志中的 Session mode 过滤 PvE，从 `push-notifications` 识别任务接取、失败和完成，跳过未知模式，重复任务模板只留最近状态。在「任务手册」和设置页可将任务进度切为手动刷新，不影响战局切图和截图定位。日志本身不含全部交付数量、击杀进度或剧情分支；多账号或多档期混杂时，可先导出备份再点「从新档开始记录」（只清向导本地记录，不碰游戏文件）。
- 桌面端不监听任何本地 HTTP/TCP 端口，通过自定义 `app://guide/` 协议与受控 IPC 通信。主窗与悬浮窗权限隔离，悬浮窗仅开放只读地图数据和自身窗口控制，无法触及存档读写、备份导入导出或外部链接。程序只读本机日志和截图文件名，不注入、不读取游戏进程，不上传玩家数据。

## 开发、测试与打包

源码运行、测试与打包需要 Node.js 22.12+。便携版已包含运行环境。

完整测试还会用 `python` 调用资料脚本。实景图导入需要支持 WebP 的 Pillow，离线 Wiki 扫描测试会载入 requests。已用 Python 3.13、Pillow 11.1 和 requests 2.32 验证。在项目的 Python 环境中运行 `python -m pip install -U Pillow requests` 即可安装。纯 Node 测试、Electron 端到端测试和打包可独立运行。

```powershell
npm install
npm start              # 启动 Electron 桌面端开发预览
npm test               # 运行纯 Node 测试和脚本集成测试
npm run test:node      # 只运行纯 Node 测试
npm run test:scripts   # 运行需要 Python 的脚本集成测试
npm run test:e2e       # 运行 7 套 Playwright 驱动真实 Electron 的端到端测试
npm run bench:sync     # 临时生成 100 组会话，测量空目录和万张历史截图下的定位耗时
npm run test:packaged  # 打包后启动 dist/win-unpacked 中的程序，检查双窗、离线资料和备份往返
npm run guide:validate # 校验任务攻略索引、任务链接、钥匙与图片规范
npm run guide:import -- --input .\shot.png --task-id <任务ID> --id <攻略ID> --title <标题> --summary <说明>
npm run icons          # 从 web/logo.svg 重新生成 build/icon.ico 与 build/tray.ico
npm run dist           # 打包 Windows x64 便携 ZIP 到 dist/
```

游戏日志默认按卸载注册表、BSG 启动器配置与 Steam 库顺序探测；截图目录默认读取系统「文档」下的 `Escape from Tarkov\Screenshots`，同时检查根目录及 `YYYY-MM` 按月归档子目录。手工编辑 `logs.txt` 或 `screenshots.txt` 时只写一行完整路径并重启应用。

临时覆盖日志、截图或数据目录可在当前 PowerShell 会话设置环境变量再启动（设置 `EFT_LOGS` 或 `EFT_SHOTS` 后，界面修改对应目录仅对本次运行生效）：

```powershell
$env:EFT_LOGS = 'D:\Games\EscapeTarkov\Logs'
$env:EFT_SHOTS = 'D:\Documents\Escape from Tarkov\Screenshots'
$env:TARKOV_GUIDE_DATA_DIR = 'D:\Temp\TarkovGuideData'
npm start
```

刷新上游资料需要 Python、requests 与 Pillow，按顺序运行 `scripts/fetch.py`、`scripts/tiles.py`、`scripts/catalog.py`、`scripts/item_icons.py`。仅刷新物品、商人及装备资料时运行：

```powershell
python scripts/fetch.py --reference
node scripts/reference.mjs
python scripts/item_icons.py
npm test
```

导入本地任务实景图时运行 `npm run guide:import -- --input <截图> --task-id <24位任务ID> --goal-id <24位目标ID> --map <地图键> --id <攻略ID> --title <标题> --summary <说明>`（批量导入用 `--batch <JSON文件>`），脚本会转成 WebP 并更新 `web/task-guides/index.json`。

同一攻略 ID 再次导入会替换本地图，保留已有在线图片。换名或减少图片时，脚本会清理旧索引中已无引用的编号 WebP。可先加 `--dry-run` 查看预计写入和清理的文件。发布或打包前请跑 `npm run guide:validate`。不要把玩家日志或个人备份提交到仓库。

## 资料与授权

- [Tarkov.dev PvE 物品数据](https://json.tarkov.dev/pve/items)、[中文物品名](https://json.tarkov.dev/pve/items_zh)、[商人资料](https://json.tarkov.dev/pve/traders)与[缩略图服务](https://tarkov.dev/items)。
- [Tarkov.dev 地图数据](https://json.tarkov.dev/pve/maps)、[任务数据](https://json.tarkov.dev/pve/tasks)与[坐标分层配置](https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json)，见[项目许可](web/tarkov-dev.txt)。
- [Shebuka 与社区 SVG 地图项目](https://github.com/the-hideout/tarkov-dev-svg-maps)提供 10 张 SVG 底图，经中文标注、配色、转向与分层调整后沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。实验室与迷宫图块来自 [Tarkov.dev](https://tarkov.dev/maps)，破冰船图块来自 [TarkovBOT.eu](https://tarkovbot.eu/)。
- [GGRecon 中心区攻略](https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/)提供中心区题图和地标参考，游戏画面版权归 Battlestate Games。图标来自 [Lucide](web/lucide.txt)。
- 日志与交互参考 [TarkovMonitor](https://github.com/the-hideout/TarkovMonitor)、[TarkovTracker](https://tarkovtracker.org/)、[中文任务地图](https://tarkovtaskmap.github.io/zh/)及[截图坐标解析示例](https://blog.devkey.jp/en/posts/escape-from-tarkov-screenshot-location/)。
- 撤离条件参考 [Tarkov.help](https://tarkov.help/en/map/ground-zero)、[工厂](https://wikiwiki.jp/eft/FACTORY)、[储备站](https://thetarkovhandbook.com/Reserve.html)、[迷宫](https://wikiwiki.jp/eft/THE%20LABYRINTH)、[码头](https://tarkov.help/en/article/guide-terminal)与[破冰船](https://tarkov.help/en/map/icebreaker/extractions/extraction-via-helicopter)等社区资料。
