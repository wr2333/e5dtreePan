# e5dtreePan · 项目记忆

个人云剪切板 + 文件暂存（单二进制 Go 服务 + 原生 HTML/CSS/JS 前端，无构建步骤）。

## 目录结构
- `main.go`：全部后端（SQLite 存储、会话、剪切板 API、分片上传 API、静态资源内嵌）。
- `diskfree_linux.go` / `diskfree_other.go`：磁盘剩余空间 `diskFreeImpl`（`Bavail * Bsize`）与总容量 `diskTotalImpl`（`Blocks * Bsize`），非 Linux 均返回 -1。
- `web/index.html`：单页应用（登录 / 云剪切板 / 文件暂存 / 用户管理四个视图）。
- `web/app.js`：全部前端逻辑（无框架，单文件，函数式 + DOM 直操作）。
- `web/style.css`：主样式（压缩行格式，一行一条规则块）；`layout-overrides.css`、`mobile-overrides.css`、`final-overrides.css` 按顺序后加载覆盖。
- `deploy/`、`.github/workflows/`：部署脚本与 Linux 构建工作流（push main 触发）。
- `data/`（gitignore）：运行时数据目录。

## 关键约定
- 后端上限：`maxUpload = 2 GiB`，`chunkSize = 4 MiB`，`pageSize = 20`；前端 `MAX_UPLOAD_BYTES` 必须与其保持一致。
- `uploadInit` 拒绝文件名含 `/`、`\`、NUL，或超过 512 字节；因此前端不支持拖入文件夹（仅跳过并提示）。
- 前端所有文件上传都走分片接口：`/api/files/upload/init` → `chunk` → `complete`；中断任务记录在 `localStorage`（key = `e5dtreepan-upload-<name>-<size>-<lastModified>`），刷新后由 `resumePendingUploads()` 恢复。
- 会话/接口失败时若无后端（例如纯静态托管），前端自动降级为 demo 模式（localStorage）。
- 云剪切板高度：最小 `550px`、**上不封顶**（CSS `min-height:550px;max-height:none` + JS `CLIPBOARD_MIN_HEIGHT = 550`），改小/改大要两边同步。
- 用户管理只有一张卡片、一个表单：`PUT /api/user` 传 `{username, new_password}`；`new_password` 为空=只改用户名（保留会话），非空=换密 + 删全部会话（强制重新登录）。旧接口 `PUT /api/user/password` 仍在但前端不用。
- 文件列表固定四列「档案名称 / 大小 / 入库时间 / 操作」：`files` 表**没有** status 字段（旧前端假「已归档」、详情弹窗与「i」按钮已删）。
- 样式注意：`final-overrides.css` 有 `body, body * { font-size: 14px !important; }`，新增元素若要自定义字号必须同样用 `!important`。

## 已完成功能（近期）
- 云剪切板：保存（Ctrl/Cmd+S）、复制全部、清空、底部手柄拖拽调高度（高度记忆，最小 550px、无上限）。
- 云剪切板头部单行：标题即计数「当前记录(0/1,000,000)」+ 状态提示（`#clipboard-status`，≤560px 改用 toast）+ 右对齐三按钮；「MEMO / 01」标签、底部栏「仅限本人访问…」（`.panel-foot`）已删。
- 顶栏压缩（PC 约 71px → **47px**，手机 42px），底栏 `.statusbar` 整体删除（toast / 上传管理器改 `bottom:25px`）；手机顶栏强制单行：≤560px 导航 11px，≤380px 隐图标再缩头部按钮。
- 资料档案抬头压成单行（PC 高 67px）：只留「资料档案 + 件数」「可用空间 + 使用率进度条」「装载文件」；`已使用 x/y`、`磁盘监控中`、`或将文件拖入本页`、eyebrow/muted 文案已删；进度条由后端 `total_bytes` 真实计算。
- 用户管理：用户名与密码合并为一张卡片（新用户名 / 新密码 / 确认密码 + 保存修改），不校验旧密码，删掉「私人工坊管理员」文字。
- 文件暂存：多文件选择 + **拖拽装载**（文件暂存页激活时整页任意位置可放下：遮罩提示「松手即装载」+ 视口虚线边框；拖入文件夹/超 2 GB 文件会跳过并提示；其他页面拖入只阻止浏览器打开文件并提示切页；拖出窗口/失焦/切页会复位遮罩）。
- 已移除云剪切板页的引言卡片（`.quote-plate` / `.instrument-stack`）；已清理死样式：`.panel-foot`、`.statusbar`、`.table-note`、`.file-state`、`.file-details-dialog`、`.tiny-icon`、`.upload-hint`、`[data-icon=lock/key/shield/activity]`。

## 注意事项
- 构建产物可对账：CI 每次会生成 `dist/e5dtreePan.sha256` 与 `e5dtreePan-linux-amd64.tar.gz.sha256`，并把两个校验值写进 Actions 运行摘要（Summary）后随产物上传。
- 下载的二进制若被 Chrome 报“危险文件”，优先考虑“无签名 + 新哈希无下载信誉 / 增强型安全浏览多引擎误报”而不是病毒；验证方式：读二进制里 Go 的构建信息（`vcs.revision`、`vcs.modified=false`、`dep … h1:` 与 `go.sum` 逐条对比）、比对内嵌 `web/*` 资源与仓库字节是否一致、检查节表末尾是否有追加数据。（执行过：commit bc44c3c 的产物经验证为原样构建，无追加数据、依赖与资源全合；注意本地 `web/index.html` 是 CRLF，CI 检出为 LF，比对时需去 `\r`。）
- 本机未安装 Go，无法本地 `go build`/`go test`；前端改动请用 `node --check web/app.js` + 浏览器实测。修改 workflow YAML 时可用“提取 run 块 + `bash -n`”代替 YAML 解析器做回归。
- 本机可用 MS Edge 无头做渲染验证：`"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu --user-data-dir=<E盘临时目录> --virtual-time-budget=15000 --dump-dom URL`，配 `python -m http.server 8765 --directory .`。
  - **坑**：Edge 无头下 `--window-size` 不决定布局视口（实测 390x780 窗口得到 `innerWidth=492`，截图再按 390 裁切，会误判“被切/溢出”）。测断点要在页面里放**固定宽度的 iframe**（视口 = iframe 宽），必要时 `transform:scale()` 放大看细节。
  - 断言模式：scratch 页注入 `iframe.contentDocument` 读 `getBoundingClientRect()` 并写进 `<pre>`，再用 `--dump-dom` 抓取（本轮用它跑过 26 项断言，全 PASS）。
- 本机 Chrome 为 Chrome++ 便携版（`D:\Chrome\App`），会忽略 `--headless` 等参数并可能路由到正在使用的浏览器会话，**不要**用它做无头自动化测试。
- 浏览器实测清单（拖拽相关）：单文件 / 多文件 / 文件+目录混合 / 纯目录 / 拖到顶栏与空白处也能装载 / 拖出窗口四边遮罩均复位 / 面板内子元素间移动不闪烁 / 非文件页拖入不导航且有提示 / 重复拖入同一文件不并发 / 再次选择同一文件仍触发 change / 真实后端（非 demo）断点续传与下载校验。
