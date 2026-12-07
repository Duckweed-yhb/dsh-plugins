/**
 * browser-render 的核心：借系统 Chrome（或 Edge）的无头模式做三件事——
 * 截图、在页面里跑一段 JS、按选择器点一次。
 *
 * 设计约束（这些是这一版存在的理由，改代码前先读）：
 * 1. **零运行时依赖**：只用 node 内置模块 + 全局 WebSocket（Node ≥ 22 自带），不引 Playwright。
 * 2. **进程必须收干净**：每个实例都用独立临时 profile 目录，结束后 taskkill /T /F 整棵树，
 *    再删临时目录。任何一条路径（成功、异常、超时）都走 finally。
 * 3. **必须有超时**：默认 30 秒，到点先杀进程再抛错，绝不允许挂死调用方。
 * 4. **不往工作区丢垃圾**：临时 profile 一律在系统 temp 下，名字带 dsh-browser-render- 前缀。
 */

import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 任何一次渲染的硬上限。 */
export const DEFAULT_TIMEOUT_MS = 30_000

/** 可用的浏览器可执行文件，按优先级。DSH_BROWSER_PATH 可覆盖。 */
const BROWSER_CANDIDATES = [
  process.env.DSH_BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

/** 找出一个可用的浏览器可执行文件。 */
export function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (typeof candidate === 'string' && candidate.length > 0 && existsSync(candidate)) {
      return candidate
    }
  }
  throw new Error(
    '找不到 Chrome / Edge 可执行文件。装一个 Chrome，或把环境变量 DSH_BROWSER_PATH 指到浏览器 exe。',
  )
}

/** 把 url / htmlFile 归一成一个能交给浏览器的地址。 */
export function resolveTarget({ url, htmlFile }) {
  const hasUrl = typeof url === 'string' && url.trim().length > 0
  const hasFile = typeof htmlFile === 'string' && htmlFile.trim().length > 0
  if (hasUrl === hasFile) {
    throw new Error('url 和 htmlFile 必须二选一（都给或都不给都不行）。')
  }
  if (hasUrl) {
    const trimmed = url.trim()
    if (/^(https?|file|data|about):/i.test(trimmed)) return trimmed
    throw new Error(`不认识的 url 协议：${trimmed}（只支持 http/https/file/data/about）`)
  }
  const filePath = resolve(htmlFile.trim())
  if (!existsSync(filePath)) throw new Error(`htmlFile 不存在：${filePath}`)
  return pathToFileURL(filePath).href
}

/** 建一个一次性的临时 profile 目录。 */
function makeTempProfile() {
  const base = mkdtempSync(join(tmpdir(), 'dsh-browser-render-'))
  return { dir: base, profile: join(base, 'profile') }
}

/** 删掉临时目录（尽力而为，Windows 上偶尔有句柄延迟）。 */
function removeTempProfile(temp) {
  if (!temp?.dir) return
  try {
    rmSync(temp.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 })
  } catch {
    // 删不掉不致命：目录在系统 temp 下，系统会回收；不能因此让工具调用失败。
  }
}

/** 杀掉整个进程树（Chrome 会带一堆子进程）。 */
function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch {
      // 进程已经没了就忽略
    }
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // 已经退出
    }
  }
}

/** 从 PNG 头部读出宽高（IHDR 固定在第 16..24 字节）。 */
export function pngSize(buffer) {
  if (buffer.length < 24) return null
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

/** 用一个 deadline 包住一个 Promise：到点先执行 onExpire 再抛错。 */
function withDeadline(promise, deadline, label, onExpire, limitMs = DEFAULT_TIMEOUT_MS) {
  const remaining = deadline - Date.now()
  if (remaining <= 0) {
    onExpire?.()
    return Promise.reject(new Error(`${label}超时：超过 ${Math.round(limitMs / 1000)} 秒没完成，已杀掉浏览器。`))
  }
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      onExpire?.()
      reject(new Error(`${label}超时：超过 ${Math.round(limitMs / 1000)} 秒没完成，已杀掉浏览器。`))
    }, remaining)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** 等文件里出现匹配串（Chrome 把 DevTools 地址写到 stderr，我们把它重定向进文件）。 */
async function waitForFileMatch(filePath, pattern, deadline) {
  for (;;) {
    let text = ''
    try {
      text = readFileSync(filePath, 'utf8')
    } catch {
      // 文件还没建出来
    }
    const match = text.match(pattern)
    if (match) return match
    if (Date.now() > deadline) throw new Error('等不到 DevTools 监听地址（浏览器可能没起来）。')
    await new Promise((r) => setTimeout(r, 50))
  }
}

/**
 * 第一步：命令行直出截图。
 *
 * 够快、够简单，缺点是不能 fullPage、也没法在页面里做别的事。fullPage 走 CDP 那条路。
 */
export async function screenshotViaCli({
  target,
  width,
  height,
  outFile,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  settleMs = 0,
}) {
  const executable = findBrowser()
  const temp = makeTempProfile()
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    `--user-data-dir=${temp.profile}`,
    `--window-size=${width},${height}`,
    `--screenshot=${outFile}`,
    ...(settleMs > 0 ? [`--virtual-time-budget=${settleMs}`] : []),
    target,
  ]

  let child
  try {
    child = spawn(executable, args, {
      stdio: ['ignore', 'ignore', 'ignore'],
      windowsHide: true,
    })
    await withDeadline(
      new Promise((resolvePromise, rejectPromise) => {
        child.once('error', rejectPromise)
        child.once('exit', (code) => resolvePromise(code))
      }),
      Date.now() + timeoutMs,
      '截图',
      () => killTree(child?.pid),
      timeoutMs,
    )
  } finally {
    killTree(child?.pid)
    removeTempProfile(temp)
  }

  if (!existsSync(outFile)) throw new Error('浏览器没产出截图文件。')
  const buffer = readFileSync(outFile)
  const size = pngSize(buffer)
  return { file: outFile, bytes: buffer.length, width: size?.width, height: size?.height }
}

/** 极简 CDP 客户端：一条 WebSocket，按 id 收结果，按 method 派事件。 */
class CdpConnection {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Set()
    this.closed = false
    socket.addEventListener('message', (event) => this.#onMessage(event))
    socket.addEventListener('close', () => {
      this.closed = true
      for (const { reject } of this.pending.values()) reject(new Error('CDP 连接已关闭。'))
      this.pending.clear()
    })
  }

  #onMessage(event) {
    let message
    try {
      message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
    } catch {
      return
    }
    if (message.id !== undefined) {
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(String(message.error.message || 'CDP 错误')))
      else entry.resolve(message.result)
      return
    }
    for (const listener of this.listeners) listener(message)
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭。'))
    const id = ++this.nextId
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise })
      try {
        this.socket.send(JSON.stringify(payload))
      } catch (error) {
        this.pending.delete(id)
        rejectPromise(error)
      }
    })
  }

  onEvent(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  close() {
    try {
      this.socket.close()
    } catch {
      // 忽略
    }
  }
}

/** 起一个带 remote-debugging 的 headless 浏览器，等它把 ws 地址打进 stderr 文件。 */
async function launchDevtoolsBrowser(deadline) {
  const executable = findBrowser()
  const temp = makeTempProfile()
  const logPath = join(temp.dir, 'chrome.log')
  const fd = openSync(logPath, 'w')
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${temp.profile}`,
    'about:blank',
  ]

  let child
  try {
    child = spawn(executable, args, {
      stdio: ['ignore', 'ignore', fd],
      windowsHide: true,
    })
    const match = await waitForFileMatch(logPath, /DevTools listening on (ws:\/\/\S+)/, deadline)
    const socket = new WebSocket(match[1])
    await new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(
        () => rejectPromise(new Error('连不上 CDP WebSocket。')),
        Math.max(1, deadline - Date.now()),
      )
      socket.addEventListener('open', () => {
        clearTimeout(timer)
        resolvePromise()
      })
      socket.addEventListener('error', () => {
        clearTimeout(timer)
        rejectPromise(new Error('连不上 CDP WebSocket。'))
      })
    })
    return { child, temp, cdp: new CdpConnection(socket), logPath }
  } catch (error) {
    killTree(child?.pid)
    removeTempProfile(temp)
    throw error
  } finally {
    closeSync(fd)
  }
}

/**
 * 第二步的主干：起浏览器 → 开一个页面 target → 交给回调用 → 不管怎样都收干净。
 *
 * @param options.width / options.height - 视口尺寸（CSS 像素）。
 * @param options.timeoutMs - 整个会话的硬上限。
 * @param use - ({ page, cdp, targetId }) => Promise，page.send 已绑定 sessionId。
 */
export async function withPage(options, use) {
  const { width = 1280, height = 800, timeoutMs = DEFAULT_TIMEOUT_MS } = options
  const deadline = Date.now() + timeoutMs
  let launch
  let targetId
  try {
    launch = await launchDevtoolsBrowser(deadline)
    const { cdp } = launch
    const created = await withDeadline(
      cdp.send('Target.createTarget', { url: 'about:blank' }),
      deadline,
      '开页面',
      () => killTree(launch?.child?.pid),
      timeoutMs,
    )
    targetId = created.targetId
    const attached = await withDeadline(
      cdp.send('Target.attachToTarget', { targetId, flatten: true }),
      deadline,
      '连页面',
      () => killTree(launch?.child?.pid),
      timeoutMs,
    )
    const sessionId = attached.sessionId
    const page = {
      sessionId,
      send: (method, params) => cdp.send(method, params, sessionId),
      /** 订阅本页面的 CDP 事件；返回退订函数。 */
      on(method, handler) {
        return cdp.onEvent((message) => {
          if (message.sessionId === sessionId && message.method === method) handler(message.params)
        })
      },
    }
    await withDeadline(page.send('Page.enable'), deadline, '开 Page 域', undefined, timeoutMs)
    await withDeadline(page.send('Runtime.enable'), deadline, '开 Runtime 域', undefined, timeoutMs)
    await withDeadline(
      page.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      }),
      deadline,
      '设视口',
      undefined,
      timeoutMs,
    )
    return await withDeadline(
      use({ page, cdp, targetId, deadline }),
      deadline,
      '页面操作',
      // 超时这条路上没人会来收尾了，直接杀，finally 里再兜一层。
      () => killTree(launch?.child?.pid),
      timeoutMs,
    )
  } finally {
    try {
      launch?.cdp?.close()
    } catch {
      // 忽略
    }
    killTree(launch?.child?.pid)
    removeTempProfile(launch?.temp)
  }
}

/** 导航到目标并等 load 事件。 */
export async function navigate(page, target, deadline, settleMs = 0) {
  let off = () => {}
  let timer
  const loaded = new Promise((resolvePromise) => {
    const done = () => {
      off()
      clearTimeout(timer)
      resolvePromise()
    }
    off = page.on('Page.loadEventFired', done)
    // 有些页面（about:/data:）不会发 load 事件，兜一个上限，别把调用方挂死。
    timer = setTimeout(done, Math.max(1, Math.min(deadline - Date.now(), 10_000)))
  })
  await page.send('Page.navigate', { url: target })
  await loaded
  if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs))
  return page
}

/** 截一张图（CDP 路径，支持 fullPage 与精确视口）。 */
export async function capturePng(page, { fullPage = false } = {}) {
  const params = { format: 'png', fromSurface: true, captureBeyondViewport: fullPage }
  if (fullPage) {
    const metrics = await page.send('Page.getLayoutMetrics')
    const size = metrics.cssContentSize ?? metrics.contentSize
    params.clip = {
      x: 0,
      y: 0,
      width: Math.ceil(size.width),
      height: Math.ceil(size.height),
      scale: 1,
    }
  }
  const { data } = await page.send('Page.captureScreenshot', params)
  return Buffer.from(data, 'base64')
}

/** 在页面里跑一段 JS，返回可 JSON 化的值。 */
export async function evaluateInPage(page, expression) {
  const { result, exceptionDetails } = await page.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (exceptionDetails) {
    const text = exceptionDetails.exception?.description || exceptionDetails.text || '页面里的 JS 抛错了'
    throw new Error(text)
  }
  return result?.value
}

/** 按选择器点一次（真实鼠标事件，不是 el.click()）。 */
export async function clickInPage(page, selector, waitMs) {
  const { root } = await page.send('DOM.getDocument', { depth: -1, pierce: true })
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector })
  if (!nodeId) throw new Error(`选择器没匹配到元素：${selector}`)
  const box = await page.send('DOM.getBoxModel', { nodeId })
  const quad = box.model?.border
  if (!quad || quad.length < 8) throw new Error(`元素没有可见盒子（可能是 display:none）：${selector}`)
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  const x = (Math.min(...xs) + Math.max(...xs)) / 2
  const y = (Math.min(...ys) + Math.max(...ys)) / 2
  const base = { x, y, button: 'left', clickCount: 1 }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base })
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
  return { x, y }
}

/** 返回当前 Node 运行时能不能用全局 WebSocket（诊断用）。 */
export function webSocketAvailable() {
  return typeof WebSocket === 'function'
}

/** 截图默认落盘目录：统一放这里，别散在 temp 和仓库里。DSH_SHOTS_DIR 可覆盖。 */
export const DEFAULT_OUT_DIR = (() => {
  const fromEnv = process.env.DSH_SHOTS_DIR
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) return fromEnv.trim()
  return 'E:\\DeepseekHarness\\dsh-data\\bot\\workspace\\shots'
})()

/** 把输出路径整理成绝对路径，并确保目录存在。 */
export async function prepareOutput({ outDir, name }) {
  const dir = resolve(outDir && outDir.trim().length > 0 ? outDir : DEFAULT_OUT_DIR)
  await mkdir(dir, { recursive: true })
  const fileName = typeof name === 'string' && name.trim().length > 0
    ? name.trim()
    : `render-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
  const file = isAbsolute(fileName) ? fileName : join(dir, fileName)
  return { dir, file }
}
