#!/usr/bin/env node
/**
 * 命令行入口 —— 不依赖任何插件宿主。
 *
 *   node bin/quiz.mjs status
 *   node bin/quiz.mjs scan  --from 1 --to 99 --full
 *   node bin/quiz.mjs run   --dry-run
 *   node bin/quiz.mjs apply --answers '{"1":["C"],"71":["C","D"]}'
 *   node bin/quiz.mjs verify --answers-file wrong.json
 *   node bin/quiz.mjs fix   --answers '[{"n":62,"letters":["A","B","C","D"]}]'
 *   node bin/quiz.mjs redo  --dry-run
 *
 * --answers 接受两种写法：
 *   {"1":["C"],"71":["C","D"]}                  题号 -> 字母数组
 *   [{"n":1,"letters":["C"]},{"n":71,"letters":["C","D"]}]
 *
 * 只填充，不提交。手动边界见 README「人的活和程序的活」。
 */
import { readFileSync } from 'node:fs'
import { status, scan, run, redo, applyAnswers, verify, fix, wrongQuestions, windows, clean, ocrScreen, clickPoint, readText, fillText } from '../lib/core.js'

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { out._.push(a); continue }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) { out[key] = true; continue }
    out[key] = next
    i++
  }
  return out
}

function parseJson(text) {
  // Windows 侧编辑器/PowerShell 常给文件、参数塞个 UTF-8 BOM，先剥掉再解析
  return JSON.parse(String(text).replace(/^\uFEFF/, ''))
}

function toList(parsed) {
  if (Array.isArray(parsed)) return parsed.map((p) => ({
    n: Number(p.n),
    letters: Array.isArray(p.letters) ? p.letters : String(p.letters || '').split('')
  }))
  return Object.entries(parsed).map(([n, letters]) => ({
    n: Number(n),
    letters: Array.isArray(letters) ? letters : String(letters).split('')
  }))
}

function parseAnswers(args) {
  if (args['answers-file']) return toList(parseJson(readFileSync(String(args['answers-file']), 'utf8')))
  const raw = args.answers
  if (!raw) throw new Error('缺少 --answers 或 --answers-file')
  return toList(parseJson(raw))
}

const HELP = `屏幕答题自动填充（只填充，不提交）

用法: node bin/quiz.mjs <命令> [参数]

命令:
  status                                被选中的窗口 / 本页题数 / 是否已作答 / 题库条数
  windows                               诊断：列出每个可见窗口暴露的元素/文档/选项数，一个动作都不做
  clean                                 清掉数据目录里的产物（题干/截图/进度），题库保留
  scan   [--from 1] [--to 999] [--full] 整页扫描（只读，约 0.9 秒/题），并报告步长是否偏大
  run    [--dry-run] [--force] [--threshold 0.86]   题库自动作答
  apply  --answers <json>               按答案整题点选（首次作答）
  verify --answers <json>               只比对，不点选
  fix    --answers <json>               只改不一致的题（重做用）
  redo   [--dry-run]                    找「重做/再做一次」按钮并点击
  wrong                                 读批改结果页文本，列出错题与正确答案（只读）

主观题 / 填空题（文本作答）:
  text-read                             截学习通/浏览器窗口 OCR 读题，返回每行文字 + 窗口相对坐标
  text-fill --text "答案" [--x 1100 --y 700] [--clear false] [--dry-run]
  text-fill --text-file answer.txt      从文件读答案（长文本建议用文件）
                                        x、y 省略时自动定位编辑器；只填，不提交

图像模式（网页层不暴露无障碍时用，例如 Edge / Chrome 打开的智慧树）:
  shot                                  截当前浏览器窗口整屏 OCR，输出每行文本 + 窗口相对坐标
  click  --x 158 --y 437 [--dry-run]    在窗口内按相对坐标点一下（点击前会先把目标窗口抢到前台）

环境变量:
  QUIZ_HOME   数据目录（题库、工作文件）。默认 $DSH_HOME/auto-answer，否则 ~/.quiz-autofill
`

const args = parseArgs(process.argv.slice(2))
const cmd = args._[0] || 'status'

try {
  let out = ''
  switch (cmd) {
    case 'status': out = await status(); break
    case 'windows': out = await windows(); break
    case 'clean': out = await clean(); break
    case 'scan': out = await scan({ from: args.from, to: args.to, full: !!args.full }); break
    case 'run': out = await run({ from: args.from, to: args.to, dryRun: !!(args['dry-run'] || args.dryRun), threshold: args.threshold, force: !!args.force }); break
    case 'apply': out = await applyAnswers(parseAnswers(args)); break
    case 'verify': out = await verify(parseAnswers(args)); break
    case 'fix': out = await fix(parseAnswers(args)); break
    case 'redo': out = await redo({ dryRun: !!(args['dry-run'] || args.dryRun) }); break
    case 'wrong': out = await wrongQuestions(); break
    case 'shot': out = await ocrScreen(); break
    case 'text-read': out = await readText(); break
    case 'text-fill': {
      const text = args['text-file']
        ? readFileSync(String(args['text-file']), 'utf8')
        : String(args.text || '')
      out = await fillText({
        text,
        x: args.x,
        y: args.y,
        clear: args.clear !== 'false',
        dryRun: !!(args['dry-run'] || args.dryRun)
      })
      break
    }
    case 'click':
      out = await clickPoint({ x: Number(args.x), y: Number(args.y), dryRun: !!(args['dry-run'] || args.dryRun) })
      break
    case 'help':
    case '--help':
    case '-h': out = HELP; break
    default:
      console.error(`未知命令: ${cmd}\n\n${HELP}`)
      process.exit(2)
  }
  console.log(out)
} catch (error) {
  console.error('出错了：' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
