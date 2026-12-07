/**
 * browser-render 的 Host 半区：注册三个工具。
 *
 * - `screenshot`：给 url 或本地 html 截图，写 PNG 到指定目录，返回绝对路径。
 * - `eval`：在页面上下文跑一段 JS，返回 JSON 可序列化的结果。
 * - `click`：按选择器真实点一次（Input 事件，不是 el.click()），可顺手截图。
 *
 * 自我约束（这个插件会起外部进程，所以必须比别的插件更规矩）：
 * - 零运行时依赖，不 import 任何 @deepseek-ai/dsh-* 包。
 * - apply 同步、只注册工具；所有重活都在 execute 里，失败变成结构化错误结果。
 * - 每次调用自建浏览器、自建临时 profile，结束时杀进程 + 删目录（见 lib/render.js 的 finally）。
 * - 不起定时器、不注册进程钩子、不改全局对象、不写工作区。
 */

import { click, evaluate, screenshot } from './lib/actions.js'

/** Cordis 插件名。 */
export const name = 'browser-render'

/** 需要工具注册表。 */
export const inject = ['tools']

/** url / htmlFile 的公共说明，三个工具共用。 */
const TARGET_PROPS = {
  url: {
    type: 'string',
    description: '要打开的地址（http/https/file/data）。与 htmlFile 二选一。',
  },
  htmlFile: {
    type: 'string',
    description: '本地 HTML 文件路径（相对路径按 DSH 进程的工作目录解析）。与 url 二选一。',
  },
}

const TARGET_REQUIRED_NOTE =
  'url 与 htmlFile 必须二选一：给 url 就打开它，给 htmlFile 就打开本地文件。'

const TIMEOUT_PROP = {
  type: 'integer',
  description: '本次渲染的硬上限（毫秒），默认 30000，最大 30000。超时会杀掉浏览器并报错。',
  minimum: 1000,
  maximum: 30000,
}

/**
 * 注册工具。
 *
 * @param ctx - 承载工具注册表的插件上下文。
 */
export function apply(ctx) {
  ctx.tools.register({
    name: 'screenshot',
    description:
      '用系统 Chrome 的无头模式给一个网页或本地 HTML 截图，把 PNG 写到 outDir（默认 E:\\DeepseekHarness\\dsh-data\\bot\\workspace\\shots），'
      + '返回 PNG 的绝对路径与像素尺寸。'
      + TARGET_REQUIRED_NOTE
      + ' fullPage=true 时按页面完整高度截（走 CDP），否则按 width/height 截视口（命令行直出，最快）。'
      + '每次调用都会新起一个 headless 浏览器，结束即杀掉，不留残留进程。',
    parameters: {
      type: 'object',
      properties: {
        ...TARGET_PROPS,
        width: { type: 'integer', description: '视口宽（CSS 像素），默认 1280，范围 64–4096。' },
        height: { type: 'integer', description: '视口高（CSS 像素），默认 800，范围 64–4096。' },
        fullPage: { type: 'boolean', description: 'true = 截整页（页面多高就多高），默认 false。' },
        outDir: {
          type: 'string',
          description: 'PNG 写到哪个目录（绝对路径最佳）。默认 E:\\DeepseekHarness\\dsh-data\\bot\\workspace\\shots。',
        },
        name: { type: 'string', description: '文件名，默认 render-<时间戳>.png。' },
        timeoutMs: TIMEOUT_PROP,
      },
      required: [],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: 'PNG 的绝对路径。' },
          width: { type: 'integer', description: 'PNG 宽度（像素）。' },
          height: { type: 'integer', description: 'PNG 高度（像素）。' },
          bytes: { type: 'integer', description: '文件字节数。' },
          mode: { type: 'string', enum: ['cli', 'cdp'], description: '走的哪条渲染路径。' },
          fullPage: { type: 'boolean' },
        },
        required: ['path', 'bytes'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `截图已保存：${value.path}（${value.width ?? '?'}×${value.height ?? '?'}，${value.bytes} 字节）`,
      }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: '截图',
      kind: 'other',
      rawInput: args?.url ?? args?.htmlFile ?? '',
    }),
    execute(args) {
      return screenshot(args ?? {})
    },
  })

  ctx.tools.register({
    name: 'eval',
    description:
      '在页面的上下文里执行一段 JS，返回可 JSON 序列化的结果（awaitPromise 打开，可以返回 Promise 的值）。'
      + TARGET_REQUIRED_NOTE
      + ' 页面里的 JS 抛错会让本次调用失败并带上原始堆栈。'
      + '常用来取 document.title、读某个元素的文本、或者点完之后核对状态。',
    parameters: {
      type: 'object',
      properties: {
        ...TARGET_PROPS,
        script: {
          type: 'string',
          description: '要执行的表达式或语句（最后一条表达式的值会被返回）。',
        },
        width: { type: 'integer', description: '视口宽，默认 1280。' },
        height: { type: 'integer', description: '视口高，默认 800。' },
        timeoutMs: TIMEOUT_PROP,
      },
      required: ['script'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          value: { description: '脚本返回值（已按 JSON 归一）。' },
          serializable: { type: 'boolean', description: '返回值是否原本就能 JSON 序列化。' },
        },
        required: ['value', 'serializable'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: `eval 结果：${JSON.stringify(value.value)}${value.serializable ? '' : '（已强制转成字符串）'}`,
      }],
    },
    presentCall: () => ({ card: 'generic', title: '在页面里跑 JS', kind: 'other' }),
    execute(args) {
      return evaluate(args ?? {})
    },
  })

  ctx.tools.register({
    name: 'click',
    description:
      '按 CSS 选择器找到元素，用真实鼠标事件点一次（Input.dispatchMouseEvent，不是 el.click()，'
      + '所以 :hover / :active / 事件冒泡都跟真人一样）。'
      + TARGET_REQUIRED_NOTE
      + ' 给了 outDir 就在点击前后各截一张图，并把 changed 告诉你（对比两张图的字节是否相同），'
      + '验收“点了之后界面变了”用这个最省事。',
    parameters: {
      type: 'object',
      properties: {
        ...TARGET_PROPS,
        selector: { type: 'string', description: 'CSS 选择器，比如 #submit 或 button.primary。' },
        waitMs: { type: 'integer', description: '点完等多久再截图（毫秒），默认 250。' },
        outDir: {
          type: 'string',
          description: '给这个参数就截图（默认目录同上）；不填则只点击不截图。',
        },
        name: { type: 'string', description: '截图文件名，默认 render-<时间戳>.png。' },
        width: { type: 'integer', description: '视口宽，默认 1280。' },
        height: { type: 'integer', description: '视口高，默认 800。' },
        timeoutMs: TIMEOUT_PROP,
      },
      required: ['selector'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          clicked: { type: 'string', description: '被点击的选择器。' },
          x: { type: 'integer', description: '点击位置（视口坐标）。' },
          y: { type: 'integer' },
          path: { type: 'string', description: '点完之后那张截图的绝对路径。' },
          bytes: { type: 'integer' },
          changed: { type: 'boolean', description: '点击前后两张截图是否不同。' },
        },
        required: ['clicked', 'x', 'y'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.path
          ? `已点击 ${value.clicked}（${value.x},${value.y}）；${value.changed ? '界面已变化' : '界面没有变化'}，截图：${value.path}`
          : `已点击 ${value.clicked}（${value.x},${value.y}）`,
      }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: '点击',
      kind: 'other',
      rawInput: args?.selector ?? '',
    }),
    execute(args) {
      return click(args ?? {})
    },
  })
}
