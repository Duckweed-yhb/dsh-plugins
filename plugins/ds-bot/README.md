# @yhb/dsh-plugin-ds-bot

DS Bot 的 fork：把 dsh 变成一支长期存活的 Bot 团队，Bot 之间能互相发消息、能进群聊。

- **上游**：[Fei2411/DeepSeek-Bot](https://github.com/Fei2411/DeepSeek-Bot) 的 `ds-bot@0.2.1`，Apache-2.0
- **上游文档**：`README.upstream.md`（原样保留，讲功能与用法）
- **本文件只讲 fork 改了什么、装的时候要注意什么**

## fork 改了什么

| 位置 | 上游 | 本 fork |
|---|---|---|
| `package.json` 的 `name` | `ds-bot` | `@yhb/dsh-plugin-ds-bot` |
| `cordis.patch.yml` 行 1 | `ds-bot` | `yhb-ds-bot` |
| `cordis.patch.yml` 行 2 | `ds-bot/web-search` | `yhb-ds-bot-web-search` |
| `client.js` 加载器 id | `ds-bot` | `@yhb/dsh-plugin-ds-bot` |

业务代码未改。

## 挂载结构

```yaml
- insert:
    - id: yhb-ds-bot             # Host + 浏览器半区
      name: '@yhb/dsh-plugin-ds-bot'
    - id: yhb-ds-bot-web-search  # 联网搜索，单独一行
      name: '@yhb/dsh-plugin-ds-bot/web-search'
```

两行要一起挂：只挂主行时 `web_search` 会全部失败（配置落到 `web-search-auto`，找不到可用的 searchProvider）。要关搜索，得让 profile patch 明确指向另一个 searchProvider（exa / perplexity / deepseek-official）。

## 装之前：同类功能只挂一个

DS Bot 与官方 `dsh-experimental-agent-team-profile` 有 **15 个同名工具**（`create_bot`、`message_bot`、`update_bot`、`show_view` 等）。两个同时挂，模型分不清是谁在响应。二选一。

## 装法

```powershell
# agent：plugin_manager 的 install_bundle，target 填本目录绝对路径
# CLI：
dsh plugin --profile desktop add "E:\future\yhb\05-学习资源\dsh-plugins\plugins\ds-bot"
```

目录里没有 `node_modules`：这个 fork 的 `peerDependencies` 全是 harness 内部包（`@deepseek-ai/cordis`、`dsh-llm`、`dsh-tools`、`dsh-web`），由 profile 提供，不 vendor。

装完看返回的 `application`：`applied` 生效，`restart-required` 要重启。

## 已知限制

- 上游标注的测试范围是 dsh `0.2.1-rc.2`（Web）与 `0.2.0-rc.2`（Web/Desktop）。升 harness 后先用 `node tools/check-peers.mjs` 对一遍。
- 本 fork 未做冷启动验证记录；如果装后启动异常，先看 `E:\DeepseekHarness\dsh-data\logs\`，再按根 README「事故复盘」的步骤分批恢复。
- `devDependencies` 里的 `esbuild` 只在开发构建 `client.js` 时用，装插件不需要。

## 构建（只有改了 client.js 才需要）

```powershell
cd plugins\ds-bot
npm install --ignore-scripts
node scripts/build-client.mjs
```

仓库里 `client.js` 是已构建好的产物，直接装即可。
