#!/usr/bin/env node
/**
 * MCP 适配层（stdio JSON-RPC）—— 可选的统一入口。
 *
 * 为什么要有这一层：
 *   主用法是 cordis 插件（lib/index.js，DSH / koishi 系）。
 *   MCP 是另一种把同样能力交出去的方式：DSH 自己也认 MCP 连接器，
 *   写集成时有现成的 stdio 服务可以直接挂，不用自己去起 powershell。
 *
 * 协议：JSON-RPC 2.0，一行一条消息，stdin 读、stdout 写。
 * 纪律：stdout 只能出现协议消息，日志一律走 stderr —— 混进一行普通文本就会把客户端搞崩。
 *
 * 不用任何第三方依赖：MCP 的 stdio 传输就是换行分隔的 JSON，自己实现比装包省事。
 */
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG = JSON.parse(readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'))

// 只有工具调用时才加载引擎相关模块：initialize / tools/list 不该去碰 powershell
const core = await import(pathToFileURL(path.join(HERE, '..', 'lib', 'core.js')).href)

const SERVER_INFO = { name: 'dsh-auto-answer', version: PKG.version }
const DEFAULT_PROTOCOL = '2024-11-05'

const answersSchema = {
  type: 'array',
  description: '要校验/修正的题：[{n:题号, letters:["A","C"]}]，只写这几题，别整页重来',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['n', 'letters'],
    properties: {
      n: { type: 'integer' },
      letters: { type: 'array', items: { type: 'string' } }
    }
  }
}

const TOOLS = [
  {
    name: 'quiz_status',
    description: '看答题页状态：选了哪个窗口、本页多少题、这页作答过没有、题库多少条。只读，不动页面。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: () => core.status()
  },
  {
    name: 'quiz_windows',
    description: '诊断：列出每个可见窗口暴露了多少元素 / Document / 单选复选框。窗口选不中、或怀疑是无障碍树没开时先跑这个。不做任何动作。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: () => core.windows()
  },
  {
    name: 'quiz_scan',
    description: '整页扫描：单向下滚一遍，读回每题题型、题干（OCR）和选项（无障碍树），并报告步长是否偏大。只读不点，慢（约 0.9 秒/题）。长任务会往 work/progress.txt 写心跳，卡住时先看它。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999；不知道题数就让它自己收口，别硬传 999' },
        full: { type: 'boolean', description: '是否返回每题完整题干与选项（默认只返回摘要）' }
      }
    },
    run: (a) => core.scan({ from: a.from, to: a.to, full: !!a.full })
  },
  {
    name: 'quiz_run',
    description: '题库一键作答：扫描 → 题库匹配 → 按答案点选 → 逐题回读。这页已作答过会拒绝重扫（除非 force）。只填充，永不点提交。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999' },
        dryRun: { type: 'boolean', description: '只算不点，用来先看匹配结果' },
        threshold: { type: 'number', description: '匹配阈值，默认 0.86' },
        force: { type: 'boolean', description: '即使已作答也整页重扫重填（默认 false）' }
      }
    },
    run: (a) => core.run({ from: a.from, to: a.to, dryRun: !!a.dryRun, threshold: a.threshold, force: !!a.force })
  },
  {
    name: 'quiz_apply',
    description: '按给定答案整题点选（自己判答案、或首次作答时用）。answers 是 [{n:题号, letters:["A","C"]}]。一次把全部题号传进来即可，不必分批。只填充，不提交。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['answers'],
      properties: {
        answers: answersSchema,
        dryRun: { type: 'boolean', description: '只打印不点选' }
      }
    },
    run: async (a) => {
      if (a.dryRun) {
        const list = Array.isArray(a.answers) ? a.answers : []
        return `预演：将点击 ${list.length} 题\n` + list.map((p) => `#${p.n} ${(p.letters || []).join('')}`).join('\n')
      }
      return core.applyAnswers(a.answers)
    }
  },
  {
    name: 'quiz_verify',
    description: '增量校验：只跳到给定题号，读当前选择并与期望答案比对，一个选项都不点。重做前先看哪几题不对。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['answers'],
      properties: { answers: answersSchema }
    },
    run: (a) => core.verify(a.answers)
  },
  {
    name: 'quiz_fix',
    description: '增量修正：只跳到给定题号，已选对的原样跳过，只点不一致的那几题并回读校验。只填充，不提交。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['answers'],
      properties: { answers: answersSchema }
    },
    run: (a) => core.fix(a.answers)
  },
  {
    name: 'quiz_redo',
    description: '在当前页找「重做 / 再做一次 / 重新练习」按钮并点击（可先 dryRun 只看候选）。提交/交卷永远是黑名单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { dryRun: { type: 'boolean', description: '只列出候选按钮，不点' } }
    },
    run: (a) => core.redo({ dryRun: !!a.dryRun })
  },
  {
    name: 'quiz_wrong',
    description: '读批改结果页的文本（只读，不动页面），列出「我的答案 ≠ 正确答案」的题号和正确答案。批改页不可点，改答案要先重做。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: () => core.wrongQuestions()
  },
  {
    name: 'quiz_shot',
    description: '图像模式：截当前目标窗口（优先浏览器）整屏 OCR，返回每行文本 + 窗口相对坐标。网页层不暴露无障碍时用它看题。只读。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: () => core.ocrScreen()
  },
  {
    name: 'quiz_click',
    description: '图像模式：在目标窗口内按窗口相对坐标点一下（左键）。x/y 取自 quiz_shot 的行坐标；点击前会先把目标窗口抢到前台，抢不到就拒绝点击。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        x: { type: 'number', description: '窗口内相对 X' },
        y: { type: 'number', description: '窗口内相对 Y' },
        dryRun: { type: 'boolean', description: '只打印，不实际点击' }
      }
    },
    run: (a) => core.clickPoint({ x: a.x, y: a.y, dryRun: !!a.dryRun })
  },
  {
    name: 'quiz_text_read',
    description: '主观题 / 填空题读题：截学习通（或浏览器答题页）窗口做 OCR，返回每行文字和窗口相对坐标。只读，不点任何东西。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: () => core.readText()
  },
  {
    name: 'quiz_text_fill',
    description: '主观题 / 填空题填答案：逐字输入作答框/填空框，可一次填多个空（fields）。x、y 可省略，默认自动定位编辑器；只填，不提交。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要填的答案文字（单个框）' },
        x: { type: 'number', description: '可选：作答框内的点击点（窗口相对 X）' },
        y: { type: 'number', description: '可选：作答框内的点击点（窗口相对 Y）' },
        clear: { type: 'boolean', description: '填入前清空已有内容（默认 true）' },
        fields: {
          type: 'array',
          description: '多个填空框：[{x,y,text}]',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              text: { type: 'string' },
              clear: { type: 'boolean' }
            }
          }
        },
        dryRun: { type: 'boolean', description: '只报告落点，不点击不输入' }
      }
    },
    run: (a) => core.fillText({ text: a.text, x: a.x, y: a.y, clear: a.clear, fields: a.fields, dryRun: !!a.dryRun })
  }
]

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
}

function toolResult(text, isError = false) {
  return { content: [{ type: 'text', text: String(text ?? '') }], ...(isError ? { isError: true } : {}) }
}

/** 「引擎报错」这类不算协议错误，是工具执行失败：用 isError 告诉模型，别让它以为连接坏了 */
function looksLikeFailure(text) {
  const s = String(text || '')
  return /引擎报错|扫描失败|没找到像答题页的窗口/.test(s)
}

async function handle(message) {
  const { id, method, params } = message || {}

  switch (method) {
    case 'initialize': {
      const asked = params && typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      reply(id, {
        protocolVersion: asked || DEFAULT_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          '操作屏幕上已经打开的答题页：只读取题目与选项、只填充答案，永不点提交/交卷。' +
          '窗口选不中时先调 quiz_windows 看无障碍树。'
      })
      return
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return
    case 'ping':
      reply(id, {})
      return
    case 'tools/list':
      reply(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
      return
    case 'resources/list':
      reply(id, { resources: [] })
      return
    case 'prompts/list':
      reply(id, { prompts: [] })
      return
    case 'tools/call': {
      const name = params && params.name
      const tool = BY_NAME.get(name)
      if (!tool) { fail(id, -32602, `未知工具：${name}`); return }
      try {
        const text = await tool.run((params && params.arguments) || {})
        reply(id, toolResult(text, looksLikeFailure(text)))
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        reply(id, toolResult('工具执行失败：' + msg, true))
      }
      return
    }
    default:
      // 通知没有 id，不该回包
      if (id !== undefined && id !== null) fail(id, -32601, `不支持的方法：${method}`)
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
let queue = Promise.resolve()   // 串行处理：同一个窗口不能被并发操作
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    fail(null, -32700, 'JSON 解析失败')
    return
  }
  queue = queue.then(() => handle(message)).catch((error) => {
    process.stderr.write('[dsh-auto-answer-mcp] handler error: ' + (error instanceof Error ? error.stack : String(error)) + '\n')
  })
})

rl.on('close', () => {
  queue.finally(() => process.exit(0))
})
