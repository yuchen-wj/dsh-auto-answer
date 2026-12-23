/**
 * 冒烟测试：node test/smoke.mjs
 *   1) 模块能加载、七个工具都注册上（cordis 适配层）
 *   2) 核心层不依赖宿主：core.js 的导出齐全
 *   3) 题库匹配桥在真实题目上给出正确选项
 *   4) 设 QUIZ_INTEGRATION=1 时，真的调用引擎拿一次页面状态（会开 powershell）
 */
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const url = (rel) => pathToFileURL(path.join(HERE, '..', rel)).href

let pass = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { console.error('  ✗ ' + name + (extra ? ' — ' + extra : '')); process.exitCode = 1 }
}

console.log('\n[1] 模块与工具注册')
const mod = await import(url('lib/index.js'))
ok('导出 name', mod.name === 'dsh-auto-answer')
ok('导出 apply', typeof mod.apply === 'function')

const tools = {}
mod.apply({
  logger: () => ({ info() { }, warn() { }, error() { } }),
  tools: { register(def) { tools[def.name] = def; return () => { } } }
})
for (const name of ['quiz_status', 'quiz_windows', 'quiz_scan', 'quiz_run', 'quiz_apply', 'quiz_verify', 'quiz_fix', 'quiz_redo', 'quiz_wrong', 'quiz_shot', 'quiz_click', 'quiz_text_read', 'quiz_text_fill', 'quiz_knowledge_list', 'quiz_knowledge_generate']) {
  ok('注册 ' + name, !!tools[name] && typeof tools[name].execute === 'function')
}
ok('quiz_knowledge_generate 支持 ids/replace/hint', !!tools.quiz_knowledge_generate.parameters.properties.ids && !!tools.quiz_knowledge_generate.parameters.properties.replace && !!tools.quiz_knowledge_generate.parameters.properties.hint)
ok('quiz_scan 有 from/to/full 参数', !!tools.quiz_scan.parameters.properties.from && !!tools.quiz_scan.parameters.properties.full)
ok('quiz_apply 要求 answers', JSON.stringify(tools.quiz_apply.parameters.required) === '["answers"]')
ok('quiz_verify 要求 answers', JSON.stringify(tools.quiz_verify.parameters.required) === '["answers"]')
ok('quiz_fix 要求 answers', JSON.stringify(tools.quiz_fix.parameters.required) === '["answers"]')
ok('quiz_run 有 force 开关', !!tools.quiz_run.parameters.properties.force)
ok('quiz_redo 有 dryRun', !!tools.quiz_redo.parameters.properties.dryRun)
ok('quiz_text_fill 有 text/fields/dryRun 参数', !!tools.quiz_text_fill.parameters.properties.text && !!tools.quiz_text_fill.parameters.properties.fields && !!tools.quiz_text_fill.parameters.properties.dryRun)

console.log('\n[2] 核心层与宿主无关')
const core = await import(url('lib/core.js'))
for (const fn of ['status', 'windows', 'scan', 'run', 'redo', 'applyAnswers', 'verify', 'fix', 'wrongQuestions', 'parseWrong', 'probeState', 'digest', 'reportPlan', 'ocrScreen', 'ocrScreenResult', 'clickPoint', 'readText', 'fillText', 'ocrCoverage', 'analyzeTree', 'analyzePage']) {
  ok('core 导出 ' + fn, typeof core[fn] === 'function')
}
const { dataRoot, bankPath, workDir } = await import(url('lib/store.js'))
ok('数据目录可解析', typeof dataRoot() === 'string' && dataRoot().length > 0)
ok('题库路径在工作目录下', bankPath().startsWith(dataRoot()) && workDir().startsWith(dataRoot()))

console.log('\n[3] 匹配桥')
const { buildIndex, matchQuestion } = await import(url('lib/match.js'))
const items = [
  { type: 'single', stem: '示例题干甲：关于示例主题的正确说法是（　）。', answer: 'C' },
  { type: 'multi', stem: '示例题干乙：以下属于示例组合项的有', answer: 'ABD' },
  { type: 'judge', stem: '示例题干丙：示例陈述为真', answer: '对' },
  { type: 'fill', stem: '示例题干丁：示例空格__次', answer: '3' }
]
const { index, count } = buildIndex(items)
ok('索引条数', count === 4)

const single = matchQuestion({
  n: 2,
  type: 'single',
  stem: '2（单选题）示例题干甲：关于示例主题的正确说法是）',
  options: [
    { letter: 'A', text: '示例选项甲' },
    { letter: 'B', text: '示例选项乙' },
    { letter: 'C', text: '示例选项丙' },
    { letter: 'D', text: '示例选项丁' }
  ]
}, index, { threshold: 0.86, ambiguousFloor: 0.7 })
ok('单选命中', single.status === 'hit', single.status + ' ' + single.score)
ok('单选映射到 C', JSON.stringify(single.letters) === '["C"]', JSON.stringify(single.letters))

const multi = matchQuestion({
  n: 38, type: 'multi', stem: '示例题干乙：以下属于示例组合项的有',
  options: [{ letter: 'A', text: '示例项甲' }, { letter: 'B', text: '示例项乙' }, { letter: 'C', text: '示例项丙' }, { letter: 'D', text: '示例项丁' }]
}, index, { threshold: 0.86, ambiguousFloor: 0.7 })
ok('多选映射 ABD', JSON.stringify(multi.letters) === '["A","B","D"]', JSON.stringify(multi.letters))

const judge = matchQuestion({ n: 76, type: 'judge', stem: '示例题干丙：示例陈述为真', options: [{ letter: 'A', text: '对' }, { letter: 'B', text: '错' }] }, index, { threshold: 0.86, ambiguousFloor: 0.7 })
ok('判断映射到"对"', JSON.stringify(judge.letters) === '["A"]', JSON.stringify(judge.letters))

const miss = matchQuestion({ n: 99, type: 'single', stem: '这是一道题库里绝对没有的题，内容完全不同', options: [{ letter: 'A', text: 'x' }] }, index, { threshold: 0.86, ambiguousFloor: 0.7 })
ok('无关题不误命中', miss.status !== 'hit', miss.status)

console.log('\n[3.5] 扫描摘要')
const sample = [
  { n: 1, type: 'single', stem: '下列哪个命令用于查看当前工作目录' + '很长的题干'.repeat(20), options: [{ letter: 'A', text: 'pwd' }, { letter: 'B', text: 'ls' + '很长的选项'.repeat(10) }] },
  { n: 2, type: 'judge', stem: '示例题干丙：示例陈述为真', options: [{ letter: 'A', text: '对' }, { letter: 'B', text: '错' }] }
]
const brief = core.digest(sample, true)
ok('摘要首行是题型统计', brief.split('\n')[0].startsWith('共 2 题'))
ok('摘要一题一行', brief.split('\n').filter((l) => l.startsWith('#')).length === 2)
ok('摘要截断题干', brief.includes('…') && !brief.includes('很长的题干'.repeat(20)))
ok('摘要保留选项字母', /#1\[single\].*A \| B/.test(brief.replace(/pwd|ls/g, (m) => m)) || /A.*B/.test(brief.split('\n')[1]))
ok('摘要提示完整原文位置', brief.includes('scan.json'))
ok('非 full 只给统计', !core.digest(sample, false).includes('#'))

console.log('\n[3.6] 主观题回读校验')
const goodText = '这是一段用于测试 OCR 回读的示例文字，内容与真实题目无关。'
const goodOcr = [{ t: '这是一段用于测试 OCR 回读的示例文字，内容与' }, { t: '真实题目无关。' }]
const goodCov = core.ocrCoverage(goodText, goodOcr)
ok('归一化后能认出填入的文字', goodCov.hit === goodCov.total && goodCov.total > 0, JSON.stringify(goodCov))
const badCov = core.ocrCoverage(goodText, [{ t: '这里完全是别的内容' }])
ok('不相干的 OCR 不会被当成已填入', badCov.hit === 0)
ok('空文字不报命中', core.ocrCoverage('', goodOcr).total === 0)

console.log('\n[4] MCP 适配层')
const mcpServer = path.join(HERE, '..', 'mcp', 'server.mjs')
const mcpSrc = readFileSync(mcpServer, 'utf8')
ok('mcp/server.mjs 存在', mcpSrc.length > 0)
for (const tool of ['quiz_status', 'quiz_windows', 'quiz_scan', 'quiz_run', 'quiz_apply', 'quiz_verify', 'quiz_fix', 'quiz_redo', 'quiz_wrong', 'quiz_shot', 'quiz_click', 'quiz_text_read', 'quiz_text_fill']) {
  ok('MCP 暴露 ' + tool, mcpSrc.includes(`name: '${tool}'`))
}
ok('MCP 声明了 initialize', mcpSrc.includes("case 'initialize'"))
ok('MCP 声明了 tools/call', mcpSrc.includes("case 'tools/call'"))
const pkg = JSON.parse(readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'))
ok('包名是 dsh-auto-answer', pkg.name === 'dsh-auto-answer')
ok('cordis 补丁指向 dsh-auto-answer', readFileSync(path.join(HERE, '..', 'cordis.patch.yml'), 'utf8').includes('dsh-auto-answer'))

if (process.env.QUIZ_INTEGRATION === '1') {
  console.log('\n[5] 集成：真的问一次引擎')
  const out = await tools.quiz_status.execute({})
  console.log(out.split('\n').map((l) => '    ' + l).join('\n'))
  ok('状态里有题库条数', /题库：/.test(out))
}

console.log(`\n通过 ${pass} 项`)
