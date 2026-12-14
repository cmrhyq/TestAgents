# Electron 桌面端接入方案

> 版本：v1.0（决策已定稿，待实施）
> 定位：在**不改变现有 Web 形态与业务逻辑**的前提下，为 TestAgents 增加一层 Electron 桌面壳，
> 目标是「双击即用」——自动拉起 Python 后端、自动就绪、退出自动回收，最终产出可分发的 Windows 安装包。
>
> 关联文档：[架构设计](Architecture.md) · [数据库设计](DatabaseDesign.md) · [页面设计准则](UI-Design-Guidelines.md) · [变更日志](../CHANGELOG.md)

---

## 一、现状盘点（先看清事实，方案由其决定）

| 现有事实 | 出处 | 对 Electron 的影响 |
|---|---|---|
| 前端用 `createBrowserRouter`（History 模式） | `frontend/src/router.tsx` | `file://` 加载时深链/刷新 404；**同源 HTTP 加载则无影响** |
| axios `baseURL: "/api/v1"`（相对路径） | `frontend/src/lib/api.ts` | `file://` 下相对路径解析不到后端；同源下零改动 |
| 对话流走 `fetch` 读流（非 EventSource） | `frontend/src/lib/stream.ts` → `/chat/stream` | 跨源需 CORS 且 `file://` 的 Origin 为 `null`；同源下无问题 |
| Vite dev 端口 3000，`/api` 代理到 8000 | `frontend/vite.config.ts` | 开发态可直接复用，Electron 只需加载 `localhost:3000` |
| 后端 `uvicorn.run(host="0.0.0.0", port=8000, reload=True)` | `backend/app.py` | 生产态必须关 `reload`，否则留下 reloader 幽灵进程 |
| **已有 `/health` 端点** | `backend/app.py:112` | 健康检查现成，无需新增接口 ✅ |
| `config.yaml` 中 `database.url` 为**硬编码绝对路径** `sqlite:///i:/Code/TestAgents/backend/db/TestAgents.db` | `backend/config/config.yaml:66` | 🔴 **换机/打包必炸**，必须外置到 userData |
| `workspace.root: workspaces` 为相对路径，基准是 `get_backend_root()`（由 `__file__` 推导） | `backend/src/core/config.py:16` | PyInstaller 打包后 `__file__` 语义变化，需兼容 frozen |
| `init_config(config_path=None)` 已支持显式传路径，但 `app.py` 无参调用 | `backend/app.py:64` | 只需加一行 env 读取即可注入外部配置 |
| 依赖 `chromadb` / `litellm` / `langchain` 全家桶 | `backend/pyproject.toml` | 后端体积大、冷启动慢 → 打包形态选 onedir，不选 onefile |
| 前端 `dist/` 已在 `.gitignore` | `.gitignore:224` | 打包产物不入库，需构建时生成 |

**一句话结论**：这个项目加 Electron 的**唯一硬骨头是「后端怎么随包跑」和「数据目录怎么外置」**，前端侧几乎可以零改动 —— 前提是选对加载方式。

---

## 二、目标与非目标

### 2.1 目标

1. 开发态：一条命令拉起「后端 + Vite + Electron」，窗口内改代码即时热更。
2. 生产态：双击 exe 即用，无需用户安装 Python、无需手敲 `uvicorn`。
3. 生命周期闭环：启动探测端口 → 健康检查 → 就绪再显示界面 → 退出时回收整个后端进程树。
4. 数据可迁移：数据库、工作区、Chroma、日志全部落到用户数据目录，换机不炸。
5. 可分发：产出 `Setup.exe`（NSIS）+ 免安装 `zip`。

### 2.2 非目标（本期明确不做）

- ❌ 不做移动端 / 多窗口 / 多实例协同
- ❌ 不改任何业务逻辑与页面布局（UI 另开需求）
- ❌ 不做代码签名与公证（首版接受 SmartScreen 提示）
- ❌ 不做「本地优先脱离后端独立运行」的前端架构

---

## 三、架构选型（三个决策点）

### 决策点 1：生产态前端怎么加载？🔑

| 方案 | 做法 | 前端改动 | 优点 | 缺点 |
|---|---|---|---|---|
| **A. 后端托管前端（同源）** ✅ 推荐 | FastAPI `StaticFiles` 挂 `dist/` + SPA fallback；Electron `loadURL("http://127.0.0.1:<port>")` | **0 处** | 相对路径、SSE、History 路由、Cookie 全部免费；Web 版与桌面版行为完全一致 | 后端没起来 = 白屏（用诊断页兜底） |
| B. 加载本地文件 | `loadFile(dist/index.html)` 或注册 `app://` 协议 | 3 处（Hash 路由、API 绝对地址、CORS 放行 `null`） | 后端挂了也能出界面 | 从此维护两套加载模式，长期分叉成本高 |

**选 A。** 理由：TestAgents 的后端是**强依赖**，没有后端任何页面都没有意义，为「后端挂了能出界面」付出双模式维护成本不划算。要解决白屏，用「启动就绪页 + 失败诊断页」就够了。

### 决策点 2：Python 后端怎么分发？

| 方案 | 做法 | 体积 | 适用阶段 |
|---|---|---|---|
| **A. 复用本机 `.venv`** | Electron spawn `backend/.venv/Scripts/python.exe backend/app.py` | 0 MB | **Phase 1–2（自用/内测）** ✅ |
| **B. PyInstaller `--onedir` 内置** | 打 `backend.exe` 目录，进 `extraResources` | +400~700 MB | **Phase 4（对外分发）** ✅ |
| C. onefile | 单文件 | 同上但每次解压到 temp | ❌ 冷启动 10s+、杀软误报率更高 |
| D. 首启引导安装 Python | 下载/检测/装依赖 | 小 | ❌ 用户门槛高，与"免部署"诉求冲突 |

**分阶段：先 A 后 B。** Phase 1 用 A 把链路打通（当天可跑），Phase 4 换 B 只改 `backend-process.mjs` 里的 spawn 目标，其余不动 —— 这是把「进程拉起」抽成独立模块的收益。

### 决策点 3：端口策略？

- ❌ 写死 8000：开发时后端已占、或用户开了两个实例就撞端口。
- ✅ **主进程先用 `net` 探一个空闲端口，通过 `--port` 传给 uvicorn，再把这个 port 注入 URL。** 零配置、永不冲突。开发态仍用 8000（保持现有习惯）+ `strictPort` 约定。

### 目标架构

```mermaid
flowchart TB
  subgraph MAIN["Electron 主进程 (Node)"]
    LOCK["单实例锁"]
    PORT["端口探测 (net.listen 0)"]
    SPAWN["backend-process.mjs<br/>spawn / kill 进程树"]
    HEALTH["健康检查轮询 /health"]
    WIN["BrowserWindow<br/>contextIsolation + preload"]
    TRAY["托盘 / 菜单 / 外链拦截"]
  end

  subgraph PY["Python 后端 (子进程)"]
    UV["uvicorn --port <动态>"]
    API["/api/v1/*"]
    STATIC["StaticFiles(dist) + SPA fallback"]
    HEALTHAPI["/health"]
  end

  subgraph RENDER["渲染进程"]
    REACT["React 19 SPA<br/>axios /api/v1 · SSE /chat/stream"]
  end

  LOCK --> PORT --> SPAWN --> UV
  UV --> HEALTHAPI --> HEALTH --> WIN
  WIN -->|loadURL 127.0.0.1:port| REACT
  STATIC --> REACT
  REACT -->|同源请求| API
  TRAY --> WIN
  WIN -.->|preload IPC 白名单| MAIN
```

---

## 四、实施阶段

> 每个阶段都以「可验证的产出物」收口，不做纯重构。

| 阶段 | 目标 | 关键任务 | 验收标准 | 主要风险 |
|---|---|---|---|---|
| **P0 决策确认** | 定方案 | 确认三处决策点；确认目录位置 | 本文档 v1.0 定稿 | 反复改主意 → 先落笔再动手 |
| **P1 开发态骨架** | 一条命令起三进程 | 新增 `desktop/`（独立 package.json）；`main.mjs` + `preload.mjs`；spawn 后端；等待 `/health`；加载 `localhost:3000` | `npm run dev` 后窗口内可见完整应用，改前端代码 HMR 生效 | 三进程日志混杂 → 主进程给子进程日志加前缀 |
| **P2 生产态同源 + 生命周期** | 不依赖 Vite 也能跑 | `app.py` 挂 `dist` 静态目录 + SPA fallback；动态端口；就绪页/失败诊断页；优雅退出 | `npm run build && npm start` 弹出窗口、功能完整、关窗后 `tasklist` 无残留 python | uvicorn `reload` 双进程杀不干净 |
| **P3 数据目录外置** | 换机不炸 | 首启在 `userData` 生成 `config.yaml`；`TESTAGENTS_CONFIG` env 注入；db / workspaces / chroma / logs 归到 data root；`get_backend_root()` 兼容 frozen | 删掉 `~/.testagents` 重装后自动初始化，数据库建在原 backend 目录之外 | 老数据迁移（首次启动做 copy 或提示） |
| **P4 打包分发** | 出安装包 | `electron-builder` NSIS + portable zip；图标 256px；asar 排除大目录；PyInstaller onedir 进 extraResources | 干净 Win10/11 虚拟机装完可用 | 体积/杀软误报/未签名 SmartScreen |
| **P5 桌面体验** | 像个桌面软件 | 托盘（最小化到托盘策略）、应用菜单、`setWindowOpenHandler` 外链走系统浏览器、单实例聚焦、自动更新（可选）、崩溃日志 | 逐条 checklist 通过（见第七节） | 托盘模式下"关闭"语义要明确 |

**建议分批交付**：第一批 P1+P2（自用可用）→ 第二批 P3+P4（可分发给同事）→ 第三批 P5（体验打磨）。中途任何一批都可以独立停下。

---

## 五、代码改动清单（最小侵入）

### 5.1 后端（约 30 行，3 个文件）

| 文件 | 改动 | 为什么必须 |
|---|---|---|
| `backend/app.py` | ① `init_config(os.getenv("TESTAGENTS_CONFIG") or None)`<br>② 可选挂 `StaticFiles`：`ENABLE_WEB_STATIC=1` 时 mount `dist` + SPA fallback（未匹配非 `/api` 路径回 `index.html`）<br>③ `__main__` 里端口/主机从 env 读（`TESTAGENTS_PORT`）<br>④ `reload` 仅在 `TESTAGENTS_DEV=1` 时开启 | 外部配置注入、同源托管、动态端口、生产态去 reload |
| `backend/src/core/config.py` | `get_backend_root()` 在 frozen 下回退到 `sys._MEIPASS` / exe 所在目录；新增 `get_data_root()` 读 `TESTAGENTS_DATA_ROOT` | PyInstaller 打包后 `__file__` 不再指向源码树 |
| `backend/config/config.yaml.example` | 把 `database.url` 改成相对/占位说明；补一节「桌面端由 userData 生成」注释 | 消除硬编码绝对路径这个坑源 |

> ⚠️ 后端改动**全部走环境变量开关**，默认行为与现在完全一致 —— Web 开发方式不受任何影响，这是「不破坏现有形态」的红线。

### 5.2 前端（0 处）

方案 A 下前端**不需要任何改动**。唯一可选前置：

- `vite.config.ts` 加 `base: "./"`，为将来若要走方案 B 留后路（现在加也无害）。

### 5.3 新增目录 `desktop/`

```
desktop/
├── package.json            # 独立依赖：electron / electron-builder / tree-kill
├── electron-builder.yml    # 打包配置（NSIS + zip，icon，extraResources）
├── build/icon.ico          # 256×256
└── src/
    ├── main.mjs            # 入口：单实例锁 → 端口 → spawn → health → window
    ├── preload.mjs         # contextBridge 白名单（仅暴露 appInfo / openExternal / restartBackend）
    ├── backend-process.mjs # spawn / 健康轮询 / 树杀（唯一需要区分 .venv 与 .exe 的模块）
    ├── window.mjs          # BrowserWindow 创建、就绪页、失败页、状态记忆
    └── menu.mjs            # 应用菜单 + 托盘
```

选 `desktop/` 而不放仓库根：根目录当前没有 `package.json`，塞一个进去会把 `backend`/`frontend` 的脚本语义搅在一起。

### 5.4 其他

| 文件 | 改动 |
|---|---|
| `.gitignore` | 追加 `desktop/node_modules/`、`desktop/release/`、`desktop/dist/` |
| `README.md` / `README_zh.md` | 加一节「桌面端运行」 |
| `CHANGELOG.md` | 按项目惯例记录 |

---

## 六、坑位清单（Windows 优先，按踩坑概率排序）

| # | 坑 | 现象 | 对策 |
|---|---|---|---|
| 1 | `uvicorn --reload` 会 fork reloader + worker | 关窗后 `tasklist` 仍有 python 进程，二次启动端口被占 | 生产态强制 `reload=False`；退出用 `taskkill /PID <pid> /T /F`（或 `tree-kill`） |
| 2 | `database.url` 是硬编码绝对路径 | 换机/打包后直接连不上库，或写到只读目录 | P3 首启生成配置到 `userData` |
| 3 | asar 内文件只读 | 任何往 `backend/` 写的动作（日志、工作区、sqlite）静默失败 | 数据全部外置；asar 只装代码与前端产物 |
| 4 | Chroma 持久化目录未显式指定 | 落到 CWD 或只读目录，报权限错 | 显式 `chroma.persist_dir` 指向 data root |
| 5 | SSE 被中间层缓冲 | 打字机效果变成"卡住→一次性全出" | 本地直连不经过代理；**不要**在主进程对 `/chat/stream` 做 body 拦截 |
| 6 | 端口冲突 | 白屏或请求 404 | 动态端口探测 + URL 注入 |
| 7 | `markdown` 里的外链被 Electron 内部导航 | 点一下应用界面就没了 | `webContents.setWindowOpenHandler` + `will-navigate` 拦截，`shell.openExternal` |
| 8 | 后端冷启动 5~15s | 用户看到长时间白屏以为坏了 | 就绪页（进度文案轮询 `/health`）+ 超时后诊断页（可看后端日志尾部、可重试） |
| 9 | PyInstaller 未签名 exe | Windows Defender / 360 误报 | 加白说明 + 可选代码签名；首版接受 SmartScreen |
| 10 | 打包体积 400MB+ | 分发困难 | onedir + zip 压缩；后续可裁剪（如 chromadb 可选） |
| 11 | 双实例 | 两个窗口抢同一 SQLite | `app.requestSingleInstanceLock()`，第二实例聚焦首实例 |
| 12 | 中文路径 / 空格路径 | 子进程 spawn 失败 | spawn 用参数数组而非拼接字符串；路径全加引号 |

---

## 七、验收标准（逐条可勾）

**开发态**
- [ ] 一条命令起 backend + vite + electron，窗口内前端 HMR 生效
- [ ] 前端报错在 DevTools 可见（dev 态开 devtools，生产态关）

**生产态**
- [ ] `npm run build && npm start` 无需手动起 uvicorn
- [ ] 关闭窗口后 `tasklist | findstr python` 无残留
- [ ] 强杀 Electron 主进程后，下次启动不因端口/锁文件失败

**数据**
- [ ] 全新机器（或清空 userData）启动能自动建库、建目录
- [ ] 数据库/工作区/日志位置可用「打开数据目录」菜单项一键定位

**交互**
- [ ] 后端未就绪时显示就绪页，不是白屏
- [ ] 后端启动失败时显示诊断页（含失败原因 + 日志尾部 + 重试按钮）
- [ ] Markdown 外链在系统浏览器打开，应用界面不丢失
- [ ] 第二实例启动只聚焦已有窗口

**打包**
- [ ] 干净 Win10/11 虚拟机双击 `Setup.exe` 安装后可用
- [ ] 免安装 zip 解压后可用
- [ ] 图标、产品名、版本号正确（非默认 Electron 图标）

---

## 八、风险与取舍

| 风险 | 影响 | 取舍 |
|---|---|---|
| 后端体积 400MB+ | 分发成本高 | 接受；后续按需裁剪（Chroma 默认已关，可考虑不含 onnxruntime） |
| PyInstaller 与 `chromadb`/`litellm` 的隐藏导入 | 打包后运行时报 ModuleNotFound | P4 预留一轮 hidden-import 调试；用 onedir 便于直接看缺失模块 |
| 桌面版与 Web 版行为分叉 | 维护成本 | 方案 A 天然避免；所有差异（端口、数据目录）走环境变量，不改代码分支 |
| 无代码签名 | 用户信任度 | 首版接受；内部分发加使用说明 |

---

## 九、已定决策（2026-12-12 确认）

| 决策点 | 选定 | 影响 |
|---|---|---|
| 生产态前端加载 | **方案 A：FastAPI 托管 dist（同源）** | 前端 0 改动；`loadURL("http://127.0.0.1:<port>")` |
| Python 后端分发 | **先 `.venv`，后 PyInstaller onedir** | Phase 1–2 spawn `.venv`，Phase 4 只改 `backend-process.mjs` |
| 首批范围 | **P1 + P2（自用可跑）** | 不出安装包；P3–P5 另行排期 |

---

## 十、P1 + P2 任务拆解（下一步直接照此执行）

### 10.1 P1 开发态骨架

| # | 产物 | 要点 | 完成标志 |
|---|---|---|---|
| 1 | `desktop/package.json` | `"type": "module"`；依赖 `electron`、`tree-kill`、`concurrently`（或自写 `scripts/dev.mjs` 串起三进程） | `npm i` 通过 |
| 2 | `desktop/src/backend-process.mjs` | `spawn(pythonExe, ["app.py"], {cwd: backendRoot, env:{TESTAGENTS_PORT}})`；轮询 `/health` 最多 60s；导出 `killTree()` | 单独调用能起停后端 |
| 3 | `desktop/src/window.mjs` | `webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload }`；dev 加载 `localhost:3000`，生产加载 `127.0.0.1:<port>` | 窗口能显示前端 |
| 4 | `desktop/src/preload.mjs` | `contextBridge` 只暴露 `appInfo` / `openDataDir` / `restartBackend` / `onBackendStatus` | DevTools 里 `window.desktop` 只有 4 个键 |
| 5 | `desktop/src/main.mjs` | 单实例锁 → 选端口 → spawn → 等 health → 建窗；`window-all-closed` 与 `before-quit` 走 `killTree` | 关窗后无 python 残留 |

### 10.2 P2 生产态同源 + 生命周期

| # | 产物 | 要点 | 完成标志 |
|---|---|---|---|
| 6 | `backend/app.py` 尾部 | `ENABLE_WEB_STATIC=1` 时：`app.mount("/assets", StaticFiles(dist/assets))` + 兜底路由返回 `index.html`（排除 `/api/*` 与 `/health`） | 浏览器直开 `127.0.0.1:8000` 能进应用 |
| 7 | `backend/app.py` 启动块 | `port=int(os.getenv("TESTAGENTS_PORT", 8000))`；`reload=bool(os.getenv("TESTAGENTS_DEV"))` | 生产态只有一个 python 进程 |
| 8 | `backend/app.py` 配置注入 | `init_config(os.getenv("TESTAGENTS_CONFIG") or None)` | 指向外部 yaml 生效 |
| 9 | `desktop/src/window.mjs` | 就绪页（后端日志轮播 + 进度）与失败诊断页（原因 + 日志尾部 30 行 + 重试） | 故意让后端启动失败 → 出诊断页而非白屏 |
| 10 | `desktop/src/main.mjs` | `setWindowOpenHandler` → `shell.openExternal`；`will-navigate` 拦截非本机地址 | 点 markdown 外链不丢界面 |

### 10.3 P1+P2 收口验收

- [ ] `npm run dev`（desktop）：一条命令起三进程，前端 HMR 生效
- [ ] `npm run build`（frontend）→ `npm start`（desktop）：不依赖 Vite 也能完整使用
- [ ] 关窗后 `tasklist | findstr python` 无残留
- [ ] 端口 8000 被占时自动换端口，仍能正常打开
- [ ] 后端故意崩溃 → 诊断页可重试，重试成功后进入应用
- [ ] 现有 Web 开发方式（`vite dev` + `uvicorn`）行为零变化

---

## 十一、P3–P5 预留说明

| 阶段 | 关键前置 |
|---|---|
| P3 数据外置 | 首启在 `app.getPath("userData")` 生成 `config.yaml`；`TESTAGENTS_DATA_ROOT` 统一 db/workspaces/chroma/logs；`get_backend_root()` 兼容 frozen |
| P4 打包 | PyInstaller `--onedir` + hidden-import 调试（chromadb/litellm 重点）；electron-builder NSIS |
| P5 体验 | 托盘语义、自动更新源、崩溃日志上报 —— 依赖 P4 的发布通道 |

