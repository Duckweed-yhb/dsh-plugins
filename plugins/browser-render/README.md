# browser-render

**速览（五行）**

1. **装了**：`@yhb/dsh-plugin-browser-render@0.1.0`，`link:` 挂在 desktop profile，用系统 Chrome 的无头模式，零依赖。
2. **三个工具**：`screenshot` 截 PNG、`eval` 在页面里跑 JS、`click` 按选择器点一次。
3. **入参**：`url` 或 `htmlFile` 二选一，加 `width`/`height`；`click` 要 `selector`；给 `outDir` 就存指定目录，不给就存 `E:\DeepseekHarness\dsh-data\bot\workspace\shots\`。
4. **限制**：要登录态的页面截不到（每次都是全新空 profile）；headless 会被部分站点的反爬挡住；超时 30 秒封顶。
5. **纪律**：每次调用自建浏览器、结束即 `taskkill /T /F` 整棵树并删临时 profile，不留残留进程。

---

不是"文档转图片"，是真的开一个浏览器、加载页面、操作它、再关掉。

## 三个工具

| 工具 | 干什么 | 关键参数 |
|---|---|---|
| `screenshot` | 给 url 或本地 HTML 截 PNG，返回**绝对路径** | `url` / `htmlFile`、`width`、`height`、`fullPage`、`outDir`、`name` |
| `eval` | 在页面上下文里执行一段 JS，返回结果 | `script`（必填）、`url` / `htmlFile` |
| `click` | 按 CSS 选择器用**真实鼠标事件**点一次，可顺手截图 | `selector`（必填）、`waitMs`、`outDir` |

`click` 给了 `outDir` 会在点击前后各截一张图，返回 `changed`（两张图字节是否相同）——验收"点了之后界面真的变了"用这个最省事。

## 截图存哪儿

统一落 `E:\DeepseekHarness\dsh-data\bot\workspace\shots\`，文件名默认 `render-<时间戳>.png`。
要换目录：传 `outDir`，或设环境变量 `DSH_SHOTS_DIR`。**不要**让它散在 temp 和仓库里。

## 依赖与前置

- **不需要 Playwright**，不下任何浏览器内核，用你机器上已有的 Chrome / Edge。
- Node ≥ 22（要全局 `WebSocket`，CDP 靠它）。
- 浏览器路径按顺序找：`DSH_BROWSER_PATH` → Chrome → Edge → Linux/macOS 常见路径。

## 两条渲染路径

- **普通视口截图**（`fullPage=false`）：`chrome --headless=new --screenshot=... --window-size=W,H` 命令行直出，约 1 秒。
- **整页截图 / eval / click**：`chrome --headless=new --remote-debugging-port=0`，读 stderr 里的 `DevTools listening on ws://...`，用全局 `WebSocket` 直连 CDP。

## 已知限制（不是 bug，是这套做法的边界）

- **要登录的站点**截不到：每次都是全新空 profile，没有 cookie、没有已登录会话。要抓登录后的页面得另做（持久 profile + 手动登录）。
- **反爬**：headless 特征明显，部分站点会返回验证页或空页。
- **PDF / 内嵌插件**：Chrome 自带的 PDF 查看器在 headless 下不渲染成图，PDF 页请走别的路。
- 单页最长 30 秒（`timeoutMs` 可调小，不能调大）。

## 纪律（改代码前必读）

1. **进程收干净**：每个实例独立临时 profile，结束 `taskkill /T /F` 整棵树；成功、异常、超时三条路都走 `finally`。
2. **硬超时**：到点先杀浏览器再抛错，不会挂死调用方。
3. **不丢垃圾**：临时 profile 建在系统 temp（`dsh-browser-render-*`），用完删。
4. Host 半区只注册工具，不起定时器、不改全局对象、不 import 任何 `@deepseek-ai/dsh-*` 包。

## 装机前自测过的那五条

1. 本地 HTML 800×600 → PNG 800×600 ✔
2. `https://example.com` 1200×800 → 有内容的 PNG ✔
3. `eval` 返回 `document.title` = `Example Domain` ✔
4. `click` 一个按钮后 `changed=true`，截图上是点击后的画面 ✔
5. 收工后 0 个 headless 进程、0 个 `dsh-browser-render-*` 目录 ✔
