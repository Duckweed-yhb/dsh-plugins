/**
 * 三个工具背后的动作。index.js 只做参数校验与结果包装，真正的活在这里。
 *
 * 每个动作都遵守同一条纪律：**有超时、有 finally、结束时浏览器进程一定不在了。**
 */

import {
  DEFAULT_TIMEOUT_MS,
  capturePng,
  clickInPage,
  evaluateInPage,
  navigate,
  pngSize,
  prepareOutput,
  resolveTarget,
  screenshotViaCli,
  withPage,
} from './render.js'
import { writeFile } from 'node:fs/promises'

/** 视口尺寸兜底与上限：太小没意义，太大 Chrome 会吃光内存。 */
function viewport({ width, height }) {
  const w = Number.isFinite(width) ? Math.trunc(width) : 1280
  const h = Number.isFinite(height) ? Math.trunc(height) : 800
  return {
    width: Math.min(Math.max(w, 64), 4096),
    height: Math.min(Math.max(h, 64), 4096),
  }
}

function timeoutOf(value) {
  return Number.isFinite(value) && value > 0
    ? Math.min(Math.trunc(value), DEFAULT_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS
}

/**
 * 截图：写一个 PNG 到调用方指定目录，返回绝对路径。
 *
 * 普通视口走命令行直出（快、简单）；fullPage 走 CDP（命令行做不到整页）。
 */
export async function screenshot(params = {}) {
  const target = resolveTarget(params)
  const { width, height } = viewport(params)
  const fullPage = params.fullPage === true
  const timeoutMs = timeoutOf(params.timeoutMs)
  const { file } = await prepareOutput({ outDir: params.outDir, name: params.name })

  if (!fullPage) {
    const result = await screenshotViaCli({ target, width, height, outFile: file, timeoutMs })
    return {
      path: file,
      width: result.width,
      height: result.height,
      bytes: result.bytes,
      mode: 'cli',
      fullPage: false,
    }
  }

  const buffer = await withPage({ width, height, timeoutMs }, async ({ page, deadline }) => {
    await navigate(page, target, deadline, params.settleMs ?? 120)
    return capturePng(page, { fullPage: true })
  })
  await writeFile(file, buffer)
  const size = pngSize(buffer)
  return {
    path: file,
    width: size?.width,
    height: size?.height,
    bytes: buffer.length,
    mode: 'cdp',
    fullPage: true,
  }
}

/** 在页面上下文里跑一段 JS，返回 JSON 可序列化的结果。 */
export async function evaluate(params = {}) {
  const script = typeof params.script === 'string' ? params.script : ''
  if (script.trim().length === 0) throw new Error('script 不能为空。')
  const target = resolveTarget(params)
  const { width, height } = viewport(params)
  const timeoutMs = timeoutOf(params.timeoutMs)

  const value = await withPage({ width, height, timeoutMs }, async ({ page, deadline }) => {
    await navigate(page, target, deadline, params.settleMs ?? 50)
    return evaluateInPage(page, script)
  })

  // 页面里可能返回 undefined / 函数 / DOM 节点：统一归一成 JSON 能表达的东西。
  let json = value
  let serializable = true
  if (value === undefined) {
    json = null
    serializable = false
  } else {
    try {
      json = JSON.parse(JSON.stringify(value))
    } catch {
      json = String(value)
      serializable = false
    }
  }
  return { value: json, serializable }
}

/** 按选择器点一次，可选地点完之后顺手截一张图（同一会话里，状态还在）。 */
export async function click(params = {}) {
  const selector = typeof params.selector === 'string' ? params.selector.trim() : ''
  if (selector.length === 0) throw new Error('selector 不能为空。')
  const target = resolveTarget(params)
  const { width, height } = viewport(params)
  const timeoutMs = timeoutOf(params.timeoutMs)
  const waitMs = Number.isFinite(params.waitMs) ? Math.max(0, Math.trunc(params.waitMs)) : 250
  const wantShot = typeof params.outDir === 'string' && params.outDir.trim().length > 0

  const out = wantShot ? await prepareOutput({ outDir: params.outDir, name: params.name }) : null

  const result = await withPage({ width, height, timeoutMs }, async ({ page, deadline }) => {
    await navigate(page, target, deadline, params.settleMs ?? 50)
    const before = wantShot ? await capturePng(page, {}) : null
    const point = await clickInPage(page, selector, waitMs)
    const after = wantShot ? await capturePng(page, {}) : null
    return { point, before, after }
  })

  const payload = { clicked: selector, x: Math.round(result.point.x), y: Math.round(result.point.y) }
  if (out && result.after) {
    await writeFile(out.file, result.after)
    payload.path = out.file
    payload.bytes = result.after.length
    if (result.before) {
      payload.changed = Buffer.compare(result.before, result.after) !== 0
      payload.beforeBytes = result.before.length
    }
  }
  return payload
}
