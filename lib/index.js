/**
 * dsh-auto-answer —— 宿主半。
 *
 *   只读：UI Automation 拿题目结构与选项（不注入客户端）
 *   认题干：截图 + Windows 自带 OCR
 *   作答：UIA Invoke/SelectionItem/Toggle 点选项，等价真人点击
 *   题库：<DSH_HOME>/auto-answer/bank.json
 *
 * 这些工具跑在 DSH 主进程里，再由它拉起 powershell 子进程，
 * 所以不需要沙箱放行、不弹审批；执行前请自行确认窗口确实是学习通答题页。
 */
import { readJson, writeJson, readBank, bankPath, workDir, ensure } from './store.js'
import { runEngine, workFile } from './engine.js'
import { buildIndex, matchQuestion } from './match.js'

export const name = 'auto-answer'
export const inject = ['tools']

const TEXT_OUT = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: String(value) }]
}

function num(v, fallback) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function digest(questions, full) {
  if (!questions.length) return '没有读到题目。'
  const byType = questions.reduce((acc, q) => { acc[q.type || '?'] = (acc[q.type || '?'] || 0) + 1; return acc }, {})
  const head = `共 ${questions.length} 题（` + Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(' / ') + '）'
  if (!full) return head
  const lines = questions.map((q) => {
    const opts = (q.options || []).map((o) => `${o.letter}${o.text}`).join(' | ')
    return `#${q.n} [${q.type}] ${String(q.stem || '').replace(/\s+/g, '')}\n   ${opts}`
  })
  return head + '\n' + lines.join('\n')
}

function reportPlan(results) {
  const ok = results.filter((r) => r.status === 'hit' && r.letters.length).length
  const amb = results.filter((r) => r.status === 'ambiguous').length
  const miss = results.filter((r) => r.status === 'miss' || r.status === 'empty' || r.status === 'unmappable').length
  const lines = results
    .filter((r) => r.status !== 'hit' || !r.letters.length)
    .map((r) => `  #${r.n} ${r.status} ${r.score} ${r.note || ''}`.trim())
  return `可答 ${ok} 题，疑似 ${amb} 题，未命中 ${miss} 题` + (lines.length ? '\n' + lines.slice(0, 40).join('\n') : '')
}

export function apply(ctx) {
  const logger = (() => {
    try { return typeof ctx.logger === 'function' ? ctx.logger('auto-answer') : ctx.logger } catch { return null }
  })()
  const log = (level, msg) => { try { logger?.[level]?.(msg) } catch { } }

  const register = (def) => {
    try { return ctx.tools.register(def) } catch (error) {
      if (error instanceof Error && /already|duplicate|exists/i.test(error.message)) return () => { }
      throw error
    }
  }

  async function scanQuestions(from, to) {
    ensure(workDir())
    const r = await runEngine({
      action: 'pass',
      args: { From: from, To: to, OutJson: 'scan.json' },
      timeoutMs: 1_200_000
    })
    if (!r.ok) return { error: r.message + '\n' + (r.stdout || '') + (r.stderr || '') }
    const questions = readJson(workFile('scan.json'), [])
    return { questions: Array.isArray(questions) ? questions : [], stdout: r.stdout }
  }

  register({
    name: 'xxt_status',
    description: '看学习通答题页状态：窗口在不在、本页读到多少题、题库里有多少条。只读，不动页面。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: TEXT_OUT,
    async execute() {
      const r = await runEngine({ action: 'dump', args: {}, timeoutMs: 60_000 })
      const bank = readBank()
      const head = r.ok ? r.stdout.trim() : '引擎报错：' + (r.message || '') + (r.stderr || '')
      return `${head}\n题库：${bank.items.length} 条（${bankPath()}）`
    }
  })

  register({
    name: 'xxt_scan',
    description: '扫描学习通当前答题页：单向下滚一整遍，读回每道题的题型、题干（OCR）和选项（无障碍树），并保证覆盖率（漏的题会单独补扫）。只读，不点任何选项。',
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
      const r = await scanQuestions(num(a.from, 1), num(a.to, 999))
      if (r.error) return '扫描失败：' + r.error
      return digest(r.questions, !!a.full) + '\n\n' + String(r.stdout || '').trim().split('\n').slice(-2).join('\n')
    }
  })

  register({
    name: 'xxt_run',
    description: '一键作答：扫描整页 → 用本地题库匹配 → 按答案点选 → 逐题回读校验。只填充，永不点提交/交卷。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'integer', description: '起始题号，默认 1' },
        to: { type: 'integer', description: '结束题号，默认 999' },
        dryRun: { type: 'boolean', description: '只算不点，用来先看匹配结果' },
        threshold: { type: 'number', description: '匹配阈值，默认 0.86' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const a = args || {}
      const scanned = await scanQuestions(num(a.from, 1), num(a.to, 999))
      if (scanned.error) return '扫描失败：' + scanned.error

      const bank = readBank()
      if (!bank.items.length) return `题库是空的：${bankPath()}\n先放一份 {"items":[{"type":"single","stem":"…","answer":"A"}]}`

      const { index, count } = buildIndex(bank.items)
      const settings = { threshold: num(a.threshold, 0.86), ambiguousFloor: 0.7 }
      const results = scanned.questions.map((q) => matchQuestion(q, index, settings))

      const plan = results
        .filter((r) => r.status === 'hit' && r.letters.length)
        .map((r) => ({ n: r.n, letters: r.letters }))

      if (!plan.length) return `题库 ${count} 条，但这页没有能确定作答的题。\n` + reportPlan(results)

      writeJson(workFile('plan.json'), plan)
      if (a.dryRun) return `题库 ${count} 条 · 预演（未点选）\n` + reportPlan(results) + `\n\n将要点击 ${plan.length} 题。`

      const applied = await runEngine({
        action: 'apply',
        args: { Plan: 'plan.json' },
        timeoutMs: 1_200_000
      })
      const tail = String(applied.stdout || '').trim().split('\n').slice(-3).join('\n')
      log('info', `自动作答：${plan.length} 题`)
      return `题库 ${count} 条 · 执行结果\n` + reportPlan(results) + '\n\n' + tail + (applied.ok ? '' : '\n引擎报错：' + applied.message)
    }
  })

  register({
    name: 'xxt_apply',
    description: '按给定答案点选（自己判断答案时用）。answers 是 [{n:题号, letters:["A","C"]}]。只填充，不提交。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['answers'],
      properties: {
        answers: {
          type: 'array',
          description: '逐题答案，letters 用选项字母',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['n', 'letters'],
            properties: {
              n: { type: 'integer' },
              letters: { type: 'array', items: { type: 'string' } }
            }
          }
        },
        dryRun: { type: 'boolean', description: '只打印不点选' }
      }
    },
    output: TEXT_OUT,
    async execute(args) {
      const answers = Array.isArray(args && args.answers) ? args.answers : []
      if (!answers.length) return '没有给答案。'
      const plan = answers.map((a) => ({ n: Number(a.n), letters: Array.isArray(a.letters) ? a.letters : String(a.letters || '').split('') }))
      if (args && args.dryRun) return `预演：将点击 ${plan.length} 题\n` + plan.map((p) => `#${p.n} ${p.letters.join('')}`).join('\n')
      writeJson(workFile('plan.json'), plan)
      const r = await runEngine({ action: 'apply', args: { Plan: 'plan.json' }, timeoutMs: 1_200_000 })
      return String(r.stdout || '').trim().split('\n').slice(-12).join('\n') + (r.ok ? '' : '\n引擎报错：' + r.message)
    }
  })

  log('info', '自动作答已加载：学习通答题页 · 只填充不提交')
}
