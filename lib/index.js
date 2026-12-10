/**
 * xuexitong-auto-answer —— cordis 适配层（DSH / koishi 系宿主用）。
 *
 * 只在「把 core.js 的函数注册成工具」这一层依赖宿主 API（ctx.tools.register / ctx.logger）。
 * 换宿主（WorkBuddy、其他 agent 框架）就换这一层；逻辑、引擎、题库都不用动，
 * 没有插件机制的宿主直接跑命令行：node bin/xxt.mjs <命令>。
 *
 *   只读：UI Automation 拿题目结构与选项（不注入客户端）
 *   认题干：截图 + Windows 自带 OCR
 *   作答：UIA Invoke/SelectionItem/Toggle 点选项，等价真人点击
 *   题库：<数据目录>/auto-answer/bank.json（见 store.js）
 */
import {
  status, scan, run, applyAnswers, verify, fix
} from './core.js'

export const name = 'xuexitong-answer'
export const inject = ['tools']

const TEXT_OUT = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: String(value) }]
}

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

export function apply(ctx) {
  const logger = (() => {
    try { return typeof ctx.logger === 'function' ? ctx.logger('xuexitong-answer') : ctx.logger } catch { return null }
  })()
  const log = (level, msg) => { try { logger?.[level]?.(msg) } catch { } }

  const register = (def) => {
    try { return ctx.tools.register(def) } catch (error) {
      if (error instanceof Error && /already|duplicate|exists/i.test(error.message)) return () => { }
      throw error
    }
  }

  register({
    name: 'xxt_status',
    description: '看学习通答题页状态：窗口在不在、这页多少题、这页作答过没有、题库多少条。只读，不动页面。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await status() }
  })

  register({
    name: 'xxt_scan',
    description: '整页扫描学习通答题页：单向下滚一遍，读回每道题的题型、题干（OCR）和选项（无障碍树），保证覆盖率。只读不点。慢（约 0.9 秒/题），这页已作答时不要用它。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999' },
        full: { type: 'boolean', description: '是否返回每道题的完整题干与选项（默认只返回摘要）' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      return await scan({ from: a.from, to: a.to, full: !!a.full })
    }
  })

  register({
    name: 'xxt_run',
    description: '题库一键作答：整页扫描 → 题库匹配 → 按答案点选 → 逐题回读。这页已作答过会拒绝重扫（除非 force）。只填充，永不点提交。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999' },
        dryRun: { type: 'boolean', description: '只算不点，用来先看匹配结果' },
        threshold: { type: 'number', description: '匹配阈值，默认 0.86' },
        force: { type: 'boolean', description: '即使这页已作答也整页重扫重填（默认 false）' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      const out = await run({ from: a.from, to: a.to, dryRun: !!a.dryRun, threshold: a.threshold, force: !!a.force })
      if (a.force === undefined) log('debug', '题库作答')
      return out
    }
  })

  register({
    name: 'xxt_verify',
    description: '增量校验：只跳到给定题号，读页面上的当前选择并与期望答案比对，一个选项都不点。重做前先看哪几题不对，别整页重扫。',
    parameters: { type: 'object', additionalProperties: false, required: ['answers'], properties: { answers: answersSchema } },
    output: TEXT_OUT,
    async execute(args) { return await verify(args && args.answers) }
  })

  register({
    name: 'xxt_fix',
    description: '增量修正：只跳到给定题号，已选对的原样跳过，只点不一致的那几题并回读校验。只填充，不提交。重做优先用它。',
    parameters: { type: 'object', additionalProperties: false, required: ['answers'], properties: { answers: answersSchema } },
    output: TEXT_OUT,
    async execute(args) { return await fix(args && args.answers) }
  })

  register({
    name: 'xxt_apply',
    description: '按给定答案整题点选（自己判断答案、或首次作答时用）。answers 是 [{n:题号, letters:["A","C"]}]。只填充，不提交。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['answers'],
      properties: {
        answers: answersSchema,
        dryRun: { type: 'boolean', description: '只打印不点选' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const answers = Array.isArray(args && args.answers) ? args.answers : []
      if (!answers.length) return '没有给答案。'
      if (args && args.dryRun) {
        return `预演：将点击 ${answers.length} 题\n` + answers.map((p) => `#${p.n} ${(p.letters || []).join('')}`).join('\n')
      }
      return await applyAnswers(answers)
    }
  })

  log('info', '学习通答题已加载：只填充，不提交')
}
