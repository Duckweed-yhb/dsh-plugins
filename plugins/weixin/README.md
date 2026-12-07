# @yhb/dsh-plugin-weixin

微信私聊通道的 fork：基于腾讯官方 iLink/ClawBot 协议扫码登录，把微信接进 dsh。

- **上游**：[sliverp/DeepSeek-harness-weixin](https://github.com/sliverp/DeepSeek-harness-weixin) 的 `deepseek-harness-weixin@0.2.5`，MIT
- **上游文档**：`README.zh.md`（中文，讲扫码、命令、限制）+ `README.upstream.md`（英文原文）
- **本文件只讲 fork 现状与安装前必须知道的事**

## ⚠️ 当前状态：只有壳，装不上

这个目录里只有清单与配置：

```
weixin/
├─ package.json         ← main 指向 dist/index.js
├─ cordis.patch.yml
├─ README.zh.md / README.upstream.md
├─ LICENSE
└─ node_modules/qrcode-terminal
```

**没有 `src/`，也没有 `dist/`**。`.gitignore` 排除了 `dist/`，源码当时也没留下。所以现在拿这个目录去 `install_bundle`，入口文件不存在，加载会失败。

要恢复，两条路：

1. 从 npm 拉回完整包再重新 fork：`node tools/fetch-plugin.mjs deepseek-harness-weixin@0.2.5`，然后按 `tools/fork-plugin.mjs` 的流程改名。
2. 直接从上游仓库 clone 源码，`pnpm install && pnpm build` 出 `dist/`，再补进这个目录。

拉回来之后**先跑 `node tools/preflight.mjs <目录>`**，再装。

## ⚠️ patch 行 id 不是 yhb- 前缀

```yaml
- insert:
    - id: weixin-channel
      name: '@yhb/dsh-plugin-weixin'
```

根 README 的第 2 条新规则要求 fork 的行 id 一律用 `yhb-*`，这行是 `weixin-channel`，属于早期遗留。**如果这个插件已经装进 profile，不要随手改 id**：改 id 等于新增一行，旧行还在，会变成两行同时挂载。要改得先把旧行从 profile 摘掉，再改再装。

如果还没装过，建议改成 `yhb-weixin` 一起 fork。

## 为什么这个 fork 存在

上游 `0.2.5` 的 `dependencies` 里带着 `@deepseek-ai/dsh-credentials-local: 0.1.0-rc.7`。当初直接用 npm 装上游，pnpm 把这个**旧版 harness 包**提进了 profile 的 `node_modules`，与当时的 `0.2.1-rc.3` 不兼容被禁用，`credentials` 服务缺失，`connection` 行无法激活，**整个 host 启动失败**。详见根 README 的「事故复盘」。

这个 fork 把包名收归 `@yhb`，`dependencies` 只剩 `qrcode-terminal`（纯 JS，无副作用），harness 内部包全部落在 `peerDependencies` 里由 profile 提供。

## 装之前

- Node ≥ 22.19（上游 `engines` 要求）
- 微信账号必须已经有官方 ClawBot 入口：微信 → 我 → 设置 → 插件 → ClawBot
- 登录令牌存进 harness 凭据服务（`credentialRef: WEIXIN_ILINK_CREDENTIAL`），不进插件配置

## 装法（源码补齐之后）

```powershell
dsh plugin --profile desktop add "E:\future\yhb\05-学习资源\dsh-plugins\plugins\weixin"
```

装完确认两件事：`application` 是 `applied` 或 `restart-required`；`E:\DeepseekHarness\dsh-data\logs\` 里没有新的 `credentials` 缺失报错。
