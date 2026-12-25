# Tarkov-Guide

Tarkov-Guide 是一款供个人非商业使用的《逃离塔科夫》PvE 中文副屏工具，适用于 Windows x64。地图、任务手册、物品报价、弹药和护甲资料均可离线查询，无需账号或单独安装 Node.js。默认仅在点击「更新报价」「更新资料」「检查更新」时联网。也可在设置中开启「启动时自动检查更新任务资料」。

## 开始使用

1. 从 [CertainBy/Tarkov-Guide 的 GitHub Releases](https://github.com/CertainBy/Tarkov-Guide/releases) 下载便携包 `Tarkov-Guide-Portable-x.y.z-x64.zip`，完整解压到可写目录，双击 `Tarkov-Guide.exe` 启动。
2. **副屏窗口辅助体验**：
   - 深色原生标题栏 + 隐藏顶部菜单栏，完整保留 Windows 11 贴边分屏与多屏拖拽，自动记忆多屏位置与大小（副屏断开后启动会自动拉回主屏可见区域）。
   - 顶栏右侧「图钉」按钮可随时切换**窗口置顶**（默认关闭，状态自动记忆）。
   - 默认按 `Alt+M` 切换**隐藏 / 唤出**窗口（使用系统标准 `RegisterHotKey` API，不注入、不读取游戏进程），可在设置页关闭或自定义组合键。
   - 点右上角 `×` 默认直接退出；在设置页开启「关闭窗口时最小化到系统托盘」后，关闭窗口会隐藏到系统托盘（托盘左键切换显隐，右键可快速置顶或退出）。
3. 点击地图名切换地图，选「撤离点」按 PMC 或 Scav 查看位置和条件。进图后请用本局撤离清单核对。
4. 在「选择地标定位」中可直接点选核心地标，或在顶部搜索框按中英文检索全图建筑、商铺与街道。滚轮缩放可逐步展开次级建筑与街道名，多层地图的室内房间/商铺会随当前楼层切换。左上角可切换楼层和图层。北针随底图旋转。
5. 进 PvE 战局后按塔科夫的「截图」键。坐标与视角四元数写在游戏截图的文件名里。向导在地图左下角显示 X、Y、Z 与面朝方位，蓝点加外伸方向尖角指向拍照时的真实朝向；手选地标或不含朝向的坐标则显示无方向脉冲圆点。连续截图会自动画出最近 10 个点的淡化移动轨迹，多层地图可按高度 Y 自动切层；三项联动均可在「截图定位」弹窗里开关。
6. 在「任务手册」选择任务，点「固定到本局」。有坐标的目标可直接在地图上查看。按需手记数量、笔记与交付状态。随机日常和剧情分支可自建。
   任务点位默认仅显示任务坐标，内置索引不含占位示意图；仅在导入真实游戏/Wiki 实景图后才显示图片，仅有地图圈的点位继续保持纯地图坐标。详情页会显示 Wiki 攻略与所需钥匙，地图气泡可打开已导入点位的实景图。
7. 在「物品价值」搜中文名、英文名或缩写，查看商人回收价、跳蚤报价和每格价值。
8. 在「弹药与护甲」按口径、穿透或防护部位查找装备。点「设为对照」，再选另一件并排比较。
9. 在右上角设置中定期导出 JSON 进度备份。旧网页版导出的第 1 版（`format: 1`）备份仍可导入，已停用的字段会自动清理。导入会替换当前进度，请先导出备份。

窄屏下「物品价值」和「弹药与护甲」简写为「估价」和「装备」。点结果查看详情，点左上角箭头返回，按 Esc 回到地图。

## Windows SmartScreen 首次运行说明

本应用未购买商业代码签名证书。首次运行 `Tarkov-Guide.exe` 时，Windows Defender SmartScreen 可能会提示「Windows 已保护你的电脑」。点击「更多信息」，确认文件来自 [CertainBy/Tarkov-Guide 发布页](https://github.com/CertainBy/Tarkov-Guide/releases) 且来源可信后，再选择「仍要运行」。

## 本地数据目录与存档

程序优先使用 `Tarkov-Guide.exe` 同级的 `data\` 目录。如果该目录不可写，会自动改用 `%APPDATA%\Tarkov-Guide\`。升级便携版时，请保留原来的 `data\` 目录。

首次启动时，如果目标数据目录还没有 `state.json`，程序会从 `%APPDATA%\TarkovPvEGuide\` 自动复制下列文件，跳过目标目录已有的同名文件，并清理存档中已停用的字段。旧目录原样保留，作为备份。通过 `TARKOV_GUIDE_DATA_DIR` 指定数据目录时会跳过自动迁移。

- `state.json` 保存任务进度、笔记、自建任务、固定任务和地图偏好。程序采用原子写入，发现损坏的存档时会将其改名为 `state.json.corrupt-<时间戳>` 以便恢复。
- `window.json`：本机多屏窗口几何、置顶、托盘、快捷键以及任务同步/资料更新偏好（不写入进度备份）。
- `screenshots.txt`：自定义截图文件夹配置（不写入进度备份）。
- `prices.json`：自动或手动刷新后的 PvE 报价缓存。
- `icons\`：按需从 Tarkov.dev CDN 懒加载并校验后缓存的物品缩略图（`<id>.webp`）。
- `tasks.json`：手动或按需刷新后的 Tarkov.dev PvE 任务与任务物品缓存（不写入进度备份，可在设置中一键恢复内置资料）。
- `task-guides\`：本地任务实景图索引与可选覆盖图片。默认内置索引不含占位假图。可用 `npm run guide:import` 导入真实图片，或将同名索引/图片放入此目录本地覆写，缺失的覆写图片会回退到内置版本。

任务点位实景图支持本地 WebP 图片，并预留了 Tarkov Wiki 在线直连加载能力（仅允许 `https://static.wikia.nocookie.net`，使用 `no-referrer`，缩略图 480px / 灯箱 1280px 及原图降级重试）。由于 Wiki 图片 CDN 在 Electron 子资源请求中可能触发 Cloudflare 拦截，在线实景图偏好 `onlineTaskGuides` 默认关闭且设置开关暂时隐藏；`data/task-guides/` 中的本地实景图索引与 WebP 始终优先且离线可用，实景图会内嵌在对应任务目标下，目标完成后默认折叠，点击可打开全屏灯箱。

在「设置」中可查看当前实际数据目录并点击 **「打开数据文件夹」**，也可查看当前版本号并手动点击 **「检查更新」**（不静默联网，仅点击时查询 `CertainBy/Tarkov-Guide` GitHub Releases 并在有新版时通过默认浏览器打开下载页）。

## 截图定位

点击地图左下角的「截图定位」。有蓝点时，这个按钮显示「截图位置」或「手选位置」。也可点右上角齿轮，选择「截图文件夹与定位设置」。向导实时监听截图文件夹与游戏日志变化（截图落盘后立即刷新定位，无需等待 5 秒），同时保留每 5 秒兜底检查，定位窗口开着也会更新。

### 选择截图文件夹

1. 点「选择文件夹」，在 Windows 窗口里选中游戏保存截图的文件夹并确定。也可以点「输入路径」，粘贴文件夹的完整路径，按回车或点「保存」。
2. 新目录会立即生效，重启后仍然保留。选错目录时可以重新选择，或点「恢复默认」移除自定义目录。取消、路径无效或保存失败会保留原设置。
3. 向导同时检查自定义目录和游戏默认目录，选取时间最新且符合本局条件的坐标。列表中的「已选」和「默认」分别标出两类目录。选到相同路径时只显示一行。更改目录不会移动、改名或删除截图。

### 检查定位状态

- **文件名无坐标**。普通 ShareX、Steam 或系统截图通常只有程序名、时间或编号。若 Print Screen 触发了其他截图工具，请在塔科夫「设置 → 控制 → 截图」绑定一个空闲键，保存后在战局中按一次。
- **尚未创建**。游戏首次成功截图后一般会在系统「文档」下生成 `Escape from Tarkov\Screenshots`。向导会继续检查，无需手动建目录或移动图片。
- **有坐标文件**。确认本局是 PvE、日志已连接、当前地图正确，截图时间晚于本局开始。历史文件不会直接触发定位。没有本局日志时，可先切换到正确地图，粘贴游戏截图原文件名，按回车定位。

例如 `2026-09-04[18-33]_7.86, 38.06, -27.57_-0.03307, -0.13322, 0.00384, -0.99053_21.87 (0).png` 的第一组三个数字是位置坐标（X、Y、Z），第二组四个数字是视角四元数（用于换算面朝方向与方位角）。可以直接粘贴整段文件名，也可以只输入 `7.86, 38.06, -27.57`（无朝向时显示脉冲圆点）。在「截图定位」弹窗内可随时开关「显示截图朝向与方位」「显示连续截图移动轨迹」和「按截图高度自动切换楼层」。没有坐标时可以选择地标或按建筑名搜索定位。

## 物品价值

- 本次收录 5,462 件 PvE 物品。支持「显卡」「GPU」「Graphics card」等搜法，可按回收价、跳蚤低价或每格价值排序。
- 金额以卢布显示。商人回收取 `sellToTrader` 中折算成卢布后的最高值，外币会注明原价。每格参考取商人回收价与跳蚤最近低价中较高者，除以单件基础宽 × 高，四舍五入。跳蚤低价缺失时才用 24 小时均价。未扣跳蚤手续费，未计堆叠、改装、剩余耐久和个人解锁条件。
- 顶部时间是整批 PvE 数据的最新扫描时间，详情显示所选物品的扫描时间，均为本机时间。禁售、无报价和过期分开标注。扫描时间不明或距今满 24 小时的跳蚤报价只供核对，不参与每格估值。没有可用报价时不会按零价处理。
- 桌面端默认开启**自动更新 PvE 物品报价**：启动时异步刷新一次（不阻塞启动），之后每 2 小时定时刷新并在系统休眠唤醒到期后补刷，也可在「同步与设置」中随时关闭或手动点击「更新报价」。同一分钟内重复手动点击会复用最近一次成功结果。成功后将精简报价缓存在数据目录的 `prices.json` 并即时推送到界面，失败时保留上次可用缓存并展示缓存时间与错误原因。首次离线使用随附的 `web/prices.json`。报价不写进进度备份。
- 常用物资与装备缩略图随应用内置；其余物品在浏览列表或详情时按需由主进程从 Tarkov.dev CDN 懒加载（严格 ID 白名单、WEBP 魔数校验、最大并发 4、404 负缓存，不放宽渲染进程 CSP），缓存到本地 `data/icons/<id>.webp`，离线或加载失败时显示统一占位图标。
- 物品有弹药或护甲数据时，可点「查看装备参数」进入详情，再返回原查询。

## 弹药与护甲

- 弹药表收录 200 种有弹道属性的弹药。可组合搜索中英文名、口径和型号，筛选最低穿透、最低单丸伤害和弹丸数。霰弹按单丸伤害 × 弹丸数显示。穿透数值不能直接当作击穿概率。
- 护甲表收录 343 件有防护数据的防弹衣、装甲胸挂、头部防护、插板、护甲附件和护目镜。可按类别、资料等级、部位和材质筛选。资料等级、总耐久与材质是物品汇总数据。分部位查「固定防护」，点插板槽查看兼容插板。空槽不提供插板防护，请按实际装配核对。
- 「设为对照」会在本次窗口内保留所选装备，改变搜索或筛选条件后仍能比较。切换弹药和护甲、清空筛选或关闭窗口会清除对照。

## 能力与限制

- 覆盖 13 张独立地图、144 条按角色区分的撤离记录和 502 项 PvE 任务。数字为本次数据快照。夜间工厂、中心区 21+ 和特殊实验室共用基础图。码头单列剧情撤离船方向。破冰船分 16 层，水平坐标为估算。
- 室内外、上下层、门锁和墙体可能重叠。危险区标注可能不全。请按游戏内角色、清单、开关、费用和倒计时确认出口。图标挤在一起时可放大，或从撤离点列表按名称查找。
- 启动时读取历史并实时监听本机游戏日志与截图目录变化（保留每 5 秒兜底检查）。根据 application 日志的 Session mode 时间线过滤 PvE，在 push-notifications 里识别任务接取、失败和完成。未知模式会跳过。只保留每种重复任务模板的最近状态。在「任务手册」和「同步与设置」可切换任务进度自动/手动刷新（手动模式下启动同步一次、运行中点按钮同步，且不影响战局切图和截图即时定位），也可按需从 Tarkov.dev 热更新任务资料库或恢复内置资料。日志可能不完整，无法从中恢复所有已交物品、击杀数量或故事分支。
- 新记录按时间覆盖旧状态。手动修改后，仅较新的游戏事件会改变该状态。本机若有多个 PvE 账号或不同档期，历史可能混在一起。可先导出，再选择「从新档开始记录」。该操作只重置向导内的本地记录，不改游戏。
- 自动定位要求最近一小时内的 PvE 战局、正确地图和本局开始后的游戏截图。向导从日志的 `Location` 或 `[Transit]` 的 `Locations` 识别地图。只有场景预加载记录时，会等到 `GameStarted` 再匹配地图。新会话不会沿用上一局地图。截图只读取名称与文件时间，支持解析四元数朝向、保留本局最近 10 个截图点轨迹并依据高度区间自动切换楼层（复杂叠层区域仍建议自行核对）。没有新截图时可粘贴文件名或手选/搜索地标。启动页上的历史日志标识不代表正在游戏里。
- 桌面端彻底移除了本地 HTTP/TCP 端口监听，通过自定义安全协议（`app://guide/`）与最小化受控 Electron IPC 通信；只读本机日志和截图文件名，不注入或读取游戏进程，默认不静默联网（开启任务资料自动更新除外），不上传日志、截图或任务存档。备份不含原始游戏日志。

## 本机开发、测试与打包

面向开发者的源码运行、测试与打包需要 Node.js 22.12 或更高版本（打包后的桌面 App 对玩家无 Node.js 要求）：

```powershell
npm install
npm start            # 启动 Electron 桌面端开发预览
npm test             # 运行全部纯 Node 单元测试
npm run test:e2e     # 运行 6 套 Playwright 驱动真实 Electron 的端到端测试
npm run guide:validate # 检查攻略索引、任务链接、钥匙和 WebP 图片
npm run guide:import -- --input .\shot.png --task-id <任务ID> --id <攻略ID> --title <标题> --summary <说明>
npm run icons        # 从 web/logo.svg 重新生成 build/icon.ico 与 build/tray.ico
npm run dist         # 生成 Windows x64 便携 ZIP（输出到 dist/）
```

程序默认从 Windows 卸载注册表定位游戏目录，并读取系统「文档」下 Escape from Tarkov 的 Screenshots 文件夹。自定义截图目录保存在数据目录的 `screenshots.txt`，不随任务备份导出。应用内选择目录后立即生效。手工编辑该文件时，只写一个完整路径，保存后重启应用。向导检查截图根目录及 ShareX 的 `YYYY-MM` 月份子目录。该设置只影响向导的读取位置，不改变游戏或 ShareX 的按键、命名及保存位置。

临时指定日志、截图或数据目录时，在当前 PowerShell 会话设置环境变量再启动。设置 `EFT_SHOTS` 后仅检查指定目录及其月份子目录，此时界面切换目录只对本次运行生效，「恢复默认」会恢复到环境变量指定的目录。

```powershell
$env:EFT_LOGS = 'D:\Games\EscapeTarkov\Logs'
$env:EFT_SHOTS = 'D:\Documents\Escape from Tarkov\Screenshots'
$env:TARKOV_GUIDE_DATA_DIR = 'D:\Temp\TarkovGuideData'
npm start
```

维护资料时可用 Python、requests 与 Pillow 依次运行 `scripts/fetch.py`、`scripts/tiles.py`、`scripts/catalog.py` 和 `scripts/item_icons.py`。数据来自社区，刷新后须复核撤离点顺序、分层、条件与物品要求。不要把玩家日志或备份提交到仓库。

新增任务实景图时，使用 `npm run guide:import -- --input <截图> --task-id <24位任务ID> --goal-id <24位目标ID> --map <地图键> --id <攻略ID> --title <标题> --summary <说明>`。导入器会压缩为 WebP 并更新 `web/task-guides/index.json`；多点位可用 `--batch <JSON文件>`。发布或打包前运行 `npm run guide:validate`，检查链接、钥匙引用、锚点、图片格式、体积与孤儿文件。没有导入真实实景图时，地图标记仍按纯坐标显示。

仅更新物品、商人和装备资料时，在项目根目录运行以下命令。完整构建的 `scripts/catalog.py` 也会调用同一份 `scripts/reference.mjs`。重启桌面应用即可加载新资料。

```powershell
python scripts/fetch.py --reference
node scripts/reference.mjs
python scripts/item_icons.py
npm test
```

## 资料与授权

- [Tarkov.dev 的 PvE 物品数据](https://json.tarkov.dev/pve/items)提供交易报价和装备属性。[中文物品名](https://json.tarkov.dev/pve/items_zh)和[商人资料](https://json.tarkov.dev/pve/traders)来自同一服务。常用物资和装备缩略图来自 [Tarkov.dev](https://tarkov.dev/items) 图片服务。无缩略图时使用通用图标。

- [Tarkov.dev 地图数据](https://json.tarkov.dev/pve/maps)和[任务数据](https://json.tarkov.dev/pve/tasks)提供中文名称、坐标、任务目标与角色分类。[Tarkov.dev 地图配置](https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json)用于坐标换算和楼层。见[项目许可](web/tarkov-dev.txt)。
- [Shebuka 与社区 SVG 地图项目](https://github.com/the-hideout/tarkov-dev-svg-maps)提供十张 SVG 底图。中文标记、转向、配色及分层显示有调整。地图与其衍生内容遵循 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。实验室和迷宫图块来自 [Tarkov.dev](https://tarkov.dev/maps)，破冰船图块由 [TarkovBOT.eu](https://tarkovbot.eu/) 提供，通过 Tarkov.dev 图块服务拼接。请尊重各作者权利。
- [GGRecon 中心区攻略](https://www.ggrecon.com/guides/escape-from-tarkov-ground-zero-map-walkthrough/)提供中心区题图和地标参考，游戏画面归 Battlestate Games 所有。图标使用 [Lucide](web/lucide.txt)。
- 记录方式参考 [TarkovMonitor](https://github.com/the-hideout/TarkovMonitor) 和 [TarkovTracker](https://tarkovtracker.org/)。交互参考[中文任务地图](https://tarkovtaskmap.github.io/zh/)，截图格式参考[坐标解析示例](https://blog.devkey.jp/en/posts/escape-from-tarkov-screenshot-location/)。
- 出口条件参考 [Tarkov.help](https://tarkov.help/en/map/ground-zero)、[工厂](https://wikiwiki.jp/eft/FACTORY)、[储备站](https://thetarkovhandbook.com/Reserve.html)、[迷宫](https://wikiwiki.jp/eft/THE%20LABYRINTH)、[码头](https://tarkov.help/en/article/guide-terminal)和[破冰船](https://tarkov.help/en/map/icebreaker/extractions/extraction-via-helicopter)等社区资料。
