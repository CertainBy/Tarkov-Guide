# GitHub Issues

使用 `gh` 在 `CertainBy/Tarkov-Guide` 管理需求和工单。每次会话首次建单前，先运行
`gh repo view --json nameWithOwner` 核对目标仓库，不一致则先向用户确认。

## 常用操作

- 发布需求或工单时，运行 `gh issue create --title "<标题>" --body "<正文>"`。多行正文可用 `--body-file <文件>`。
- 读取工单时，运行 `gh issue view <编号> --json number,title,body,labels,comments`。
- 列出未关闭的工单时，运行 `gh issue list --state open`。按需添加 `--label "<标签>"`。
- 添加或移除标签时，使用 `gh issue edit <编号> --add-label "<标签>"` 或 `--remove-label "<标签>"`。
- 关闭前先运行 `gh issue comment <编号> --body "<原因>"` 说明原因，再执行 `gh issue close <编号>`。

## 子工单与依赖

- 创建子工单时加 `--parent <父编号>`。关联已有工单时，运行 `gh issue edit <父编号> --add-sub-issue <子编号>`。
- 创建时用 `--blocked-by <编号列表>` 声明前置工单。已有工单用 `gh issue edit <编号> --add-blocked-by <前置编号>`。
- 用 `gh api repos/CertainBy/Tarkov-Guide/issues/<编号> --jq .issue_dependencies_summary.blocked_by` 查询未关闭的前置工单数。全部关闭后才可开始。
- 若无法使用原生关联，在子工单正文开头写 `Part of #<父编号>` 或 `Blocked by: #<编号>, #<编号>`，并手动核对依赖状态。

## Pull requests as a triage surface

**PRs as a request surface: no.**

默认不把外部 PR 纳入需求分诊。若改为 `yes`，用 `gh pr` 读取正文、评论和差异，并沿用工单标签。
GitHub 的 PR 和工单共用编号。类型不明时，先用 `gh pr view <编号>` 核实。

## Wayfinding operations

- `/wayfinder` 用带 `wayfinder:map` 标签的工单记录 Notes、Decisions-so-far 和 Fog。
- 每个问题建一个子工单，标记 `wayfinder:research`、`wayfinder:prototype`、`wayfinder:grilling` 或 `wayfinder:task`。无法关联时，在主工单中维护任务清单。
- 按主工单顺序选择首个未关闭、无人认领且无阻塞的子工单。开始前用 `gh issue edit <编号> --add-assignee @me` 认领。
- 解决后在子工单评论中写下答案并关闭工单，再将摘要和链接补到主工单的 Decisions-so-far。
