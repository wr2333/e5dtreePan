# 简易文件暂存程序 — 设计文档

> 本文档为开发目标与参考，所有实现以此为准；如有需求变更，请先更新本文档。

## 1. 项目概述

一个自用的、部署在 1C1G Debian 12 服务器上的简易网页文件暂存工具，由 nginx 反向代理对外提供服务。核心目标：**资源占用尽可能小**，同时提供「云剪切板」「文件暂存」「用户管理」三大功能，支持手机与电脑浏览器访问。

### 1.1 部署环境约束

| 项目 | 说明 |
|------|------|
| 服务器 | 1 核 CPU / 1 GB 内存 |
| 系统 | Debian 12 |
| 反向代理 | nginx（负责 TLS 终结、静态资源转发） |
| 共存服务 | 服务器上还运行其他服务，本程序须让出资源 |

**本地前端预览**

前端是无构建依赖的静态页面。Windows 开发机上从项目根目录执行：

```powershell
python -m http.server 4001 --directory E:/vibe/e5dtreePan
```

然后访问：`http://127.0.0.1:4001/`。根目录的 `index.html` 会自动跳转到前端页面 `web/index.html`。

> 也可以直接将静态根目录指定为 `web` 文件夹：`python -m http.server 4001 --directory E:/vibe/e5dtreePan/web`。

**资源预算（硬性目标）**

| 指标 | 目标值 |
|------|--------|
| 常驻内存（RSS） | < 30 MB（不含上传时的流式缓冲） |
| 空闲 CPU | ≈ 0%（事件驱动 + 无后台轮询） |
| 磁盘占用（程序本体） | 单二进制 < 20 MB，无运行时依赖 |

---

## 2. 需求摘要

1. 低资源占用，适合 1C1G 环境，nginx 反代。
2. 网页端服务，自适应手机 / 电脑浏览器。
3. 使用前必须登录；登录成功后记住状态，**7 天**内免登录。
4. 登录后顶栏有「云剪切板」「文件暂存」「用户管理」三个页签，**初始默认显示「云剪切板」**。
5. 云剪切板：文本输入框 + 顶部「保存」「复制全部」「清空」三个图标按钮；输入框高度可由底部手柄**拖拽自定义拉伸**（并记住上次高度）。
6. 文件暂存：
   - 上传并保存任意类型文件；
   - 记录文件名、文件大小、上传时间等多项元信息；
   - **支持断点续传（上传与下载）**；
   - 文件列表分页展示，**每页 20 条**；
   - 显示 VPS 剩余存储空间作为「可用空间」；
   - 支持下载、删除；删除为**完全删除**（物理移除磁盘文件）；
   - **不支持**预览与在线修改。
7. 用户管理：可修改用户名与密码；初始默认 `admin` / `admin`，**且只有一个用户**。

---

## 3. 技术选型

| 层次 | 选型 | 理由 |
|------|------|------|
| 后端语言 | **Go 1.22+** | 编译为单二进制，内存占用低、并发强、交叉编译方便、无运行时 |
| HTTP 框架 | **标准库 `net/http`** | 避免引入框架依赖，减少体积与开销 |
| 数据库 | **SQLite**（驱动 `modernc.org/sqlite`，纯 Go，免 CGO） | 嵌入式、零进程、零运维，单用户场景完全够用，便于交叉编译 |
| 文件存储 | **本地磁盘目录** | 直接落盘，零额外组件 |
| 密码哈希 | `golang.org/x/crypto/bcrypt` | 成熟可靠，成本参数可调 |
| 前端 | **原生 HTML + CSS + 少量原生 JS**，无构建步骤 | 无 npm/打包产物，体积最小；响应式布局适配两端 |
| 前端字体 | 英文使用本地 EB Garamond WOFF2；中文优先使用微软雅黑 | 无 CDN 依赖；内嵌字体资源约 44 KB，不支持微软雅黑的系统回退到系统无衬线字体 |
| 前端图标 | 内联 SVG + 128×128 PNG favicon | 无外部图标依赖，离线可用 |
| 会话 | 服务端签发的随机 Token + `HttpOnly` Cookie | 见 §5.1 |

> 依赖最小化原则：后端除 SQLite 驱动与 bcrypt 外尽量只用标准库；前端不引入任何框架与 CDN，保证完全离线可用。

---

## 4. 系统架构

```
┌─────────────┐      HTTPS        ┌──────────┐   HTTP(127.0.0.1:4001)   ┌─────────────────┐
│  浏览器      │ ─────────────────▶│  nginx   │ ────────────────────────▶│  本程序 (Go)     │
│ 手机 / 电脑  │ ◀─────────────────│  (TLS)   │ ◀────────────────────────│  :4001          │
└─────────────┘                   └──────────┘                          └────────┬────────┘
                                                                                 │
                                                              ┌──────────────────┼──────────────────┐
                                                              ▼                  ▼                  ▼
                                                       ┌──────────┐       ┌──────────────┐   ┌──────────────┐
                                                       │ SQLite   │       │ 文件存储目录  │   │ 会话/令牌     │
                                                       │ app.db   │       │ ./data/files │   │ (SQLite)     │
                                                       └──────────┘       └──────────────┘   └──────────────┘
```

- nginx 只做 TLS 终结与反向代理，可同时代理其他服务；本程序仅监听 `127.0.0.1`。
- 程序为**单进程、单二进制**，无后台常驻 goroutine 轮询（可用空间等按需即时计算）。

---

## 5. 功能详细设计

### 5.1 登录与会话

- 默认凭据：用户名 `admin`，密码 `admin`。
- 首次启动时，若用户表为空则自动创建该默认用户（密码以 bcrypt 哈希存储）。
- 登录流程：
  1. 前端 `POST /api/login` 提交用户名 + 密码；
  2. 校验通过后，服务端生成 32 字节随机 Token（`crypto/rand`），哈希后存入 `sessions` 表，设置过期时间为 **当前时间 + 7 天**；
  3. 服务端下发 `Set-Cookie`：`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`。
- 会话校验：每次请求从 Cookie 取 Token，查库比对哈希与过期时间；未通过返回 `401`，前端跳转登录页。
- 登出：`POST /api/logout`，删除服务端会话并清除 Cookie。
- 滑动过期：**不实现**，严格按 7 天绝对过期（符合需求「7 天后才需要重新登录」）。
- 安全要点：Token 只存哈希（防数据库泄露被直接复用）；修改密码后使该用户所有会话失效（见 §5.4）。

### 5.2 云剪切板

- 全局**仅一条**剪贴板内容（单用户场景，无需多份）。
- 数据结构：`content`（TEXT，可存多行文本，上限如 1 MB）+ `updated_at`。
- 操作：
  - **保存**：`POST /api/clipboard`，整体覆盖式保存；成功后前端提示；桌面端在云剪切板页可用 `Ctrl+S`（macOS 为 `Command+S`）保存并阻止浏览器“保存网页”。
  - **加载**：进入页签或刷新时 `GET /api/clipboard` 拉取当前内容填入文本框。
  - **复制全部**：前端调用 `navigator.clipboard.writeText()` 将文本框内容写入系统剪贴板（HTTP 环境下浏览器可能禁用剪贴板 API，故文本框内容本身保持可手动全选复制，作为兜底）。
  - **清空**：二次确认后置内容为空（`content = ""` 并更新 `updated_at`）。
  - **调整高度**：文本框可通过底部拖拽手柄（鼠标 / 触摸）自定义拉伸，桌面端同时保留右下角原生拉伸；高度记忆在浏览器 `localStorage`（双击手柄恢复默认），默认高度桌面端 420px、窄屏 56vh，最小 150px、最大 85vh。
- 不实现自动保存/版本历史（保持简单）。

### 5.3 文件暂存

#### 5.3.1 元信息

每个文件记录以下字段（「多项信息」）：

| 字段 | 说明 |
|------|------|
| id | 主键（自增） |
| uuid | 存储用唯一标识（磁盘文件名） |
| name | 原始文件名（展示与下载时使用） |
| size | 文件大小（字节） |
| sha256 | 内容哈希（上传完成后计算，用于校验与去重参考） |
| mime_type | 上传时客户端声明的 Content-Type（仅作参考，不信任） |
| created_at | 上传完成时间 |
| updated_at | 元信息更新时间 |

#### 5.3.2 上传（支持断点续传）

采用**分片上传**方案，前端切片、服务端顺序落盘：

1. `POST /api/files/upload/init`：前端上报文件名、总大小、总分片数；服务端创建上传任务，返回 `upload_id` 与「已上传分片索引列表」（用于断点续传时跳过已完成分片）。
2. `POST /api/files/upload/chunk`：携带 `upload_id` + `chunk_index` + 分片数据（如每片 4 MB）。服务端校验片索引范围，以流式方式写入临时目录 `data/tmp/<upload_id>/<chunk_index>`，**不整片读入内存**。对重复到达的已存在分片返回成功（幂等）。
3. `POST /api/files/upload/complete`：服务端校验全部片齐全后，按序流式拼接为最终文件（写入 `data/files/<uuid>`），计算 sha256、写入元数据表，清理临时目录。
4. 前端可随时调用 `init` 查询已上传分片以续传（浏览器刷新、网络中断后恢复）。

分片大小：**4 MB**（前端可配置），平衡请求次数与单请求内存。

**上传限制**：
- 单文件大小上限：默认 **2 GB**（配置项 `max_upload_size`）。
- 并发上传任务上限：默认 1（单用户，可配置）。
- 临时目录容量：上传中的分片占用 `data/tmp`，任务完成/超时后清理；启动时清理遗留临时目录。

**内存控制**：`io.Copy` 流式写盘；`http.MaxBytesReader` 限制请求体；分片大小固定，单请求内存峰值 ≈ 分片大小 + 常量。

#### 5.3.3 下载（支持断点续传）

- `GET /api/files/{id}/download`：
  - 支持 `Range` 请求头，命中时返回 `206 Partial Content` + `Content-Range`，实现**下载断点续传**；
  - 使用 `http.ServeContent`（标准库已内置 Range 处理）或手写 Range 解析，以流式输出，不整文件读入内存；
  - 响应头设置 `Content-Disposition: attachment; filename*=UTF-8''<urlencoded>`，支持中文文件名；
  - `Content-Type` 回退为 `application/octet-stream`（不预览、不内联打开）。

#### 5.3.4 文件列表与可用空间

- `GET /api/files?page=N`：返回第 N 页，**每页固定 20 条**，按上传时间倒序。
- 返回体含：
  - `total`：文件总数；
  - `page` / `page_size` / `total_pages`；
  - `items`：文件元信息数组（不含二进制内容）。
- **可用空间**：文件列表接口 `GET /api/files?page=N` 同时返回 `free_bytes` 与 `total_bytes`（Linux 用 `statfs` 计算：可用空间 `Bavail * Bsize`、总容量 `Blocks * Bsize`；非 Linux 平台两者均为 `-1`，前端直接跳过，不更新进度条）。前端在文件页签顶部单行展示「资料档案 + 件数」「可用空间 + 使用率进度条」「装载文件」。
- 删除：`DELETE /api/files/{id}`，**物理删除磁盘文件 + 删除元数据记录**（完全删除，无软删除/回收站）。

### 5.4 用户管理

- 单用户系统，`users` 表固定一条记录。
- 用户名与密码在同一个表单提交：`PUT /api/user`，请求体 `{username, new_password}`；`new_password` 为空表示只改用户名。
  - 校验：用户名 3–32 字符，新密码（非空时）≥ 6 字符。
  - 密码非空：重新哈希新密码 + 删除该用户全部会话（**强制重新登录**）。
  - 密码为空：仅更新用户名，保留当前会话。
- 兼容旧接口 `PUT /api/user/password`（需旧密码验证，成功后同样强制重新登录），前端已不再调用。
- 不提供多用户、注册、找回密码等功能（按需求仅此一个用户）。

---

## 6. 数据模型（SQLite）

```sql
-- 用户表（仅一条）
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- 会话表
CREATE TABLE sessions (
  token_hash  TEXT    PRIMARY KEY,          -- SHA-256(token) 的 hex
  user_id     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL              -- created_at + 7 天
);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- 剪贴板表（仅一条，id 固定为 1）
CREATE TABLE clipboard (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  content    TEXT    NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

-- 文件元信息表
CREATE TABLE files (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid       TEXT    NOT NULL UNIQUE,       -- 磁盘存储名（如随机 hex）
  name       TEXT    NOT NULL,              -- 原始文件名
  size       INTEGER NOT NULL,
  sha256     TEXT    NOT NULL DEFAULT '',
  mime_type  TEXT    NOT NULL DEFAULT 'application/octet-stream',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 上传任务表（断点续传状态）
CREATE TABLE uploads (
  upload_id    TEXT    PRIMARY KEY,
  name         TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  chunk_size   INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  status       TEXT    NOT NULL DEFAULT 'uploading',  -- uploading / completed / aborted
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
```

- 时间统一用 Unix 秒（INTEGER）。
- 磁盘文件布局：
  - `data/app.db`：SQLite 数据库；
  - `data/files/<uuid>`：正式文件；
  - `data/tmp/<upload_id>/<chunk_index>`：上传中的分片（完成后删除）。
- 启动时对 `sessions`、`uploads` 做过期/遗留清理。

---

## 7. API 设计

统一前缀 `/api`，返回 JSON；错误统一格式 `{"error": "消息"}`。除 `login` 外均需鉴权（Cookie）。

### 7.1 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/login` | 登录，返回用户信息，设置会话 Cookie |
| POST | `/api/logout` | 登出，销毁会话 |
| GET  | `/api/me` | 获取当前登录用户信息（用户名） |

### 7.2 剪贴板

| 方法 | 路径 | 说明 |
|------|------|------|
| GET  | `/api/clipboard` | 获取剪贴板内容 |
| PUT  | `/api/clipboard` | 覆盖保存内容 |
| DELETE | `/api/clipboard` | 清空内容 |

### 7.3 文件

| 方法 | 路径 | 说明 |
|------|------|------|
| GET  | `/api/files?page=N` | 文件列表（每页 20 条）+ 可用空间 |
| POST | `/api/files/upload/init` | 创建上传任务，返回 upload_id 与已完成分片列表 |
| POST | `/api/files/upload/chunk` | 上传单个分片（`upload_id`、`chunk_index`、二进制体） |
| POST | `/api/files/upload/complete` | 校验并合并分片，落库 |
| GET  | `/api/files/{id}/download` | 下载（支持 Range / 断点续传） |
| DELETE | `/api/files/{id}` | 完全删除（物理移除） |
| DELETE | `/api/files/upload/{upload_id}` | 取消/清理上传任务（可选） |

### 7.4 用户

| 方法 | 路径 | 说明 |
|------|------|------|
| PUT  | `/api/user` | 修改用户名；`new_password` 非空时同时换密并强制重新登录 |
| PUT  | `/api/user/password` | 凭旧密码换密（成功后强制重新登录；前端已不使用） |

---

## 8. 前端页面设计

- 单页应用（SPA）风格，原生 JS 控制页签切换，无路由库。
- 响应式：移动端（< 768px）单列、按钮图标化；桌面端（≥ 768px）自适应宽度。
- 英文使用本地自托管的 EB Garamond，中文优先使用微软雅黑；常规界面文字统一为 14px，标题保留更大的字号层次（窄屏下顶栏与按钮保持单行不折行）。
- 网站图标为 `web/icon.png`：128×128 PNG，支持透明背景；可直接替换同名文件后重新编译部署。

### 8.1 登录页

- 居中卡片：用户名、密码输入框 +「登录」按钮。
- 错误提示：用户名或密码错误。

### 8.2 主界面

顶栏（通栏）：

```
[Logo/标题]    云剪切板 | 文件暂存 | 用户管理            [用户名] [登出]
```

- 三个页签，**默认激活「云剪切板」**。
- 右上角显示当前用户名与登出按钮。

#### 云剪切板页

```
当前记录(0/1,000,000)   [状态提示]        [保存] [复制全部] [清空]   ← 头部单行，窄屏按钮只留图标
┌────────────────────────────┐
│  多行文本输入框 (textarea)  │
│                            │
└────────────────────────────┘
═══════════ ⇕ 拖拽拉伸 ═══════════   ← 高度手柄：最小 550px、上不封顶，记忆高度
```

#### 文件暂存页

```
资料档案 N 件         可用空间：xx GB [▓▓▓░░░░░]          [装载文件]   ← 头部单行
┌────────┬────────┬──────────┬────────┐
│ 文件名  │  大小  │ 上传时间  │  操作  │
├────────┼────────┼──────────┼────────┤
│ ...    │  ...   │  ...     │下载 删除│  ← 每页 20 条
└────────┴────────┴──────────┴────────┘
        [上一页]  1 / N  [下一页]
```

- 上传：文件选择后走分片上传，显示进度条；中断后再次上传同一文件可续传。
- 下载：走 `/download`，浏览器原生断点续传。
- 删除：二次确认后删除。
- 表格只有「档案名称 / 大小 / 入库时间 / 操作」四列：原来的「i」详情按钮、详情弹窗与状态列已移除（`files` 表本身也没有 status 字段）。

#### 用户管理页

- 用户名与密码合并为一个表单：新用户名 + 新密码 + 确认密码 +「保存修改」，不校验旧密码；新密码留空则只改用户名。
- 密码有改动：成功后提示并跳回登录页（会话全部失效）；仅改用户名：保持登录。

---

## 9. 目录结构

```
e5dtreePan/
├── index.html               # 本地预览入口，跳转到 web/index.html
├── go.mod
├── go.sum                  # 由 `go mod tidy` 生成
├── main.go                 # 入口、HTTP 路由、认证与业务接口
├── diskfree_linux.go       # Linux 磁盘可用空间统计
├── diskfree_other.go       # 非 Linux 开发环境兼容实现
├── web/                    # 前端静态资源（内嵌到二进制）
│   ├── index.html
│   ├── icon.png              # 128×128 透明 PNG 网站图标，可替换
│   ├── fonts/                # EB Garamond WOFF2 字体与 OFL 许可证
│   ├── style.css
│   ├── layout-overrides.css
│   ├── mobile-overrides.css
│   ├── final-overrides.css
│   └── app.js
├── data/                   # 运行时数据（gitignore）
│   ├── app.db
│   ├── files/
│   └── tmp/
├── deploy/
│   ├── e5dtreePan.service  # systemd 单元
│   └── nginx.conf.example  # nginx 反代示例
└── README.md
```

> 前端静态资源使用 Go `embed` 内嵌进二进制，部署只需一个文件 + 数据目录。后端默认监听 `127.0.0.1:4001`，可通过命令行参数 `-addr` 或环境变量 `E5DTREEPAN_ADDR` 调整监听地址（优先级 `-addr` > `E5DTREEPAN_ADDR` > 默认值），数据目录通过 `E5DTREEPAN_DATA_DIR` 调整。正式运行 Go 服务时不再启动 Python 静态服务器。

后端接口已实现并由同一个 Go 进程提供：认证会话、剪贴板、文件分页与磁盘空间、4 MB 分片断点上传、Range 下载、物理删除和单用户管理。开发机需要安装 Go 1.22 或更高版本后再执行构建命令。

---

## 10. 部署方案

### 10.1 构建

```bash
# 首次构建先下载并锁定依赖
go mod tidy
# 交叉编译（在开发机）
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o e5dtreePan .
```

### 10.2 前台启动（调试 / 快速验证）

编译产物可直接在前台运行，不指定端口时监听默认的 `127.0.0.1:4001`：

```bash
./e5dtreePan                          # 默认 127.0.0.1:4001
./e5dtreePan -addr 127.0.0.1:4100     # 自定义端口，需同步修改 nginx 的 proxy_pass
```

监听地址的优先级为：命令行参数 `-addr` > 环境变量 `E5DTREEPAN_ADDR` > 默认值 `127.0.0.1:4001`。

```bash
E5DTREEPAN_ADDR=127.0.0.1:4100 ./e5dtreePan            # 走环境变量
E5DTREEPAN_ADDR=127.0.0.1:4100 ./e5dtreePan -addr 127.0.0.1:4200  # 最终监听 4200
```

> 无论用哪种方式，程序都只应监听回环地址 `127.0.0.1`，对外仍由 nginx 终结 TLS 后反代。

### 10.3 systemd 单元（deploy/e5dtreePan.service）

```ini
[Unit]
Description=e5dtreePan Service
After=network.target

[Service]
Type=simple
User=e5dtreepan
WorkingDirectory=/opt/e5dtreePan
ExecStart=/opt/e5dtreePan/e5dtreePan
Environment=E5DTREEPAN_ADDR=127.0.0.1:4001
Environment=E5DTREEPAN_DATA_DIR=/opt/e5dtreePan/data
Restart=on-failure
RestartSec=3
# 资源限制
MemoryMax=64M
CPUQuota=50%
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/e5dtreePan/data

[Install]
WantedBy=multi-user.target
```

> 自定义端口时，修改单元里的 `E5DTREEPAN_ADDR`，或改成 `ExecStart=/opt/e5dtreePan/e5dtreePan -addr 127.0.0.1:4100`（命令行参数优先于环境变量），随后同步更新 nginx 的 `proxy_pass`，再执行 `sudo systemctl daemon-reload && sudo systemctl restart e5dtreePan`。

### 10.4 nginx 反代（deploy/nginx.conf.example）

```nginx
server {
    listen 443 ssl;
    server_name example.com;

    ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    # 上传大文件需要调大超时与体积限制
    client_max_body_size 2200m;
    proxy_request_buffering off;              # 分片流式转发，不整体缓冲
    proxy_read_timeout   300s;
    proxy_send_timeout   300s;

    location / {
        proxy_pass http://127.0.0.1:4001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> 注意：`proxy_request_buffering off` 让分片请求流式透传，避免 nginx 先把整个请求体缓冲到磁盘/内存；下载同理流式返回。

### 10.5 初始化

```bash
sudo useradd -r -s /usr/sbin/nologin e5dtreepan
sudo mkdir -p /opt/e5dtreePan/data
sudo cp e5dtreePan /opt/e5dtreePan/
sudo chown -R e5dtreepan:e5dtreepan /opt/e5dtreePan
sudo cp deploy/e5dtreePan.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now e5dtreePan
```

---

## 11. 安全设计

- **TLS**：由 nginx 终结，程序仅监听 `127.0.0.1`，不对外直接暴露。
- **密码**：bcrypt 哈希存储，禁止明文；改密码后会话全部失效。
- **会话**：随机 32 字节 Token + 哈希存储；Cookie `HttpOnly`/`Secure`/`SameSite=Lax`；7 天绝对过期。直接 HTTP 开发环境下 `Secure` 自动关闭，经过 nginx HTTPS 反代时自动启用。
- **CSRF**：`SameSite=Lax` + 所有写操作校验 `Origin`/`Referer` 头（可选增加自定义头校验）。
- **路径穿越**：文件名仅作元数据展示，磁盘存储名一律用服务端生成的随机 `uuid`；所有路径拼接前做白名单校验。
- **请求体限制**：`http.MaxBytesReader` 限制分片与剪贴板请求大小。
- **下载安全**：`Content-Disposition: attachment`，不内联渲染，防止 XSS/内容嗅探。
- **失败重试 / 限流**（可选）：对登录接口做简单限速，防止暴力破解。
- **权限最小化**：systemd 使用独立非特权用户 + `ProtectSystem=strict` + `NoNewPrivileges`。

---

## 12. 性能与资源策略

- 单进程 + `net/http` 事件驱动，无后台常驻 goroutine 轮询。
- 上传/下载全链路流式（`io.Copy`），峰值内存 ≈ 一个分片大小，与文件大小无关。
- Linux 下可用空间通过 `statfs` 即时计算，无定时任务；其他系统返回未知值，仅用于本地开发。
- SQLite 设置 `busy_timeout` + 单写连接串行化，避免锁竞争；单用户场景无并发压力。
- 静态资源 `embed` 内嵌；EB Garamond 使用 WOFF2，额外体积约 44 KB；中文微软雅黑由客户端系统提供。
- 大文件列表分页查询（`LIMIT 20 OFFSET n`），避免一次加载全部。

---

## 13. 开发里程碑

| 阶段 | 内容 | 验收标准 |
|------|------|----------|
| M1 | 骨架：配置、SQLite 初始化、内嵌静态资源、HTTP 启动 | 程序可启动，访问返回登录页 |
| M2 | 认证：登录/登出/会话/鉴权中间件，默认 admin/admin | 未登录跳登录页；登录后 7 天有效 |
| M3 | 剪贴板：保存/加载/复制全部/清空 | 三大按钮功能可用 |
| M4 | 文件：分片上传 + 断点续传 + 合并落库 | 大文件可断点续传 |
| M5 | 文件：列表分页（20 条）、可用空间、下载(Range)、完全删除 | 列表/下载/删除功能可用 |
| M6 | 用户管理：改用户名、改密码 | 改密后强制重新登录 |
| M7 | 前端响应式适配 + 联调 | 手机/电脑均可正常使用 |
| M8 | 部署：交叉编译、systemd、nginx 反代、压测 | 1C1G 下内存 < 30MB、功能稳定 |

---

## 14. 后续可选扩展（当前不实现）

- 多用户 / 注册 / 权限角色。
- 剪贴板历史版本。
- 文件分享链接 / 有效期 / 提取码。
- 文件预览（图片、文本）。
- 秒传（按 sha256 去重）。
- 上传进度持久化到数据库（当前仅在临时目录层面可恢复）。
- 服务端主动限制总存储容量配额。

---

## 15. 配置项（config）

| 键 | 默认值 | 说明 |
|----|--------|------|
| `-addr` / `E5DTREEPAN_ADDR` | `127.0.0.1:4001` | 监听地址，命令行参数优先于环境变量 |
| `data_dir` | `./data` | 数据目录（db/files/tmp） |
| `max_upload_size` | `2147483648` | 单文件大小上限（2 GB） |
| `chunk_size` | `4194304` | 分片大小（4 MB） |
| `session_ttl` | `604800` | 会话有效期（7 天，秒） |
| `page_size` | `20` | 文件列表每页条数 |
| `clipboard_max` | `1048576` | 剪贴板内容上限（1 MB） |

当前实现通过命令行参数 `-addr` 与环境变量 `E5DTREEPAN_ADDR`、`E5DTREEPAN_DATA_DIR` 读取运行配置，监听地址优先级为 `-addr` > `E5DTREEPAN_ADDR` > 默认 `127.0.0.1:4001`，部署约定只监听回环地址。上传上限、分片大小、会话时长和分页大小使用代码内的默认值，默认值即符合上述需求。
