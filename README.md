# dsh-plugins

自用的 DeepSeek Harness（DSH）插件工坊。每个插件是一个**可以独立安装的包（bundle）**，安装到当前 profile 后对该 profile 的所有会话生效，并跨重启保留。

## 目录结构

```
dsh-plugins/
├─ README.md              ← 你在这里：快速上手
├─ docs/
│  └─ 插件机制.md          ← Host 半区 / 浏览器半区 / patch 的契约细节 + 实测踩坑
├─ tools/                 ← 8 个零依赖脚本（预检 / 拉包 / fork / 体检），清单见文末
├─ tests/
│  ├─ run.mjs             ← 预检规则引擎自测（node tests/run.mjs）
│  └─ fixtures/bad-plugin ← 故意写坏的反面样本，用来证明规则真的会响
├─ vendor/                ← 第三方插件归档与审阅区（见 vendor/README.md）
└─ plugins/               ← 10 个可独立安装的 bundle，每个目录自带 README
   ├─ hello/              ← 最小 UI 模板，复制新插件的起点
   ├─ preflight/          ← 装插件前的静态体检（plugin_preflight 工具）
   ├─ sidebar-balance/    ← 侧栏配平 + rail 状态点
   ├─ browser-render/     ← headless Chrome：截图 / eval / click
   ├─ artifact/           ← fork：HTML 工件 + 幻灯片 + 侧栏预览
   ├─ context/            ← fork：上下文洞察（组成 / 压缩 / 增长的可视化）
   ├─ ds-bot/             ← fork：Bot 团队与群聊
   ├─ file-upload/        ← fork：拖拽上传与文档解析
   ├─ savepoint/          ← fork：撤销快照
   └─ weixin/             ← fork：微信 iLink 通道（src + dist 已补齐）
```

单个插件的内部结构（`package.json` / `cordis.patch.yml` / `index.js` / `client.js`）见该目录的 `README.md`。

## 一个 DSH 插件由什么组成

| 部分 | 文件 | 作用 |
|---|---|---|
| 清单 | `package.json` | `dsh.bundle.patch` 指出 patch 文件；有 UI 时 `dsh.client` 声明浏览器半区 |
| 插入行 | `cordis.patch.yml` | 用 Loader 的 patch 语法往 profile 里 `insert` 一行插件 |
| Host 半区 | `index.js` | `export function apply(ctx, config)`，跑在 DSH 宿主进程里 |
| 浏览器半区 | `client.js` | 注册进 `window.__ModuleLoader__`，在 Web 页面里渲染 |

**依赖形态按插件而异**：`hello` / `preflight` / `sidebar-balance` / `browser-render` 装之前都不用编译（纯 JS，无可构建产物；`hello` / `sidebar-balance` 的 `client.js` 是手写的模块工厂）。fork 进来的几个不一样：`context` / `file-upload` 把依赖 vendor 在各自 `node_modules/` 里（`.gitignore` 忽略，clone 后需自己补），`weixin` 的入口是 `dist/index.js`，必须先构建。**仓库根目录始终没有 `node_modules` 和构建步骤**。

## 安装一个插件

三种方式任选：

1. **让 agent 装**（推荐）：`plugin_manager` 的 `action: install_bundle`，`target` 填插件目录的**绝对路径**，例如
   `E:\future\yhb\05-学习资源\dsh-plugins\plugins\hello`。
   它负责装包、写 profile、选入 bundle；**不要**手改 profile 的 `package.json` / `cordis.patch.yml`，也不要在 profile 目录跑 pnpm。
2. **GUI**：侧栏「插件」→「添加插件」→ 填绝对路径 → 安装 → 「立即启用」。
3. **CLI**：
   ```powershell
   dsh plugin --profile desktop add "E:\future\yhb\05-学习资源\dsh-plugins\plugins\hello"
   ```

安装结果看返回的 `application` 字段：`applied` = 已经生效（HMR 重组），`restart-required` = 要重启 DSH 才生效。返回的 `warnings` 也要看。

## 装任何第三方插件之前：先跑预检

`plugins/preflight` 已经装在这个 profile 里，它给 agent 注册了一个 `plugin_preflight` 工具。用法：

```
plugin_preflight(target: "installed")          ← 审当前 profile 已装的全部第三方插件
plugin_preflight(target: "@linxin666/dsh-pet")  ← 审某个包名
plugin_preflight(target: "D:\\path\\to\\plugin") ← 审某个目录（还没装也能审）
```

返回：结论（`ok` / `caution` / `high-risk`）+ 逐条发现的**文件:行号证据** + 为什么危险 + 怎么改 + 可直接粘贴的禁用补丁。

不想起 DSH 也能跑同一个引擎（审还没安装的源码目录）：

```powershell
node tools/preflight.mjs "D:\下载的插件目录"      # 审一个目录
node tools/preflight.mjs installed               # 审当前 profile 的第三方插件
node tools/preflight.mjs --json @linxin666/dsh-pet
node tests/run.mjs                               # 自测：反面样本应命中 9 条规则，正常插件与自检应为 0
```

## 验证

- 不花批准额度：`cordis_inspect_query`（host `Config.listConfigs`）确认新行已挂载。
- 看得到：Client `Slots.listSubTree` 的 `occupants` 里出现你的 `id`。
- 肉眼：DSH 页面里输入框下方应出现一行小徽标（跟随亮/暗主题）。

## 禁用 / 卸载 / 排错

| 目的 | 做法 |
|---|---|
| 临时关掉 | 侧栏「插件」页里那一行的开关，或 `plugin_manager` `set_plugin`（写 profile patch 的 `disabled`） |
| 关掉整个 bundle | 侧栏插件页的组合包开关，或 `plugin_manager` `set_bundle` |
| 卸载 | `plugin_manager` `remove_bundle` |
| 启动失败 / 崩了 | 先看 `E:\DeepseekHarness\dsh-data\logs\`（StartupError 完整诊断），再看 `C:\Users\yhb\AppData\Roaming\@deepseek-ai\dsh-desktop\logs\crash-*.log`（桌面崩溃报告）；桌面弹窗第三个按钮会备份 profile patch 并禁用第三方插件 |

## 红线（踩了就会搞坏界面或搞崩启动）

1. `client.js` 里 `window.__ModuleLoader__.load({ id })` 的 **id 必须等于包名**。
2. **不要** `require('@deepseek-ai/dsh-client-ui-primitives')` 或任何其他 Harness 客户端包（除 `react` 与 `slots` 这类基础模块）；它们随时会变。
3. 颜色只用主题令牌 `--dsw-alias-*`（清单见 `docs/插件机制.md`），不要写死颜色。
4. 不要在组件外写 DOM、不要碰 `document.body`、不要读别的插件的 DOM。所有注册都放进 `apply` 里并用 `ctx.effect` / `ctx.on` 返回清理函数。
5. 一个组件抛异常会让**那一个槽位条目**崩掉（控制台 `slot entry crashed in '<slot>'`），不会整页崩——但 Host 半区在 required 条目上抛异常会让 DSH 起不来。

## 🧭 升级兼容台账（DSH 升版后先跑这条命令）

体检工具：`tools/check-peers.mjs`（比对每个已装插件的 peer/engines 要求与当前 harness 版本，
只支持 `^` / `~` / `>=` / 精确，够覆盖本仓库）。用法：

```powershell
node tools/check-peers.mjs --harness 0.2.1-rc.2
```

**2026-10-20 · harness 0.2.0-rc.2 → 0.2.1-rc.2**

| 插件 | 结果 |
|---|---|
| `@yhb/dsh-plugin-{hello,mode-panel,preflight,sidebar-balance}` | ✅ 匹配 |
| `dsh-bloom-theme@0.17.3` | ✅ 匹配（且有 0.18.1 可升） |
| `dsh-provider-usage@0.3.16` | ✅ 匹配（peer 是 `>=0.1.2-alpha.3`，向上兼容） |
| `dsh-plugin-gate@1.3.2` | ⛔ **不匹配**：写死 `@deepseek-ai/dsh-fs/system-prompt/tools ^0.1.0-rc.6`，而新 harness 是 `0.2.1-rc.2`（`^0.1.0-rc.6` 的上界是 `<0.2.0`）。npm 上 4 个已发布版本全都是这个写法，**没有可用新版** → 已卸载 |

卸载的代价：`gate_scan` / `gate_guard` / `gate_report` 三个工具没了（它在升级后本来就被门禁拦住、不可用）。
**替代**：自研 `@yhb/dsh-plugin-preflight`（静态预检，仍在跑）承担安装前的排查；等上游放宽 peer 再装回。

> 立场：**不做版本豁免**。豁免等于让"要求不被满足"的代码跑起来，而作者声明的 API 面对不上——
> 那正是"崩溃或数据丢失"的来源。要恢复 gate 的能力，优先级是：① 上游出新版 ② 我们自己 fork 并**冷启动验证**（不是豁免）。

## 🧩 插件总表（10 个，全在 @yhb 名下，源码在工作区）

**自研**

| 目录 | 包名 / 版本 | 做什么 | patch 行 id |
|---|---|---|---|
| `hello/` | `@yhb/dsh-plugin-hello` 0.1.0 | 最小 UI 模板：输入框下方一行徽标，复制它开始写新插件 | `yhb-hello` |
| `preflight/` | `@yhb/dsh-plugin-preflight` 0.1.0 | 装插件前的静态体检，注册 `plugin_preflight` 工具（9 条规则 + 文件:行号证据） | `yhb-preflight` |
| `browser-render/` | `@yhb/dsh-plugin-browser-render` 0.1.0 | 宿主进程起 headless Chrome，给 `screenshot` / `eval` / `click` 三个工具；不装 Playwright、不下载内核 | `yhb-browser-render` |

**fork**（上游代码进仓库，升级与否自己定）

| 目录 | 包名 / 版本 | 上游 | fork 改动 | patch 行 id | 安装记录 |
|---|---|---|---|---|---|
| `artifact/` | `@yhb/dsh-plugin-artifact` 0.8.1 | `dsh-artifact@0.8.1`（Jannchie，MIT） | 三处改名 | `yhb-artifact` ✅ | 已装（link），重启 DSH 后换行生效 |
| `context/` | `@yhb/dsh-plugin-context` 0.74.0 | `dsh-context@0.74.0`（bowenliang123，Apache-2.0） | 三处改名 + vendor `zod@4.4.3` | `yhb-context` ✅ | `applied` |
| `savepoint/` | `@yhb/dsh-plugin-savepoint` 0.5.0 | `dsh-undo-savepoint@0.5.0`（lire1131，MIT） | 三处改名 + 启动期桌面快捷方式改默认关闭（`YHB_SAVEPOINT_DESKTOP_SHORTCUT=1` 才开） | `yhb-savepoint` ✅ | `applied` |
| `file-upload/` | `@yhb/dsh-plugin-file-upload` 0.5.4 | `dsh-file-upload@0.5.4`（MIT） | 四处改名 + vendor 4 个纯 JS 解析器；默认 `markitdownBin`/`visionEndpoint` 为空 = 不 exec、不联网 | `yhb-file-upload` ✅ | `applied` |
| `ds-bot/` | `@yhb/dsh-plugin-ds-bot` 0.2.1 | `ds-bot@0.2.1`（Fei2411，Apache-2.0） | 两行改名（主插件 + web-search），业务代码未动 | `yhb-ds-bot` / `yhb-ds-bot-web-search` ✅ | — |
| `sidebar-balance/` | `@yhb/dsh-plugin-sidebar-balance` 0.1.0 | `dsh-sidebar-balance@0.1.1`（zhouchengke2046，MIT） | 改名 + 补 rail 状态点 | `yhb-sidebar-balance` ✅ | 曾装 |
| `weixin/` | `@yhb/dsh-plugin-weixin` 0.2.5 | `deepseek-harness-weixin@0.2.5`（sliverp，MIT） | 改名 + 补 `icon.svg` / `locale`；`src/` 从 sourcemap 还原、`dist/` 入库（`.gitignore` 开了例外） | `yhb-weixin` ✅ | 已补齐；当前桌面版缺 `dsh-agent-presets`，装了也激活不了 |

### 已修 / 仍待处理

**2026-12-07 已修**

- **两个 patch 行 id 都改成 `yhb-*`**：`artifact` → `yhb-artifact`，`weixin-channel` → `yhb-weixin`。改之前查过 profile 的 `cordis.patch.yml`，里面没有这两行的手写副本（行由各自 bundle 的 patch 提供），所以不会留下旧行、也不会重复挂载。`artifact` 已装，**重启 DSH 后才会换成新 id**。
- **`weixin/` 补齐了**：`src/`（16 个 TS，从 0.2.5 的 `dist/*.map` 里 `sourcesContent` 还原）、`dist/`（5 个产物，同一个 npm 包解出来的）、`icon.svg`、`locale/{zh,en}.json`；`.gitignore` 对 `plugins/weixin/dist/` 开了例外。预检结果 high 0 / medium 0。
  补齐之后才露出真正的拦路石：它 static import `@deepseek-ai/dsh-agent-presets`，而宿主 asar 里没有这个包，`autoInstallPeers: false` 也不会去 npm 补 —— **能装不能跑**。详见 `plugins/weixin/README.md`。

**仍待处理**

- **`mode-panel` 不在本仓库**：profile 里 `@yhb/dsh-plugin-mode-panel` 指向 `E:\future\yhb\00-成长系统\dsh-plugin-mode-panel`。要归拢就把它移进 `plugins/`，否则升级台账里这个名字永远对不上目录。

**为什么"变成你的"**：源码进 `plugins/`，升级与否由你决定，改动可读可审；代价是上游修复不会自动来，需要自己拉。

**fork 的固定流程**（工具：`tools/fork-plugin.mjs`）：
1. `screen-plugins.mjs` 看元数据（peer/体积/inject）
2. 拉包 → `plugin_preflight` 审源码（**以它为准**，别用 grep 粗筛）
3. `fork-plugin.mjs --src <上游目录> --slug <名字>`
4. 检查 `dependencies` 并 vendor 进 fork 的 `node_modules`（`link:` 安装不会带依赖）
5. `node --check` → `install_bundle` → 验证 bundles/patch 未被改动 + 无新崩溃日志

## 💥 事故复盘：2026-10-25 14:15 DSH 启动崩溃

**现象**：启动失败，日志显示 12 个插件"候选等待服务"，看起来像全坏了。

**根因（只有一个）**：为验证一个假设，我直接用 npm 方式装了 `deepseek-harness-weixin@0.2.5`。
它的 `dependencies` 里带着 `@deepseek-ai/dsh-credentials-local: 0.1.0-rc.7`，pnpm 把这个**旧版 harness 包**
提进了 profile 的 `node_modules` → 与 0.2.1-rc.3 不兼容被判定禁用 → `credentials` 服务缺失 →
必需行 `connection` 无法激活 → **host 启动失败**。
崩溃恢复按钮随后把 `dsh.profile.bundles` 清空（只剩 base + web-app），所以看起来"所有插件都没了"。

**代价**：一次崩溃 + 全部插件挂载丢失 + 一次 profile patch 还原。**没有数据损失**（会话、工件、skill 库、快照都在）。

### 新规则（已写进 fork 流程）

1. **安装前必查 `dependencies` 里有没有 `@deepseek-ai/*`** —— 有就**先挪到 `peerDependencies`** 再装。
   这是唯一能"装一个插件、崩掉整个 host"的机制。（`tools/audit-profile.mjs` 会扫这一项）
2. **每个 fork 的 patch 行 id 必须是 `yhb-*`** —— 上游可能用 `web`、`file-upload` 这类通用名，
   会**顶掉官方行**（ds-bot 原版 `- id: web` 就是这种）。
3. **恢复时一次 2-3 个**，每次验：三条路由 200 + 近 15 分钟无崩溃日志。别一口气全挂回来。
4. **同类功能只挂一个**：`ds-bot` 与官方 `dsh-experimental-agent-team-profile` 有 **15 个同名工具**，
   同时挂会分不清是谁在响应。
5. 装 `link:` 插件时，它的 `peerDependencies` 里若含 harness 内部包（如 `dsh-agent-presets`），
   **解析不到就是解析不到** —— 这类包不要硬修，直接放弃（weixin 就属于这种）。

### 能查的工具（都在 `tools/`）

| 工具 | 查什么 |
|---|---|
| `audit-profile.mjs` | **profile 有没有被污染**（`@deepseek-ai/*` 版本、依赖隐患、行数、备份） |
| `check-peers.mjs` | 每个已装包的 peer/engines 是否匹配当前 harness |
| `screen-plugins.mjs` | 候选包安装前的元数据筛（体积/inject/peer） |
| `fork-plugin.mjs` | 把上游包 fork 成 `@yhb/dsh-plugin-*`（含三处改名） |