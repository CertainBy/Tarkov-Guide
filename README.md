# Tarkov-Guide

Tarkov-Guide 是给《逃离塔科夫》PvE 玩家用的中文副屏工具，支持 Windows x64。你可以在副屏查地图、看攻略、记任务进度，也可以把悬浮地图放在游戏画面旁边。地图、实景图、中文攻略和装备资料都能离线查看。默认开启报价自动更新。任务资料默认手动更新，可在设置中开启自动检查。版本检查需要手动点击。

## 安装与升级

从 [GitHub Releases](https://github.com/CertainBy/Tarkov-Guide/releases) 下载 `Tarkov-Guide-Portable-x.y.z-x64.zip`，解压到可写目录，双击 `Tarkov-Guide.exe`。便携版无需安装 Node.js，也不用登录账号。

从旧版升级时，先在「同步与设置」导出备份，退出旧版后保留原来的 `data\` 目录。若把新版解压到其他位置，可复制原来的数据目录，或导入 JSON 备份。**导入会覆盖当前进度。** 旧网页版导出的第 1 版备份（`format: 1`）仍可用，程序会清理废弃字段。

便携包未签名。如果 Windows Defender SmartScreen 显示「Windows 已保护你的电脑」，请先核对[发布页](https://github.com/CertainBy/Tarkov-Guide/releases)和下载来源。无法确认来源时请勿运行。

## 第一次使用

新用户可以在侧栏选择「地图」「定位」或「任务」，边看介绍边试用。点「跳过」可直接看地图。想从头再看，点右上角齿轮，滚到「同步与设置」最底部，点「重新打开新手教程」。

- **找撤离点。** 点左上角地图名切图，在「撤离点」里选 PMC 或 Scav，再点出口查看位置和条件。进局后请核对游戏里的撤离清单。
- **找地标。** 点「选择地标定位」，用中文或英文搜索建筑、商铺和街道。滚轮放大地图会显示更多地名。左上角可切换楼层和图层，指北针随底图旋转。
- **看自己的位置。** 在 PvE 战局中按游戏截图键。游戏会把坐标和视角四元数写入文件名。蓝点尖角表示朝向，手选地标或没有朝向数据时显示脉冲圆点。左下角显示 X、Y、Z 和方位。「截图定位」里可开关朝向、最近 10 个位置的轨迹，以及按高度自动切层。
- **带着任务进图。** 打开「任务手册」，选好任务后点「固定到本局」。在地图的图层按钮旁勾选「只看固定任务」，主窗和悬浮窗就只显示已固定任务中有坐标、尚未完成的目标。若看不到旗标，先检查「图层」里的「任务目标」是否开启。

窄屏下「物品价值」和「弹药与护甲」简写为「估价」和「装备」。点列表项查看详情，点左上角箭头返回，按 `Esc` 关闭当前弹窗。

## 任务手册与本局任务

手册收录 502 项 PvE 任务，另有 10 章主线剧情和「指引之手」特别任务线。可按任务类型、状态、地图或关键词查找。453 项任务有中文攻略，详情中列出装备、步骤和注意事项。点「展开完整攻略」查看后续步骤，点实景图可放大。已完成目标的图片默认折叠。

随包提供 895 张离线图片，包括位置实景、人物外观和状态图标。部分任务只有文字说明。多点任务可能共用一组路线图，请同时核对目标名称、楼层和地图标记。

- 「本局任务」先列已固定的任务，随后是本图进行中、通用进行中和本图其他任务。「掷弹兵」这类通用任务可在各图查看，通用分组可以收起。地图信息不明的任务在手册里选「地图未收录」查找。
- 最近固定的任务排在最上面。完成后仍会保留在固定列表，点「取消固定」才会移除。点目标下方的地图位置只做临时预览，关闭气泡、按 `Esc` 或切图即可退出，原有固定和图层设置不变。
- 任务详情会列出已知前置条件和钥匙。勾选、计数、笔记和手动状态会保存在本机。刷新资料、同步日志或切换日志目录都不会清空这些记录。手动状态与日志不一致时，详情会同时显示两者。点「恢复日志同步」只让这一项任务重新跟随日志。
- 「主线剧情」里可以记录章节进度和 4 个结局。在「分支 / 结局」里选一项，选「未设置」可清空。选择会随备份保存。[剧情资料与来源](docs/story-sources.md)含剧透。「特殊」中的「指引之手」收录到 Invitation。
- 部分日常和重复任务只有日志模板，点「自建任务」可补记目标。没有对应资料的日志记录会列在「未收录」。
- 手册与设置页显示任务资料版本。点「更新资料」可先看变更摘要，再决定是否更新。取消会保留原资料。设置里可以恢复内置版本。内置剧情和实景攻略随应用更新。

## 主窗口与悬浮地图

主窗口支持 Windows 11 贴边分屏，会记住窗口大小和位置。断开副屏后重新启动，窗口会回到可见区域。右上角图钉可切换置顶。点 `×` 默认退出，也可以改为收进系统托盘。

按 `Alt+N` 打开悬浮地图。小窗保持置顶，移动和缩放时不会主动切走游戏焦点。点顶栏「切回主窗口」可回到完整界面。

- 拖顶栏移动小窗。拖四条边或四个角调整窗口大小，最小为 260 × 220。也可以点底部的「放大窗口」「缩小窗口」。在地图上拖动或滚轮缩放只改变地图视野。透明度可调到 50% 至 100%，默认 90%。
- 点任务旗，在小窗旁查看目标、实景图和中文攻略。用左右箭头翻图，点击图片放大，移动鼠标查看细节，再点一次还原。向下滚动可查看携带物品、任务步骤和注意事项。只有通用图时会标明「任务通用图」，没有配图时仍可看已有的文字攻略。
- 点撤离点查看撤离条件。详情窗优先显示在地图外侧，靠近屏幕边缘时会换边。四周空间都不足时可能遮住部分地图。
- 按 `Alt+L` 或点锁图标开启鼠标穿透，点击会落到下方游戏窗口。要调整大小或点标记，请先按 `Alt+L` 解除穿透。
- 小窗默认跟随 PvE 战局切图，显示位置、朝向和轨迹。主窗口收进托盘后仍会更新。在主窗地图点「发到小窗」可手动推送当前地图和标记。暂停小窗跟随不影响主窗定位。

快捷键通过 Windows `RegisterHotKey` 注册，可在「同步与设置」修改或关闭。若快捷键冲突，可右键托盘图标显示窗口、解除穿透或重置小窗位置。

| 默认快捷键 | 作用 |
| --- | --- |
| `Alt+M` | 隐藏或唤出主窗口 |
| `Alt+N` | 隐藏或显示独立悬浮地图小窗 |
| `Alt+L` | 切换悬浮小窗鼠标穿透（锁定 / 解锁） |

## 本地数据目录与存档

程序优先读写 `Tarkov-Guide.exe` 同级的 `data\` 目录。若该目录不可写，自动改用 `%APPDATA%\Tarkov-Guide\`。

首次启动且目标目录尚无 `state.json` 时，程序会从旧版 `%APPDATA%\TarkovPvEGuide\` 复制已有数据，跳过同名文件并清理废弃字段，旧目录保持原样。若通过 `TARKOV_GUIDE_DATA_DIR` 指定了目录，则跳过自动迁移。

- `state.json`：任务进度、笔记、自建任务、固定任务和地图偏好。采用原子写入。读到损坏存档时会重命名为 `state.json.corrupt-<时间戳>` 保留现场。
- `window.json` 保存主窗和悬浮窗的位置与尺寸、置顶、托盘、透明度、穿透、快捷键及同步偏好，也记录是否已显示新手引导（`quickStartSeen`）和是否只看固定任务（`pinnedTasksOnly`）。这些设置不写入进度备份。
- `logs.txt`：自定义游戏日志目录路径（不写入进度备份）。
- `screenshots.txt`：自定义截图目录路径（不写入进度备份）。
- `prices.json`：自动或手动刷新后的 PvE 报价缓存。
- `icons\`：按需从 Tarkov.dev CDN 缓存的物品缩略图（`<id>.webp`）。
- `tasks.json`：手动或按需刷新后的 Tarkov.dev PvE 任务与物品缓存（不写入进度备份，设置页可一键恢复内置版本）。
- `task-guides\`：本地任务点位实景图索引与 WebP 图片。

程序先查找 `data/task-guides/` 中的同名文件，找不到时使用随包索引和图片。如果升级后仍显示旧图，请检查自定义索引。Wiki 在线图片默认关闭，设置页暂未提供开关。启用 `onlineTaskGuides` 后只允许从 `https://static.wikia.nocookie.net` 加载，使用 `no-referrer`、480px / 1280px 两档缩放和原图重试。网站可能拒绝请求。

在「同步与设置」里可以查看当前实际数据目录、点「打开数据文件夹」，也可手动点「检查更新」查询 `CertainBy/Tarkov-Guide` 的最新 Release，有新版时用默认浏览器打开下载页。

## 游戏日志与截图定位

程序会自动从 Windows 卸载注册表、BSG 启动器配置（`%APPDATA%\Battlestate Games\BsgLauncher\settings`）和 Steam 库（`libraryfolders.vdf`，含 `build\Logs`）探测游戏日志目录，并实时监听日志与截图目录变化（每 5 秒再检查一次）。

若关闭任务进度自动刷新，每次启动程序仍会同步一次。之后更换日志目录只更新战局和待同步数量。点「刷新进度」或重新开启自动刷新才会合并任务变更。主窗和小窗共用后台扫描结果。

### 手动指定游戏日志目录

如果移动游戏或重装系统后找不到日志，可在「同步与设置 → 本机 PvE 日志」中点「选择日志目录」或「输入路径」。可以直接选游戏安装根目录，程序会自动识别其中的 `Logs` 或 `build\Logs`。游戏首次生成 `Logs` 后会自动连接。点「恢复自动检测」可清除自定义路径。

### 选择截图目录

点地图左下角的「截图定位」（已有定位时显示「截图位置」或「手选位置」），或从右上角设置进入「截图文件夹与定位设置」：

1. 点「选择文件夹」选中游戏保存截图的目录，或点「输入路径」粘贴完整路径后回车保存。
2. 新目录立即生效且重启保留。点「恢复默认」可清除自定义路径。取消或路径无效时保留原配置。
3. 程序会同时扫描自定义目录和游戏默认目录，取本局内最新的有效位置。切换目录不会移动、重命名或删除任何截图。

### 离局后清理定位截图

「战局结束后自动删除定位截图」**默认关闭**。在右上角「同步与设置」或地图左下角「截图定位」里都能开关。两处共用同一个设置，重启后仍然有效。

开启后，局内截图照常保留。程序从同一份 PvE 会话日志确认开局和离局后，才会把本局新生成、带完整坐标和朝向、位置在地图内的游戏 PNG 截图移入 Windows 回收站。游戏默认目录和自选目录都在检查范围内。最近一次清理结果可在「截图定位」查看。

开启前的截图、普通图片和手动粘贴的坐标不受影响。中途关掉开关、退出软件、切换日志或截图目录，之前拍的图会保留。没有读到离局记录或回收失败时，程序不会强制删除。想留下某一局的截图，在离局前关闭开关即可。

### 常见截图状态

- **文件名无坐标**：第三方截图工具、Steam 或系统自带截图只含时间或序号，不含坐标。若 `Print Screen` 被占用，请在塔科夫「设置 → 控制 → 截图」改绑一个空闲键，保存后在局内按一次。
- **尚未创建**：游戏首次截图后会在系统「文档」下自动生成 `Escape from Tarkov\Screenshots`，无需手动创建。
- **有坐标文件**需要本局为 PvE、日志已连接、当前地图一致且文件修改时间晚于本局开始。程序同时核对文件名时间，精确到分钟的文件名按整分钟判断。原地连拍会更新朝向和高度，水平距离上一个轨迹点不足 0.5 米时不新增点。未连接日志时，切到对应地图粘贴原文件名回车也能手动定位。

以 `2026-09-04[18-33]_7.86, 38.06, -27.57_-0.03307, -0.13322, 0.00384, -0.99053_21.87 (0).png` 为例，第一组三个数是 `X, Y, Z` 坐标，第二组四个数是视角四元数。手动框可直接粘贴整段文件名，也可以只输 `7.86, 38.06, -27.57`。

## 物品价值

- 收录 5,462 件 PvE 物品，支持中英文名与缩写检索（如「显卡」「GPU」「Graphics card」），按回收价、跳蚤低价或每格价值排序。
- 金额统一按卢布显示。商人回收取 `sellToTrader` 折算卢布后的最高值，外币附注原价。每格参考价取商人回收价与跳蚤最近低价中的较高者，除以基础 `宽 × 高` 四舍五入。缺跳蚤低价时改用 24 小时均价。未扣跳蚤手续费，也不计堆叠、改装、残余耐久和商人解锁条件。
- 顶部显示整批数据的最新扫描时间，详情显示单件扫描时间，均为本机时间。禁售、无报价和过期分开标注。扫描时间不明或距扫描已满 24 小时的跳蚤价仅作核对，不参与每格估值。无价物品不按 0 计价。
- 默认在启动时更新一次，此后每 2 小时更新。休眠期间错过的更新会在唤醒后补上。可以在设置中关闭自动刷新。点「更新报价」会查询最新数据，一分钟内连续手动查询会沿用上次结果。若显示「扫描时间未变」，代表上游还没有更新扫描时间。查询失败时会保留上次报价，按提示排查后点「重试更新」。首次离线启动使用 `web/prices.json`，报价不写入进度备份。
- 常用物资和装备缩略图已随包内置。其余物品在浏览列表或详情时，由主进程校验 24 位 ID 与 WebP 文件头后按需从 Tarkov.dev CDN 拉取（最多同时下载 4 张，暂时跳过返回 404 的图片，渲染进程不直接请求外链），缓存到 `data/icons/<id>.webp`，离线或失败时显示统一占位图。
- 带弹药或护甲数据的物品可直接点「查看装备参数」跳转对比。

## 弹药与护甲

- 收录 200 种有弹道数据的弹种，可组合搜索中英文名、口径和型号，按最低穿透、最低单丸伤害和弹丸数筛选。霰弹按 `单丸伤害 × 弹丸数` 显示。穿透值是弹道参数，不直接等于击穿概率。
- 收录 343 件防弹衣、装甲胸挂、头盔面罩、插板、护甲附件与护目镜，支持按类别、资料等级、部位和材质筛选。资料等级、总耐久与材质是汇总属性。分部位看「固定防护」，点插板槽查看兼容插板，空槽不提供插板防护。
- 「设为对照」在当前窗口内记住选中的装备，换搜索词或筛选条件后仍可对比。切换弹药/护甲页签、清空筛选或关闭弹窗后清除。

## 能力边界与隐私

- 当前快照包含 13 张地图、144 条按角色区分的撤离记录和 502 项 Tarkov.dev PvE 任务，另附内置剧情及特别章节。夜间工厂、21+ 中心区与特殊实验室共用基础图。码头单列剧情撤离船示意方向。破冰船分 16 层，水平坐标为估算。
- 室内外叠层、门锁、开关与危险区边界可能随游戏版本调整，撤离请始终以局内清单、费用和倒计时为准。
- 日志同步按 `application` 日志中的 Session mode 过滤 PvE，从 `push-notifications` 识别任务接取、失败和完成，跳过未知模式，重复任务模板只留最近状态。在「任务手册」和设置页可将任务进度切为手动刷新，不影响战局切图和截图定位。日志本身不含全部交付数量、击杀进度或剧情分支。多账号或多档期混杂时，可先导出备份再点「从新档开始记录」（只清向导本地记录，保留游戏文件）。
- 桌面端不监听任何本地 HTTP/TCP 端口，通过自定义 `app://guide/` 协议与受控 IPC 通信。主窗与悬浮窗权限隔离，悬浮窗仅开放只读地图数据和自身窗口控制，无法触及存档读写、备份导入导出或外部链接。定位只读取本机日志、截图文件名和文件属性。只有主动开启离局清理，程序才会将符合条件的定位截图移入回收站。程序不注入、不读取游戏进程，不上传玩家数据。

## 开发、测试与打包

源码运行、测试与打包需要 Node.js 22.12+。便携版已包含运行环境。

完整测试还会用 `python` 调用资料脚本。实景图导入需要支持 WebP 的 Pillow，离线 Wiki 扫描测试会载入 requests。已用 Python 3.13、Pillow 11.1 和 requests 2.32 验证。在项目的 Python 环境中运行 `python -m pip install -U Pillow requests` 即可安装。纯 Node 测试、Electron 端到端测试和打包可独立运行。

```powershell
npm install
npm start              # 启动 Electron 桌面端开发预览
npm test               # 运行纯 Node 测试和脚本集成测试
npm run test:node      # 只运行纯 Node 测试
npm run test:scripts   # 运行需要 Python 的脚本集成测试
npm run test:e2e       # 用 Playwright 运行 Electron 端到端测试
npm run test:prices:live # 联网验证报价服务，单独运行
npm run bench:sync     # 临时生成 100 组会话，测量空目录和万张历史截图下的定位耗时
npm run test:packaged  # 打包后启动 dist/win-unpacked 中的程序，检查双窗、离线资料和备份往返
npm run guide:validate # 校验任务攻略索引、任务链接、钥匙与图片规范
npm run walkthrough:validate # 校验中文文字攻略
npm run guide:import -- --input .\shot.png --task-id <任务ID> --id <攻略ID> --title <标题> --summary <说明>
npm run icons          # 从 web/logo.svg 重新生成 build/icon.ico 与 build/tray.ico
npm run dist           # 打包 Windows x64 便携 ZIP 到 dist/
```

游戏日志默认按卸载注册表、BSG 启动器配置与 Steam 库顺序探测。截图目录默认读取系统「文档」下的 `Escape from Tarkov\Screenshots`，同时检查根目录及 `YYYY-MM` 按月归档子目录。手工编辑 `logs.txt` 或 `screenshots.txt` 时只写一行完整路径并重启应用。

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

同一攻略 ID 再次导入会替换本地图，保留已有在线图片。换名或减少图片时，脚本会清理旧索引中已无引用的编号 WebP。可先加 `--dry-run` 查看预计写入和清理的文件。打包前会自动运行图片和中文文字攻略校验。不要把玩家日志或个人备份提交到仓库。

## 免责声明与资料来源

Tarkov-Guide 是玩家制作的非官方工具，仅供个人非商业使用。部分任务攻略和实景图取自 [Escape from Tarkov Wiki](https://escapefromtarkov.fandom.com/)，部分地图资料取自 [Tarkov.dev](https://tarkov.dev/maps)。游戏、图片和资料的权利归各自权利人所有。任务要求、物价和撤离条件可能随版本变化，请以游戏内信息为准。

- [Tarkov.dev PvE 物品数据](https://json.tarkov.dev/pve/items)、[中文物品名](https://json.tarkov.dev/pve/items_zh)、[商人资料](https://json.tarkov.dev/pve/traders)与[缩略图服务](https://tarkov.dev/items)。
- [Tarkov.dev 地图数据](https://json.tarkov.dev/pve/maps)、[任务数据](https://json.tarkov.dev/pve/tasks)与[坐标分层配置](https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json)，见[项目许可](web/tarkov-dev.txt)。
- [Shebuka 与社区 SVG 地图项目](https://github.com/the-hideout/tarkov-dev-svg-maps)提供 10 张 SVG 底图，经中文标注、配色、转向与分层调整后沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。实验室与迷宫图块来自 [Tarkov.dev](https://tarkov.dev/maps)，破冰船图块来自 [TarkovBOT.eu](https://tarkovbot.eu/)。
- [GGRecon 中心区攻略](https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/)提供中心区题图和地标参考，游戏画面版权归 Battlestate Games。图标来自 [Lucide](web/lucide.txt)。
- 日志与交互参考 [TarkovMonitor](https://github.com/the-hideout/TarkovMonitor)、[TarkovTracker](https://tarkovtracker.org/)、[中文任务地图](https://tarkovtaskmap.github.io/zh/)及[截图坐标解析示例](https://blog.devkey.jp/en/posts/escape-from-tarkov-screenshot-location/)。
- 撤离条件参考 [Tarkov.help](https://tarkov.help/en/map/ground-zero)、[工厂](https://wikiwiki.jp/eft/FACTORY)、[储备站](https://thetarkovhandbook.com/Reserve.html)、[迷宫](https://wikiwiki.jp/eft/THE%20LABYRINTH)、[码头](https://tarkov.help/en/article/guide-terminal)与[破冰船](https://tarkov.help/en/map/icebreaker/extractions/extraction-via-helicopter)等社区资料。
