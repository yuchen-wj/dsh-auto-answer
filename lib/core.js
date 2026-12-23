/**
 * 核心逻辑：与宿主无关。
 *
 *   引擎（ps/xxt.ps1）负责窗口/无障碍/OCR/点选；这里只做三件事：
 *     1. 起 powershell 子进程，把结果读回来
 *     2. 把扫描结果和题库对起来，算出「该点哪几题」
 *     3. 把结果整理成人能读的文字
 *
 * 任何宿主都能用：DSH 的 cordis 适配器（lib/index.js）只是把下面这些函数注册成工具，
 * 命令行（bin/xxt.mjs）则直接把参数传进来。没有一处依赖 DSH 的 API。
 */
import { readJson, writeJson, readBank, bankPath, workDir, ensure } from './store.js'
import { runEngine, workFile } from './engine.js'
import { buildIndex, matchQuestion } from './match.js'

export function num(v, fallback) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 一行一题：题目一多，逐题占两行会把调用方逼去读文件 */
function clip(text, n) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length <= n ? s : s.slice(0, n) + '…'
}

/**
 * 扫描结果摘要。
 *   full=false → 只有题型统计
 *   full=true  → 一行一题的紧凑表（题干 70 字、每个选项 24 字）
 * 完整原文始终在数据目录的 scan.json，需要逐字核对时读那个文件，别让摘要长得读不完。
 */
export function digest(questions, full) {
  if (!questions.length) return '没有读到题目。'
  const byType = questions.reduce((acc, q) => { acc[q.type || '?'] = (acc[q.type || '?'] || 0) + 1; return acc }, {})
  const head = `共 ${questions.length} 题（` + Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(' / ') + '）'
  if (!full) return head
  const lines = questions.map((q) => {
    const opts = (q.options || []).map((o) => `${o.letter}${clip(o.text, 24)}`).join(' | ')
    return `#${q.n}[${q.type || '?'}] ${clip(q.stem, 70)}${opts ? '  ' + opts : ''}`
  })
  return head + '\n' + lines.join('\n') + '\n（摘要已截断，完整题干与选项见数据目录的 scan.json）'
}

export function reportPlan(results) {
  const ok = results.filter((r) => r.status === 'hit' && r.letters.length).length
  const amb = results.filter((r) => r.status === 'ambiguous').length
  const miss = results.filter((r) => r.status === 'miss' || r.status === 'empty' || r.status === 'unmappable').length
  const lines = results
    .filter((r) => r.status !== 'hit' || !r.letters.length)
    .map((r) => `  #${r.n} ${r.status} ${r.score} ${r.note || ''}`.trim())
  return `可答 ${ok} 题，疑似 ${amb} 题，未命中 ${miss} 题` + (lines.length ? '\n' + lines.slice(0, 40).join('\n') : '')
}

/** 只看当前视野：这页作答过没有（首题有没有选择） */
export async function probeState() {
  const r = await runEngine({ action: 'probe', args: {}, timeoutMs: 90_000 })
  const m = /PROBE (\{.*\})/.exec(String(r.stdout || ''))
  if (!m) return { ok: false, raw: r }
  try { return { ok: true, ...JSON.parse(m[1]) } } catch { return { ok: false, raw: r } }
}

/** 整页单向下滚扫描（约 0.9 秒/题，慢在 OCR） */
export async function scanQuestions(from = 1, to = 999, { keepShot = false, allowAnyWindow = false } = {}) {
  ensure(workDir())
  const r = await runEngine({
    action: 'pass',
    args: { From: from, To: to, OutJson: 'scan.json', KeepShot: !!keepShot, AllowAnyWindow: !!allowAnyWindow },
    timeoutMs: 1_200_000
  })
  if (!r.ok) return { error: r.message + '\n' + (r.stdout || '') + (r.stderr || '') }
  const questions = readJson(workFile('scan.json'), [])
  return { questions: Array.isArray(questions) ? questions : [], stdout: r.stdout }
}

function normalizeAnswers(answers) {
  return (Array.isArray(answers) ? answers : []).map((a) => ({
    n: Number(a.n),
    letters: (Array.isArray(a.letters) ? a.letters : String(a.letters || '').split(''))
      .map((l) => String(l).toUpperCase())
      .filter((l) => /^[A-H]$/.test(l))
  })).filter((a) => Number.isInteger(a.n) && a.n > 0 && a.n <= 2000 && a.letters.length)
}

/** 按答案点选 / 比对（apply | verify | fix），不做整页扫描 */
export async function runPlanAction(action, answers, timeoutMs = 600_000) {
  const list = normalizeAnswers(answers)
  if (!list.length) return '没有给答案。'
  writeJson(workFile('plan.json'), list)
  const r = await runEngine({ action, args: { Plan: 'plan.json' }, timeoutMs })
  const tail = String(r.stdout || '').trim().split('\n').filter(Boolean)
  return (tail.length ? tail.join('\n') : '(引擎没有输出)') + (r.ok ? '' : '\n引擎报错：' + r.message)
}

/** 诊断：列出每个可见顶层窗口暴露了什么（元素数 / Document 数 / 选项数），一个动作都不做 */
export async function windows() {
  const r = await runEngine({ action: 'windows', args: {}, timeoutMs: 120_000 })
  const out = String(r.stdout || '').trim()
  return (out || '(引擎没有输出)') + (r.ok ? '' : '\n引擎报错：' + r.message)
}

/** 诊断：把当前答题窗口的无障碍树 dump 到 work/tree.json（只读，不点击）。 */
export async function treeDump() {
  const r = await runEngine({ action: 'tree', args: { OutJson: 'tree.json' }, timeoutMs: 60_000 })
  const rows = readJson(workFile('tree.json'), null)
  const arr = Array.isArray(rows) ? rows : []
  const counts = {}
  for (const row of arr) counts[row.type] = (counts[row.type] || 0) + 1
  const summary = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(' / ')
  const out = String(r.stdout || '').trim()
  return (out || '(引擎没有输出)') +
    (arr.length ? `\n控件统计：${summary}` : '') +
    (r.ok ? '' : '\n引擎报错：' + r.message)
}

/** 纯函数：从无障碍树判断这页有哪些题型，供「先扫描再判断」的统一入口使用。 */
export function analyzeTree(rows) {
  const list = Array.isArray(rows) ? rows : []
  const options = list.filter((r) => /RadioButton|CheckBox/.test(String((r && r.type) || ''))).length
  const questionGroups = list.filter((r) => {
    if (String((r && r.type) || '') !== 'ControlType.Group') return false
    return /^\s*题目\s*\d+/.test(String((r && r.name) || '')) || /^question/i.test(String((r && r.aid) || ''))
  }).length
  const editors = list.some((r) => {
    const aid = String((r && r.aid) || '')
    const name = String((r && r.name) || '')
    const type = String((r && r.type) || '')
    return /^edui/i.test(aid) ||
      /段落|字体|字号|16px/.test(name) ||
      (type === 'ControlType.Document' && /作业作答|答题|考试/.test(name))
  })
  const typeTexts = [...new Set(list
    .filter((r) => String((r && r.type) || '') === 'ControlType.Text' && /单选|多选|判断|填空|简答|论述|名词解释/.test(String((r && r.name) || '')))
    .map((r) => String(r.name || '').trim())
    .filter(Boolean))].slice(0, 12)
  const typeText = typeTexts.join(' ')
  const hasObjective = options >= 2
  const hasSubjective = editors || /论述|简答|填空|名词解释/.test(typeText) || (questionGroups > 0 && options === 0)
  const kind = hasObjective && hasSubjective ? 'mixed' : (hasObjective ? 'objective' : (hasSubjective ? 'subjective' : 'unknown'))
  return { kind, options, questionGroups, editors, typeText, typeTexts, hasObjective, hasSubjective }
}

/** 先把答题窗口切到前台并 dump 无障碍树，再判断这页是选择题、主观题还是混合。 */
export async function analyzePage() {
  const r = await runEngine({ action: 'tree', args: { OutJson: 'tree.json' }, timeoutMs: 60_000 })
  const rows = readJson(workFile('tree.json'), [])
  return { ...analyzeTree(rows), ok: r.ok, error: r.ok ? '' : String(r.message || '') }
}

/** 清空数据目录里的产物（题库保留）。实时工具，用完不该留题干和截图 */
export async function clean() {
  const r = await runEngine({ action: 'clean', args: {}, timeoutMs: 60_000 })
  const out = String(r.stdout || '').trim()
  return (out || '(引擎没有输出)') + (r.ok ? '' : '\n引擎报错：' + r.message)
}

export async function status() {
  const probe = await probeState()
  const bank = readBank()
  const bankLine = `题库：${bank.items.length} 条（${bankPath()}）`
  if (!probe.ok) return '引擎报错：' + String(probe.raw?.message || probe.raw?.stderr || '探测不到窗口') + '\n' + bankLine
  const state = probe.firstSelected
    ? `已作答（视野内 ${probe.answeredInView}/${probe.questions} 题有选择，首题 #${probe.firstN} 已选 ${probe.firstSelected}）→ 重做不必整页重扫，用 verify / fix 只处理要改的题号`
    : `未作答或尚未开始（视野内 ${probe.answeredInView}/${probe.questions} 题有选择）`
  return `题目总数：${probe.maxN || '?'}（视野内 ${probe.questions} 题，范围 ${probe.minN}-${probe.maxN}）\n本页状态：${state}\n${bankLine}`
}

export async function scan({ from = 1, to = 999, full = false, keepShot = false, allowAnyWindow = false } = {}) {
  const r = await scanQuestions(num(from, 1), num(to, 999), { keepShot, allowAnyWindow })
  if (r.error) return '扫描失败：' + r.error
  return digest(r.questions, !!full) + '\n\n' + String(r.stdout || '').trim().split('\n').slice(-2).join('\n')
}

/** 题库自动作答；这页已作答且没给 force 就拒绝重扫，改成走 verify/fix */
export async function run({ from = 1, to = 999, dryRun = false, threshold = 0.86, force = false, allowAnyWindow = false } = {}) {
  if (!force) {
    const probe = await probeState()
    if (probe.ok && probe.firstSelected) {
      return `这页已经作答过（首题 #${probe.firstN} 已选 ${probe.firstSelected}；视野内 ${probe.answeredInView}/${probe.questions} 题有选择）。\n` +
        `按增量规则不再整页重扫：把要改的题号+答案交给 verify（只比对）或 fix（只改不一致的），前面的题不用重新验证。\n` +
        `确实要从头重排，再加 force 调本命令。`
    }
  }

  const scanned = await scanQuestions(num(from, 1), num(to, 999), { allowAnyWindow })
  if (scanned.error) return '扫描失败：' + scanned.error

  const bank = readBank()
  if (!bank.items.length) return `题库是空的：${bankPath()}\n先放一份 {"items":[{"type":"single","stem":"…","answer":"A"}]}`

  const { index, count } = buildIndex(bank.items)
  const settings = { threshold: num(threshold, 0.86), ambiguousFloor: 0.7 }
  const results = scanned.questions.map((q) => matchQuestion(q, index, settings))

  const plan = results.filter((r) => r.status === 'hit' && r.letters.length).map((r) => ({ n: r.n, letters: r.letters }))
  if (!plan.length) return `题库 ${count} 条，但这页没有能确定作答的题。\n` + reportPlan(results)

  writeJson(workFile('plan.json'), plan)
  if (dryRun) return `题库 ${count} 条 · 预演（未点选）\n` + reportPlan(results) + `\n\n将要点击 ${plan.length} 题。`

  const applied = await runEngine({ action: 'apply', args: { Plan: 'plan.json' }, timeoutMs: 1_200_000 })
  const tail = String(applied.stdout || '').trim().split('\n').slice(-3).join('\n')
  return `题库 ${count} 条 · 执行结果\n` + reportPlan(results) + '\n\n' + tail + (applied.ok ? '' : '\n引擎报错：' + applied.message)
}

export function applyAnswers(answers) { return runPlanAction('apply', answers, 1_200_000) }
export function verify(answers) { return runPlanAction('verify', answers, 600_000) }
export function fix(answers) { return runPlanAction('fix', answers, 600_000) }

/**
 * 图像模式：截当前目标窗口（优先浏览器）做整屏 OCR，返回带坐标的行。
 * 用途：网页层不暴露无障碍时，靠"看截图"判题，再用 clickPoint 按坐标点选。
 */
export async function ocrScreenResult() {
  const r = await runEngine({ action: 'ocr', args: { OutJson: 'ocr.json' }, timeoutMs: 180_000 })
  if (!r.ok) return { ok: false, text: '图像识别失败：' + (r.message || '') + (r.stderr || ''), data: null }
  const data = readJson(workFile('ocr.json'), null)
  if (!data || !Array.isArray(data.lines)) return { ok: false, text: '图像识别没有产出数据。', data: null }
  const head = `窗口 ${data.win.w}x${data.win.h} @(${data.win.x},${data.win.y}) · ${data.lines.length} 行\n` +
    '坐标是窗口内相对坐标；点选请用 clickPoint 传窗口相对坐标。'
  const body = data.lines.map((l) => `y${String(l.y).padStart(4)} x${String(l.x).padStart(4)} ${l.t}`).join('\n')
  return { ok: true, text: head + '\n' + body, data }
}

export async function ocrScreen() { return (await ocrScreenResult()).text }

/** 图像模式：在目标窗口内按窗口相对坐标点一下（左键） */
export async function clickPoint({ x, y, dryRun = false }) {
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return '需要窗口相对坐标 x、y。'
  const data = readJson(workFile('ocr.json'), null)
  if (!data || !data.win) return '没有窗口信息：先调用一次图像识别（ocrScreen / quiz_shot）。'
  const ax = Math.round(data.win.x + Number(x))
  const ay = Math.round(data.win.y + Number(y))
  const r = await runEngine({ action: 'clickat', args: { X: ax, Y: ay, DryRun: !!dryRun }, timeoutMs: 60_000 })
  return (String(r.stdout || '').trim() || '(无输出)') + (r.ok ? '' : '\n引擎报错：' + r.message)
}

/**
 * 主观题 / 填空题：读题（OCR）+ 填文字。
 *   读题走 OCR（和无障碍树无关），返回每行文字和窗口相对坐标；
 *   填题按坐标点进编辑器 → Ctrl+A 清空 → 用 Unicode 按键逐字输入（学习通编辑器不认 Ctrl+V）。
 *   全程只填不提交。
 */

function ocrNorm(s) {
  return String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

/** 纯函数：把答案和 OCR 回读结果做归一化后按固定片段比对，粗略估计文字真的进了框 */
export function ocrCoverage(text, lines) {
  const src = ocrNorm(text)
  const hay = ocrNorm((Array.isArray(lines) ? lines : []).map((l) => (typeof l === 'string' ? l : (l && l.t) || '')).join(''))
  if (!src) return { hit: 0, total: 0, ratio: 0 }
  if (!hay) return { hit: 0, total: 1, ratio: 0 }
  if (src.length < 12) {
    const hit = hay.includes(src) ? 1 : 0
    return { hit, total: 1, ratio: hit }
  }
  const chunks = []
  for (let i = 0; i + 10 <= src.length; i += 16) chunks.push(src.slice(i, i + 10))
  const hit = chunks.filter((c) => hay.includes(c)).length
  return { hit, total: chunks.length, ratio: chunks.length ? hit / chunks.length : 0 }
}

export async function readText() {
  const r = await runEngine({ action: 'subjread', args: { OutJson: 'subj.json' }, timeoutMs: 180_000 })
  if (!r.ok) return '读题失败：' + (r.message || r.stderr || '引擎报错')
  const data = readJson(workFile('subj.json'), null)
  if (!data || !Array.isArray(data.lines)) return '读题没有产出文字（可能目标不是答题页，或者 OCR 读不到内容）。'
  const win = data.win || {}
  const lines = data.lines
  const hasToolbar = lines.some((l) => /段落|字体|字号|16px/.test(String(l.t || '')))
  const tip = hasToolbar
    ? '已识别到富文本工具栏：fill 可以省略 x/y，会自动点到工具栏下方。'
    : '没识别到富文本工具栏（可能是普通填空框）：fill 请显式传 x、y（窗口相对坐标，点在输入框里），或用 fields 传多个空。'
  const body = lines.map((l) => `y${String(l.y).padStart(4)} x${String(l.x).padStart(4)} ${l.t}`).join('\n')
  return `窗口：${data.title || '(无标题)'}${data.proc ? ' / ' + data.proc : ''} · ${win.w}x${win.h} @(${win.x},${win.y}) · ${lines.length} 行\n` +
    tip + '\n坐标是窗口相对坐标。先把题读完、答案想好，再用 quiz_text_fill 填进去。\n' + body
}

/**
 * 把文字填进答题框。
 *   text / fields：单个框传 text；多个填空框传 fields: [{ text, x?, y? [] }]
 *   x / y：可选，窗口相对坐标；不传时引擎从上次 subj.json 的 OCR 里找工具栏并点其下方
 */
export async function fillText({ text = '', x, y, clear = true, fields = null, dryRun = false } = {}) {
  let list = []
  if (Array.isArray(fields) && fields.length) {
    list = fields
      .filter((f) => f && String(f.text || '').trim())
      .map((f) => ({
        text: String(f.text),
        x: Number.isFinite(Number(f.x)) ? Math.round(Number(f.x)) : null,
        y: Number.isFinite(Number(f.y)) ? Math.round(Number(f.y)) : null,
        clear: f.clear !== false
      }))
  } else if (String(text || '').trim()) {
    list = [{
      text: String(text),
      x: Number.isFinite(Number(x)) ? Math.round(Number(x)) : null,
      y: Number.isFinite(Number(y)) ? Math.round(Number(y)) : null,
      clear: clear !== false
    }]
  }
  if (!list.length) return '没有给要填的文字（传 text，或用 fields 传多个填空框）。'
  for (let i = 0; i < list.length; i++) {
    if ((list[i].x === null) !== (list[i].y === null)) return `第 ${i + 1} 处只给了 x 或只给了 y，要一起给。`
  }
  writeJson(workFile('subjplan.json'), { fields: list, dryRun: !!dryRun })
  const r = await runEngine({ action: 'subjfill', args: { Plan: 'subjplan.json', OutJson: 'subjfill.json', DryRun: !!dryRun }, timeoutMs: 600_000 })
  const out = String(r.stdout || '').trim()
  if (!r.ok) return '填入失败：' + (r.message || r.stderr || out || '引擎报错')
  if (dryRun) return (out || '(预演完成)')
  const data = readJson(workFile('subjfill.json'), null)
  if (!data) return (out || '(引擎没有输出)') + '\n没有拿到回读结果，无法确认是否填进去。'
  const results = Array.isArray(data.fields) ? data.fields : []
  const lines = data.lines || []
  const rows = list.map((f, i) => {
    const back = results[i] || {}
    const cov = ocrCoverage(f.text, lines)
    const verdict = cov.total === 0
      ? '没有回读到 OCR 文字'
      : cov.ratio >= 0.6
        ? '回读确认已填入'
        : cov.ratio >= 0.3
          ? '回读只认出部分，建议看一眼屏幕'
          : '回读没认出内容，可能没填进去'
    const at = (back.x ?? f.x) == null ? '自动定位' : `窗口内 (${back.x ?? f.x}, ${back.y ?? f.y})`
    return `${i + 1}) ${at}，输入 ${back.chars ?? '?'} 字：${verdict}（OCR 命中 ${cov.hit}/${cov.total} 段）`
  })
  const total = list.reduce((n, f) => n + f.text.length, 0)
  return `已尝试填入 ${list.length} 处，共 ${total} 字。\n` + rows.join('\n') + '\n只填不提交。'
}

/** 找「重做 / 再做一次」按钮并点它。只在明确调用时用，提交永远是黑名单 */
export async function redo({ dryRun = false } = {}) {
  const r = await runEngine({ action: 'redo', args: { DryRun: !!dryRun }, timeoutMs: 120_000 })
  const out = String(r.stdout || '').trim()
  return (out || '(引擎没有输出)') + (r.ok ? '' : '\n引擎报错：' + r.message)
}

/**
 * 读批改结果页：只读文本（不动页面），把每题的「我的答案 / 正确答案」抠出来，列出不一致的。
 * 说明：批改页的选项是不可点的静态文字，所以这里完全不点，只算。
 */
export async function wrongQuestions() {
  await probeState()   // probe 会顺带把页面文本快照写到 shots/text.json
  const rows = readJson(workFile('shots/text.json'), null)
  if (!Array.isArray(rows) || !rows.length) {
    return '读不到页面文本：先把批改结果页切到前台（别最小化），再试。'
  }
  return parseWrong(rows)
}

/** 纯函数：从页面文本快照里抠「我的答案 / 正确答案」，方便单独测试 */
export function parseWrong(rows) {
  const items = rows
    .filter((r) => r && r.name)
    .map((r) => ({ y: Number(r.y) || 0, x: Number(r.x) || 0, name: String(r.name) }))
    .sort((a, b) => a.y - b.y || a.x - b.x)

  const head = /^(\d+)\s*[.．]\s*[(（]/
  const heads = items
    .map((r) => ({ ...r, m: head.exec(r.name.trim()) }))
    .filter((r) => r.m)
    .map((r) => ({ n: Number(r.m[1]), y: r.y, stem: r.name.trim() }))
  if (!heads.length) return '这页没有题目文本（可能不是批改结果页）。'

  const VAL = '([A-H]+|对|错)'
  const mineRe = new RegExp('我的答案[:：]\\s*' + VAL)
  const corrRe = new RegExp('正确答案[:：]\\s*' + VAL)

  // 按阅读顺序扫，遇到题头就切题：比"按 y 区间切块"稳。
  // 区间切块在 y 有重叠/同高行时会串题（曾把上一题的答案记到下一题上）。
  const results = []
  let cur = null
  for (let i = 0; i < items.length; i++) {
    const name = items[i].name
    const hm = head.exec(name.trim())
    if (hm) {
      cur = { n: Number(hm[1]), stem: name.trim().slice(0, 60), mine: '', correct: '' }
      results.push(cur)
      continue
    }
    if (!cur) continue
    const mine = mineRe.exec(name)
    const corr = corrRe.exec(name)
    if (mine && !cur.mine) { cur.mine = mine[1]; continue }
    if (corr && !cur.correct) { cur.correct = corr[1]; continue }
    // 值常常和「我的答案:」是同一行的兄弟节点，取紧随其后的同高文本
    if (/^(我的答案|正确答案)[:：]?\s*$/.test(name.trim())) {
      const y = items[i].y
      for (let j = i + 1; j < items.length && Math.abs(items[j].y - y) <= 8; j++) {
        const v = /^\s*([A-H]+|对|错)\s*[:：]?/.exec(items[j].name)
        if (!v) break
        if (/我的答案/.test(name)) { cur.mine = cur.mine || v[1] }
        else { cur.correct = cur.correct || v[1] }
        break
      }
    }
  }
  if (!results.length) return '这页没有题目文本（可能不是批改结果页）。'

  const parsed = results.filter((r) => r.correct).length
  const wrong = results.filter((r) => r.correct && r.mine && r.mine !== r.correct)
  const head1 = `共 ${results.length} 题，读到正确答案 ${parsed} 题，对不上 ${wrong.length} 题`
  if (!wrong.length) return head1 + '\n没有错题。'
  const body = wrong.map((r) => `#${r.n} 我的=${r.mine} 正确=${r.correct}  ${r.stem}`).join('\n')
  return head1 + '\n' + body + '\n\n（批改页不可点，改答案要先「重做」进作答页，再按上面题号用 fix 改）'
}
