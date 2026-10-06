# e5dtreePan · 项目记忆

个人云剪切板 + 文件暂存（单二进制 Go 服务 + 原生 HTML/CSS/JS 前端，无构建步骤）。

## 目录结构
- `main.go`：全部后端（SQLite 存储、会话、剪切板 API、分片上传 API、静态资源内嵌）。
- `diskfree_linux.go` / `diskfree_other.go`：磁盘剩余空间。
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
- 样式注意：`final-overrides.css` 有 `body, body * { font-size: 14px !important; }`，新增元素若要自定义字号必须同样用 `!important`。

## 已完成功能（近期）
- 云剪切板：保存（Ctrl/Cmd+S）、复制全部、清空、底部手柄拖拽调高度（高度记忆）。
- 文件暂存：多文件选择 + **拖拽装载**（文件暂存页激活时整页任意位置可放下：遮罩提示「松手即装载」+ 视口虚线边框；拖入文件夹/超 2 GB 文件会跳过并提示；其他页面拖入只阻止浏览器打开文件并提示切页；拖出窗口/失焦/切页会复位遮罩）。
- 已移除云剪切板页的引言卡片（`.quote-plate` / `.instrument-stack` 及其死样式已清理）。

## 注意事项
- 本机未安装 Go，无法本地 `go build`/`go test`；前端改动请用 `node --check web/app.js` + 浏览器实测。
- 本机 Chrome 为 Chrome++ 便携版（`D:\Chrome\App`），会忽略 `--headless` 等参数并可能路由到正在使用的浏览器会话，**不要**用它做无头自动化测试。
- 浏览器实测清单（拖拽相关）：单文件 / 多文件 / 文件+目录混合 / 纯目录 / 拖到顶栏与空白处也能装载 / 拖出窗口四边遮罩均复位 / 面板内子元素间移动不闪烁 / 非文件页拖入不导航且有提示 / 重复拖入同一文件不并发 / 再次选择同一文件仍触发 change / 真实后端（非 demo）断点续传与下载校验。
