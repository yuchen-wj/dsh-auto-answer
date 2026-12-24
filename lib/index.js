/**
 * dsh-auto-answer —— DSH 插件适配层。
 *
 * 只在「把 core.js 的函数注册成工具」这一层依赖 DSH 的 API（ctx.tools.register / ctx.logger）。
 *
 *   只读：UI Automation 拿题目结构与选项（不注入任何客户端）
 *   认题干：截图 + Windows 自带 OCR
 *   作答：UIA Invoke/SelectionItem/Toggle 点选项，等价真人点击
 *   题库：<数据目录>/bank.json（见 store.js）
 */
import {
  status, scan, run, redo, applyAnswers, verify, fix, wrongQuestions, windows, treeDump, ocrScreen, clickPoint, readText, fillText
} from './core.js'
import { createHandler, API_PREFIX } from './api.js'
import { generateKnowledge, knowledgeText } from './knowledge.js'

export const name = 'dsh-auto-answer'
export const inject = ['tools', 'webServer']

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
    name: 'quiz_tree',
    description: '诊断：把当前答题窗口的无障碍树写到工作目录 work/tree.json（只读，不点击），用于核对学习通把题目/选项暴露成了什么控件。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await treeDump() }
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
    name: 'quiz_text_read',
    description: '主观题 / 填空题读题：截学习通（或浏览器答题页）窗口做 OCR，返回每行文字和窗口相对坐标。只读，不点任何东西。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() { return await readText() }
  })

  register({
    name: 'quiz_text_fill',
    description: '主观题 / 填空题填答案：把给定文字逐字输入作答框或填空框，可一次填多个空（fields）。x、y 可省略，默认从上次读题自动点到编辑器里；用了就传窗口相对坐标。只填，不提交/不点暂存。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要填的答案文字（单个框）' },
        x: { type: 'number', description: '可选：作答框内的点击点（窗口相对 X）。省略则自动定位' },
        y: { type: 'number', description: '可选：作答框内的点击点（窗口相对 Y）。省略则自动定位' },
        clear: { type: 'boolean', description: '填入前先清空该框已有内容（默认 true）' },
        fields: {
          type: 'array',
          description: '多个填空框：[{x,y,text}]。x、y 是窗口相对坐标，可省略其中任意一个框的坐标（会走自动定位）',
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
        dryRun: { type: 'boolean', description: '只报告会点击哪里、输入多少字，不实际点击/输入' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      return await fillText({ text: a.text, x: a.x, y: a.y, clear: a.clear, fields: a.fields, dryRun: !!a.dryRun })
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

  register({
    name: 'quiz_knowledge_list',
    description: '翻阅题库里的知识点总结（可按关键词过滤），只读。知识点存在题库 bank.json 里，和题目一起管理。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '可选：关键词，匹配标题/内容/标签' }
      }
    },
    output: TEXT_OUT,
    async execute(args) { return knowledgeText(args && args.query) }
  })

  register({
    name: 'quiz_knowledge_generate',
    description: '让模型把题库里的题目提炼成带科目的知识点总结，默认再联网搜索资料核对一遍，并保存进题库，之后在左侧栏「自应答」入口的「知识点」页随时翻阅。不传 ids 就总结全部题目；会自动分批，输出过长时自动拆小再试。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：只总结这些题目 id（来自 quiz_knowledge_list / 面板里的题目）'
        },
        replace: { type: 'boolean', description: '可选：先清空已总结的全部知识点再重来（只在总结全部时生效）' },
        webSearch: { type: 'boolean', description: '可选：总结后用联网搜索核对资料（默认 true）。没有联网服务时会自动退回只用题目总结' },
        webLimit: { type: 'integer', description: '可选：最多对多少条知识点做联网校核，默认 40' },
        hint: { type: 'string', description: '可选：给模型的额外要求，例如「只列易错点」' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      const r = await generateKnowledge(ctx, { ids: a.ids, replace: !!a.replace, hint: a.hint, webSearch: a.webSearch !== false, webLimit: a.webLimit })
      const titles = r.knowledge.slice(-Math.min(r.generated, 40)).map((k) => '· ' + k.title).join('\n')
      const web = r.web && r.web.available
        ? `联网校核：检索 ${r.web.searched} 条，校订 ${r.web.verified} 条，失败 ${r.web.errors} 条。`
        : `联网校核：${r.web && r.web.error ? r.web.error : '未启用'}。`
      return `已处理 ${r.questions} 道题，生成/更新 ${r.generated} 条知识点（模型：${r.route}），题库现共 ${r.knowledge.length} 条。\n${web}\n` + titles
    }
  })

  // 左侧栏面板的同源接口：没有 webServer 的宿主自动跳过
  const service = (name) => {
    try {
      const v = typeof ctx.get === 'function' ? ctx.get(name) : undefined
      return v ?? ctx[name]
    } catch { return undefined }
  }
  const webServer = (ctx.webServer || service('webServer'))
  if (webServer && typeof webServer.register === 'function' && typeof ctx.effect === 'function') {
    ctx.effect(() => webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: createHandler(ctx)
    }), 'dsh-auto-answer: http')
    log('info', '面板接口已注册：' + API_PREFIX)
  } else {
    log('warn', '没有可用的 webServer，面板接口未注册')
  }

  log('info', '答题自动填充已加载：只填充，不提交')
}
