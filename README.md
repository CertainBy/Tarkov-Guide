# Tarkov-Guide

Tarkov-Guide 是面向 Windows x64 的《逃离塔科夫》PvE 中文副屏桌面工具，供个人非商业使用。地图、任务手册、物品估价、弹药与护甲资料都随包内置，解压即用，不需要账号，也不必安装 Node.js。

默认情况下，物品报价在启动后后台刷新一次，之后每 2 小时补刷；任务资料更新、检查版本等操作只在你手动点击（或在设置里显式开启自动检查）时联网。

## 快速上手

1. 从 [CertainBy/Tarkov-Guide 的 GitHub Releases](https://github.com/CertainBy/Tarkov-Guide/releases) 下载便携包 `Tarkov-Guide-Portable-x.y.z-x64.zip`，完整解压到可写目录，双击 `Tarkov-Guide.exe`。
2. 切地图看撤离点：点左上角地图名切换 13 张地图，在「撤离点」按 PMC 或 Scav 查看出口位置与条件。进图后请按本局撤离清单核对。
3. 查建筑与找位置：点「选择地标定位」可点选核心地标，也能按中英文搜建筑、商铺和街道。滚轮放大后会逐步展开次级建筑与街道名，多层地图的室内房间会随楼层切换。左上角切换楼层和图层，北针随底图旋转。
4. 游戏内截图定位：进 PvE 战局后按塔科夫的截图键，游戏会把坐标和视角四元数写进文件名。地图左下角会显示 X、Y、Z 与面朝方位，带视角数据时蓝点尖角指向拍照朝向，手选地标或无朝向坐标则显示脉冲圆点。连续截图会自动画出最近 10 个点的轨迹，多层地图还能按 Y 高度自动切层，三项开关都在「截图定位」里。
5. 跟进任务：在「任务手册」勾选要做的任务并「固定到本局」，带坐标的目标会标在地图上。可以手记计数、写笔记、自建日常或分支任务。任务详情页附带 Wiki 攻略链接和所需钥匙；已导入实景图的点位会直接嵌在目标下（完成后默认折叠），点击可打开全屏灯箱。
6. 查估价与装备：在「物品价值」按中文、英文或缩写搜物资，比较商人回收价、跳蚤低价和每格价值；在「弹药与护甲」按口径、穿透、等级或防护部位筛选，点「设为对照」可并排对比两件装备。
7. 定期备份进度：在右上角「同步与设置」导出 JSON 备份。旧网页版导出的第 1 版（`format: 1`）备份仍可直接导入，旧版已停用的字段会自动清理。导入会覆盖当前进度，动手前请先导出。

窄屏下「物品价值」和「弹药与护甲」会简写为「估价」和「装备」。点列表项看详情，点左上角箭头返回，按 `Esc` 回到地图。

## 副屏主窗与独立悬浮小窗

主窗口保留深色原生标题栏与 Windows 11 贴边分屏，自动记住多屏位置和大小；拔掉副屏后再次启动，窗口会自动拉回主屏可见区域。右上角图钉可切换主窗置顶；点 `×` 默认直接退出，在设置里开启「关闭窗口时最小化到系统托盘」后则会收到托盘。

单屏玩家或习惯把地图贴在游戏角落时，可以打开**独立悬浮地图小窗**：

- **纯看图、不抢焦点**：悬浮窗只保留战术地图和精简顶栏，始终置顶，唤出、拖拽和缩放都不会抢走游戏前台焦点（需要切回完整界面时，可点顶栏「切回主窗口」）。
- **自由拖动、缩放与透明度**：按住顶栏拖拽移动位置，拖边框改尺寸（最小 260×220），画布支持拖拽平移、滚轮缩放与切楼层。透明度可在 50%–100% 间调节，默认 90%，状态自动保存。
- **鼠标穿透与防误触**：按 `Alt+L` 或点顶栏锁图标开启穿透后，所有鼠标点击直接落回游戏里，窗顶会显示「穿透中」提示条。
- **战局跟随与手动推送**：默认跟随 PvE 新战局自动切图并同步截图定位、朝向和轨迹，哪怕主窗已经隐藏到托盘也能继续更新。想临时看另一张图或某个撤离点，点主窗地图左上角的「发到小窗」就能推送过去。
- **快捷键与托盘兜底**：全部快捷键通过系统标准 `RegisterHotKey` 注册，不注入也不读取游戏进程，在设置页都能改键或关闭。遇到快捷键被其他软件占用，右键系统托盘图标随时可以显隐窗口、解除穿透或重置小窗位置。

| 默认快捷键 | 作用 |
| --- | --- |
| `Alt+M` | 隐藏或唤出主窗口 |
| `Alt+N` | 隐藏或显示独立悬浮地图小窗 |
| `Alt+L` | 切换悬浮小窗鼠标穿透（锁定 / 解锁） |

## Windows SmartScreen 首次运行提示

本项目没有商业代码签名证书。首次运行 `Tarkov-Guide.exe` 时，Windows Defender SmartScreen 可能弹出「Windows 已保护你的电脑」。确认安装包来自 [CertainBy/Tarkov-Guide 发布页](https://github.com/CertainBy/Tarkov-Guide/releases) 后，点「更多信息」→「仍要运行」即可。

## 本地数据目录与存档

程序优先读写 `Tarkov-Guide.exe` 同级的 `data\` 目录；如果所在目录不可写，会自动改用 `%APPDATA%\Tarkov-Guide\`。更新便携版时保留旧的 `data\` 目录即可延续全部进度。

首次启动且目标目录里还没有 `state.json` 时，程序会从旧版 `%APPDATA%\TarkovPvEGuide\` 自动复制现有数据，跳过已存在的同名文件并清理废弃字段，旧目录原样保留。如果通过 `TARKOV_GUIDE_DATA_DIR` 指定了目录，则跳过自动迁移。

- `state.json`：任务进度、笔记、自建任务、固定任务和地图偏好。采用原子写入；读到损坏存档时会改名为 `state.json.corrupt-<时间戳>` 隔离保留。
- `window.json`：主窗与悬浮小窗的多屏几何、置顶、托盘、透明度、鼠标穿透、快捷键以及同步/更新偏好（不写入进度备份）。
- `screenshots.txt`：自定义截图目录路径（不写入进度备份）。
- `prices.json`：自动或手动刷新后的 PvE 报价缓存。
- `icons\`：按需从 Tarkov.dev CDN 懒加载并校验后缓存的物品缩略图（`<id>.webp`）。
- `tasks.json`：手动或按需刷新后的 Tarkov.dev PvE 任务与物品缓存（不写入进度备份，设置页可一键恢复内置版本）。
- `task-guides\`：本地任务点位实景图索引与覆写图片。

任务点位实景图以本地 `data/task-guides/` 中的 WebP 为主，始终离线可用；实景图直接嵌在对应目标下方，目标完成后默认折叠，点击可进灯箱大图。程序同时预留了 Tarkov Wiki 在线图片直连能力（白名单仅限 `https://static.wikia.nocookie.net`，带 `no-referrer`、480px/1280px 双级缩放及原图重试）。因 Wiki 图片 CDN 在 Electron 请求中可能触发 Cloudflare 拦截，在线实景图偏好 `onlineTaskGuides` 默认关闭且入口暂未开放，未导入本地实景图的点位保持纯地图坐标。

在「同步与设置」里可以查看当前实际数据目录、点「打开数据文件夹」，也可以手动点「检查更新」查询 `CertainBy/Tarkov-Guide` 的最新 Release，有新版时用系统默认浏览器打开下载页。

## 截图定位

点地图左下角的「截图定位」（已有定位时显示「截图位置」或「手选位置」），或从右上角设置进入「截图文件夹与定位设置」。程序实时监听截图目录和游戏日志，截图落盘后立即更新位置，每 5 秒兜底检查一次。

### 选择截图目录

1. 点「选择文件夹」选中游戏保存截图的目录，或点「输入路径」粘贴完整路径后回车保存。
2. 新目录立即生效且重启保留；点「恢复默认」可清除自定义路径。取消或路径无效时保留原配置。
3. 程序会同时扫描自定义目录和游戏默认目录，取本局内时间最新的坐标文件。改目录不会移动、重命名或删除任何截图。

### 常见状态说明

- **文件名无坐标**：第三方截图工具、Steam 或系统自带截图只含时间或序号，不含坐标。如果 `Print Screen` 被其他工具占了，请在塔科夫「设置 → 控制 → 截图」另绑一个空闲键，保存后在局内按一次。
- **尚未创建**：游戏首次成功截图后会在系统「文档」下生成 `Escape from Tarkov\Screenshots`，无需提前手动建文件夹。
- **有坐标文件**：需要本局为 PvE、日志已连接、当前地图一致且截图晚于本局开始。历史截图不会误触发定位；没开日志时，切到对应地图粘贴原文件名回车也能手动定位。

以 `2026-09-04[18-33]_7.86, 38.06, -27.57_-0.03307, -0.13322, 0.00384, -0.99053_21.87 (0).png` 为例，第一组三个数是 `X, Y, Z` 坐标，第二组四个数是视角四元数。手动框可以直接粘贴整段文件名，也可以只输 `7.86, 38.06, -27.57`。

## 物品价值

- 收录 5,462 件 PvE 物品，支持中英文名与缩写检索（如「显卡」「GPU」「Graphics card」），可按回收价、跳蚤低价或每格价值排序。
- 金额统一按卢布展示。商人回收取 `sellToTrader` 折算卢布后的最高值，外币会附注原价。每格参考取商人回收价与跳蚤最近低价中的较高者，除以单件基础 `宽 × 高` 四舍五入；缺跳蚤低价时改用 24 小时均价。未扣跳蚤手续费，也不计堆叠、改装、残余耐久和商人解锁条件。
- 顶部显示整批数据的最新扫描时间，详情显示单件扫描时间（均为本机时间）。禁售、无报价和过期分开标注；扫描时间不明或超过 24 小时的跳蚤价仅作核对，不参与每格估值，无价物品不会按 0 计价。
- 自动报价刷新默认开启：启动时异步刷一次，之后每 2 小时及休眠唤醒到期补刷；设置页可关闭或随时手动刷新。同一分钟内重复手动刷新会复用刚拿到的结果。刷新失败时保留上次缓存并标明时间和原因；离线首次使用随包内置的 `web/prices.json`。报价不写入进度备份。
- 常用物资和装备缩略图已随包内置；其余物品在浏览到列表或详情时由主进程按需从 Tarkov.dev CDN 拉取（严格校验 24 位 ID 白名单与 WebP 文件头，最大并发 4，404 负缓存，不放宽渲染进程 CSP），缓存到 `data/icons/<id>.webp`，离线或失败时显示统一占位图。
- 带弹药或护甲数据的物品可直接点「查看装备参数」跳转对比。

## 弹药与护甲

- 弹药收录 200 种有弹道数据的弹种，可组合搜中英文名、口径、型号，并按最低穿透、最低单丸伤害和弹丸数筛选。霰弹按 `单丸伤害 × 弹丸数` 显示；穿透值是弹道参数，不直接等于击穿概率。
- 护甲收录 343 件防弹衣、装甲胸挂、头盔面罩、插板、护甲附件与护目镜，支持按类别、资料等级、部位和材质筛选。资料等级、总耐久与材质是汇总属性；分部位看「固定防护」，点插板槽查看兼容插板，空槽不提供插板防护。
- 「设为对照」会在当前窗口内记住选中的装备，换搜索词或筛选条件后仍能对比；切换弹药/护甲页签、清空筛选或关闭弹窗后清除。

## 能力边界与隐私

- 本次快照包含 13 张地图、144 条按角色区分的撤离记录和 502 项 PvE 任务。夜间工厂、21+ 中心区与特殊实验室共用基础图；码头单列剧情撤离船示意方向；破冰船分 16 层，水平坐标为估算。
- 室内外叠层、门锁、开关与危险区边界可能随版本调整，撤离请始终以游戏内清单、费用和倒计时为准。
- 日志同步按 `application` 日志里的 Session mode 过滤 PvE，从 `push-notifications` 识别任务接取、失败和完成，跳过未知模式，重复任务模板只留最近状态。在「任务手册」和设置页可将任务进度切为手动刷新，不影响战局切图和截图定位。日志本身不含全部交付数量、击杀进度或剧情分支；多账号或多档期混杂时，可先导出备份再点「从新档开始记录」（只清向导本地记录，不碰游戏文件）。
- 桌面端不监听任何本地 HTTP/TCP 端口，通过自定义 `app://guide/` 协议与受控 IPC 通信，并对主窗与悬浮窗实施独立可信帧隔离（悬浮窗只拥有只读和自身窗口控制接口，不能触及存档读写、导入导出或外部链接）。程序只读本机日志和截图文件名，不注入、不读取游戏进程，不上传任何玩家数据。

## 开发、测试与打包

源码运行、测试与打包需要 Node.js 22.12+（打包后的便携版对玩家无此要求）：

```powershell
npm install
npm start              # 启动 Electron 桌面端开发预览
npm test               # 运行全部纯 Node 单元测试
npm run test:e2e       # 运行 7 套 Playwright 驱动真实 Electron 的端到端测试
npm run guide:validate # 校验任务攻略索引、任务链接、钥匙与图片规范
npm run guide:import -- --input .\shot.png --task-id <任务ID> --id <攻略ID> --title <标题> --summary <说明>
npm run icons          # 从 web/logo.svg 重新生成 build/icon.ico 与 build/tray.ico
npm run dist           # 打包 Windows x64 便携 ZIP 到 dist/
```

游戏目录默认从 Windows 卸载注册表获取，截图目录默认读取系统「文档」下的 `Escape from Tarkov\Screenshots`，并同时检查根目录及 `YYYY-MM` 按月归档子目录。手工编辑 `screenshots.txt` 时只写一行完整路径并重启应用。

临时覆盖日志、截图或数据目录可在当前 PowerShell 会话设置环境变量再启动（设置 `EFT_SHOTS` 后界面切换目录只对本次运行生效）：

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

导入本地任务实景图时运行 `npm run guide:import -- --input <截图> --task-id <24位任务ID> --goal-id <24位目标ID> --map <地图键> --id <攻略ID> --title <标题> --summary <说明>`（批量导入用 `--batch <JSON文件>`），导入器会转成 WebP 并更新 `web/task-guides/index.json`。发布或打包前请先跑 `npm run guide:validate`。不要把玩家日志或个人备份提交到仓库。

## 资料与授权

- [Tarkov.dev PvE 物品数据](https://json.tarkov.dev/pve/items)、[中文物品名](https://json.tarkov.dev/pve/items_zh)、[商人资料](https://json.tarkov.dev/pve/traders)与[缩略图服务](https://tarkov.dev/items)。
- [Tarkov.dev 地图数据](https://json.tarkov.dev/pve/maps)、[任务数据](https://json.tarkov.dev/pve/tasks)与[坐标分层配置](https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json)，见[项目许可](web/tarkov-dev.txt)。
- [Shebuka 与社区 SVG 地图项目](https://github.com/the-hideout/tarkov-dev-svg-maps)提供 10 张 SVG 底图，经中文标注、配色、转向与分层调整后沿用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。实验室与迷宫图块来自 [Tarkov.dev](https://tarkov.dev/maps)，破冰船图块来自 [TarkovBOT.eu](https://tarkovbot.eu/)。
- [GGRecon 中心区攻略](https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/)提供中心区题图和地标参考，游戏画面版权归 Battlestate Games。图标来自 [Lucide](web/lucide.txt)。
- 日志与交互参考 [TarkovMonitor](https://github.com/the-hideout/TarkovMonitor)、[TarkovTracker](https://tarkovtracker.org/)、[中文任务地图](https://tarkovtaskmap.github.io/zh/)及[截图坐标解析示例](https://blog.devkey.jp/en/posts/escape-from-tarkov-screenshot-location/)。
- 撤离条件参考 [Tarkov.help](https://tarkov.help/en/map/ground-zero)、[工厂](https://wikiwiki.jp/eft/FACTORY)、[储备站](https://thetarkovhandbook.com/Reserve.html)、[迷宫](https://wikiwiki.jp/eft/THE%20LABYRINTH)、[码头](https://tarkov.help/en/article/guide-terminal)与[破冰船](https://tarkov.help/en/map/icebreaker/extractions/extraction-via-helicopter)等社区资料。
