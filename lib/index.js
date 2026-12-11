/**
 * dsh-auto-answer —— cordis 适配层（DSH / koishi 系宿主用）。
 *
 * 只在「把 core.js 的函数注册成工具」这一层依赖宿主 API（ctx.tools.register / ctx.logger）。
 * 换宿主就换这一层；逻辑、引擎、题库都不用动，没有插件机制的宿主直接跑命令行：
 *   node bin/quiz.mjs <命令>
 *
 *   只读：UI Automation 拿题目结构与选项（不注入任何客户端）
 *   认题干：截图 + Windows 自带 OCR
 *   作答：UIA Invoke/SelectionItem/Toggle 点选项，等价真人点击
 *   题库：<数据目录>/bank.json（见 store.js）
 */
import {
  status, scan, run, redo, applyAnswers, verify, fix, wrongQuestions, windows, ocrScreen, clickPoint
} from './core.js'

export const name = 'dsh-auto-answer'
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
    try { return typeof ctx.logger === 'function' ? ctx.logger('dsh-auto-answer') : ctx.logger } catch { return null }
  })()
  const log = (level, msg) => { try { logger?.[level]?.(msg) } catch { } }

  const register = (def) => {
    try { return ctx.tools.register(def) } catch (error) {
      if (error instanceof Error && /already|duplicate|exists/i.test(error.message)) return () => { }
      throw error
    }
  }

  register({
    name: 'quiz_status',
    description: '看答题页状态：哪个窗口被选中、这页多少题、这页作答过没有、题库多少条。只读，不动页面。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await status() }
  })

  register({
    name: 'quiz_windows',
    description: '诊断：列出每个可见窗口暴露了什么（元素数 / Document 数 / 单选复选框数）。窗口选不中、或者怀疑是无障碍树没开时，先看这个。不做任何动作。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await windows() }
  })

  register({
    name: 'quiz_scan',
    description: '整页扫描：单向下滚一遍，读回每道题的题型、题干（OCR）和选项（无障碍树），保证覆盖率并报告步长是否偏大。只读不点，慢（约 0.9 秒/题）。长任务会往 work/progress.txt 写心跳，卡住时先看它。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999；不知道题数就让它自己收口，别硬传 999' },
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
    name: 'quiz_run',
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
      return await run({ from: a.from, to: a.to, dryRun: !!a.dryRun, threshold: a.threshold, force: !!a.force })
    }
  })

  register({
    name: 'quiz_verify',
    description: '增量校验：只跳到给定题号，读页面上的当前选择并与期望答案比对，一个选项都不点。重做前先看哪几题不对。一次把全部题号传进来，不必分批。',
    parameters: { type: 'object', additionalProperties: false, required: ['answers'], properties: { answers: answersSchema } },
    output: TEXT_OUT,
    async execute(args) { return await verify(args && args.answers) }
  })

  register({
    name: 'quiz_fix',
    description: '增量修正：只跳到给定题号，已选对的原样跳过，只点不一致的那几题并回读校验。一次把全部题号传进来，不必分批。只填充，不提交。',
    parameters: { type: 'object', additionalProperties: false, required: ['answers'], properties: { answers: answersSchema } },
    output: TEXT_OUT,
    async execute(args) { return await fix(args && args.answers) }
  })

  register({
    name: 'quiz_apply',
    description: '按给定答案整题点选（自己判答案、或首次作答时用）。answers 是 [{n:题号, letters:["A","C"]}]。一次把全部题号传进来即可，不必分批。只填充，不提交。',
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

  register({
    name: 'quiz_wrong',
    description: '读批改结果页的文本（只读，不动页面），列出「我的答案 ≠ 正确答案」的题号和正确答案。批改页不可点，改答案要先重做。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await wrongQuestions() }
  })

  register({
    name: 'quiz_shot',
    description: '图像模式：截当前目标窗口（优先浏览器）做整屏 OCR，返回每行文本+坐标。网页层不暴露无障碍时用它看题。只读。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await ocrScreen() }
  })

  register({
    name: 'quiz_click',
    description: '图像模式：在目标窗口内按窗口相对坐标点一下（左键）。x、y 来自 quiz_shot 的行坐标；dryRun 只打印不点。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        x: { type: 'number', description: '窗口内相对 X' },
        y: { type: 'number', description: '窗口内相对 Y' },
        dryRun: { type: 'boolean', description: '只打印，不实际点击' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      return await clickPoint({ x: a.x, y: a.y, dryRun: !!a.dryRun })
    }
  })

  register({
    name: 'quiz_redo',    description: '在当前页找「重做 / 再做一次 / 重新练习」按钮并点击（可先 dryRun 只看候选）。提交/交卷永远是黑名单，不会点。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { dryRun: { type: 'boolean', description: '只列出候选按钮，不点' } }
    },
    output: TEXT_OUT,
    async execute(args) {
      return await redo({ dryRun: !!(args && args.dryRun) })
    }
  })

  log('info', '答题自动填充已加载：只填充，不提交')
}
