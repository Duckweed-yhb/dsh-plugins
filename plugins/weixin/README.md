# @yhb/dsh-plugin-weixin

微信私聊通道的 fork：基于腾讯官方 iLink/ClawBot 协议扫码登录，把微信接进 dsh。

- **上游**：[sliverp/DeepSeek-harness-weixin](https://github.com/sliverp/DeepSeek-harness-weixin) 的 `deepseek-harness-weixin@0.2.5`，MIT
- **上游文档**：`README.zh.md`（中文，讲扫码、命令、限制）+ `README.upstream.md`（英文原文）
- **本文件只讲 fork 改了什么、怎么构建、装之前要知道什么**

## 仓库结构

```
weixin/
├─ src/                   ← 16 个 TS 源文件，从 0.2.5 的 sourcemap 还原
├─ dist/                  ← 5 个产物：index.js / cli.js / chunk + 两个 d.ts
├─ node_modules/qrcode-terminal   ← 唯一运行时依赖，已 vendor
├─ package.json           ← main 指向 dist/index.js
├─ cordis.patch.yml       ← 行 id yhb-weixin
├─ icon.svg / locale/{zh,en}.json
├─ README.md              ← 你在这里
├─ README.zh.md           ← 上游中文文档
├─ README.upstream.md     ← 上游英文文档
└─ LICENSE
```

`src/` 与 `dist/` 是**同一版本**：源码来自 npm 包 `dist/*.map` 里的 `sourcesContent`，产物就是同一个 npm 包解出来的文件。改源码后重新构建即可，两者不会漂移。

## fork 改了什么

| 位置 | 上游 | 本 fork |
|---|---|---|
| `package.json` → `name` | `deepseek-harness-weixin` | `@yhb/dsh-plugin-weixin` |
| `cordis.patch.yml` 行 id | `weixin-channel` | `yhb-weixin` |
| `dependencies` | 含 `@deepseek-ai/*` | 只留 `qrcode-terminal`，harness 内部包全在 `peerDependencies` |
| `dsh.client` | 无 | 无（纯 Host 插件，没有浏览器半区） |
| 展示元数据 | 无 icon / locale | 补 `icon.svg` + `locale/{zh,en}.json` |

业务代码一行没动。

## 为什么这个 fork 必须存在

上游 `0.2.5` 的 `dependencies` 里带着 `@deepseek-ai/dsh-credentials-local: 0.1.0-rc.7`。当初直接用 npm 装上游，pnpm 把这个**旧版 harness 包**提进了 profile 的 `node_modules`，与当时的 `0.2.1-rc.3` 不兼容被禁用 → `credentials` 服务缺失 → `connection` 行无法激活 → **整个 host 启动失败**。详见根 README 的「事故复盘」。

这个 fork 把包名收归 `@yhb`，`dependencies` 只留纯 JS 的 `qrcode-terminal`，从机制上断掉污染 profile 的可能。`dist` 里的 import 只有 `dsh-commands` / `dsh-credentials` / `dsh-agent-presets` / `dsh-llm` / `dsh-session` / `schemastery`，全部走 peer。

## ⚠️ 当前桌面版装得上、跑不起来：缺 `@deepseek-ai/dsh-agent-presets`

`src/conversations.ts:4` 有一处静态 import：

```ts
import { resolveSessionPreset } from '@deepseek-ai/dsh-agent-presets'
```

只在**恢复已有会话**时用到（`conversations.ts:345`），拿它从会话 header 里解析当初的 preset；解析不出来时本来就有 `?? this.resolveAgentPreset()` 回退。

但这个包在宿主里不存在。查过 `E:\deepseek-harness\harness\resources\app.asar`（21717 条目）：

- 有 `@deepseek-ai/dsh-agent-preset-registry`（`preset` 相关 190 条）
- **没有** `@deepseek-ai/dsh-agent-presets`（`agent-presets` 匹配 0 条）
- 宿主自带的是 `dsh-credentials-local` / `dsh-llm` / `dsh-commands` / `dsh-session` 0.2.2-rc.3、`cordis` 4.1.0

profile 的 `pnpm-workspace.yaml` 写死了 `autoInstallPeers: false`，pnpm 不会去 npm 补它。

所以结论是：**能 link 装上，但入口 import 失败，这一行激活不了**。好消息是不会重演 2026-10-25 的崩溃 —— 那次是 `dependencies` 里的旧版 `dsh-credentials-local` 被 pnpm 装进 profile、污染了共享依赖；这次 `autoInstallPeers: false` 挡住了这条路，最坏只是这一个插件不可用。

要让它真跑起来，三选一：

1. 等桌面版把 `dsh-agent-presets` 打进 asar（升级后再试）
2. 把 `conversations.ts` 的静态 import 改成动态导入 + 降级（缺包时全部走 `resolveAgentPreset()` 回退）
3. 问上游：0.2.5 之后是否已经去掉这个依赖

改完源码 `pnpm run build` 出新 `dist/` 再装。

## 装之前

1. **Node ≥ 22.19**（上游 `engines` 要求）
2. 微信账号必须已经有官方 ClawBot 入口：微信 → 我 → 设置 → 插件 → ClawBot
3. 登录令牌存进 harness 凭据服务（`credentialRef: WEIXIN_ILINK_CREDENTIAL`），不进插件配置
4. 装之前跑一遍预检：`node tools/preflight.mjs plugins/weixin`，应得 `✅ 通过`（high 0 / medium 0）

## 装法

```powershell
# agent：plugin_manager 的 install_bundle，target 填本目录绝对路径
# 或 CLI：
dsh plugin --profile desktop add "E:\future\yhb\05-学习资源\dsh-plugins\plugins\weixin"
```

装完确认两件事：返回的 `application` 是 `applied` 或 `restart-required`；`E:\DeepseekHarness\dsh-data\logs\` 里没有新的 `credentials` 服务缺失报错。

装完看插件页应显示「微信通道」卡片（图标 + 中英文案）。

## 构建（改了 src 才需要）

```powershell
cd plugins\weixin
pnpm install --ignore-scripts
pnpm run build      # tsup → dist/*.js + *.d.ts + *.map
```

`pnpm run check` 会跑 `tsc --noEmit` + `vitest` + 构建，改完源码建议过一遍。

注意 `.gitignore` 全局忽略 `dist/`，只对 `plugins/weixin/dist/` 开了例外 —— 因为没有 dist 这个插件装不上，产物必须跟着仓库走。

## 已知限制

- **当前桌面版跑不起来**：宿主缺 `@deepseek-ai/dsh-agent-presets`，见上一节。
- 腾讯 ClawBot/iLink 当前只支持**私聊**，没有群聊。
- `engines` 与 `peerDependencies` 的版本区间是上游针对 `0.1.0-rc.7` 起写的，harness 升到 0.2.x 后未逐一验证；升级后先跑 `node tools/check-peers.mjs`。
- 本 fork 尚未做冷启动验证（装之前建议先在 `dsh-data` 留一份 profile 备份）。
