/**
 * 统一扫描的页面判断测试：node test/analyze.mjs
 * 用假的无障碍树节点验证选择题 / 主观题 / 混合页的识别。
 */
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const core = await import(pathToFileURL(path.join(HERE, '..', 'lib', 'core.js')).href)

let pass = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { console.error('  ✗ ' + name + (extra ? ' — ' + extra : '')); process.exitCode = 1 }
}

const option = (name) => ({ type: 'ControlType.RadioButton', name, aid: '', cls: '', x: 0, y: 0, w: 100, h: 30 })
const group = (name, aid = '') => ({ type: 'ControlType.Group', name, aid, cls: '', x: 0, y: 0, w: 100, h: 30 })
const text = (name) => ({ type: 'ControlType.Text', name, aid: '', cls: '', x: 0, y: 0, w: 100, h: 20 })

console.log('\n[1] 选择题页')
const objective = core.analyzeTree([
  group('题目 1. ', 'question001'),
  option('A. 甲'), option('B. 乙'), option('C. 丙'), option('D. 丁'),
  group('题目 2. ', 'question002'),
  option('A. 甲'), option('B. 乙'), option('C. 丙'), option('D. 丁'),
  text('一. 单选题（共 2 题）')
])
ok('识别为 objective', objective.kind === 'objective', JSON.stringify(objective))
ok('数出选项控件', objective.options === 8)
ok('数出题目分组', objective.questionGroups === 2)

console.log('\n[2] 论述题页')
const subjective = core.analyzeTree([
  { type: 'ControlType.Document', name: '作业作答', aid: 'RootWebArea', cls: '', x: 0, y: 0, w: 100, h: 100 },
  group('题目 1. ', 'question406295562'),
  group('', 'edui2'),
  text('一. 论述题（共 1 题，100 分）')
])
ok('识别为 subjective', subjective.kind === 'subjective', JSON.stringify(subjective))
ok('识别富文本编辑器', subjective.editors === true)
ok('没有选项控件', subjective.options === 0)
ok('识别题型文字', subjective.typeText.includes('论述题'))

console.log('\n[3] 混合页')
const mixed = core.analyzeTree([
  group('题目 1. ', 'question001'),
  option('A. 对'), option('B. 错'),
  group('题目 2. ', 'question002'),
  group('', 'edui9'),
  text('二. 论述题')
])
ok('识别为 mixed', mixed.kind === 'mixed', JSON.stringify(mixed))
ok('同时有选项和主观题', mixed.hasObjective && mixed.hasSubjective)

console.log('\n[4] 非答题页')
const unknown = core.analyzeTree([text('首页'), text('消息'), text('笔记')])
ok('识别为 unknown', unknown.kind === 'unknown', JSON.stringify(unknown))
ok('空树也不崩', core.analyzeTree(null).kind === 'unknown')

console.log(`\n通过 ${pass} 项`)
