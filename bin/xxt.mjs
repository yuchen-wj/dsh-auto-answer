#!/usr/bin/env node
/**
 * 命令行入口 —— 不依赖任何插件宿主。
 *
 *   node bin/xxt.mjs status
 *   node bin/xxt.mjs scan  --from 1 --to 99 --full
 *   node bin/xxt.mjs run   --dry-run
 *   node bin/xxt.mjs apply --answers '{"1":["C"],"71":["C","D"]}'
 *   node bin/xxt.mjs verify --answers-file wrong.json
 *   node bin/xxt.mjs fix   --answers '[{"n":62,"letters":["A","B","C","D"]}]'
 *
 * --answers 接受两种写法：
 *   {"1":["C"],"71":["C","D"]}                  题号 -> 字母数组
 *   [{"n":1,"letters":["C"]},{"n":71,"letters":["C","D"]}]
 *
 * 只填充，不提交。提交 / 打开重做 / 查看错题详情都是人的操作。
 */
import { readFileSync } from 'node:fs'
import { status, scan, run, applyAnswers, verify, fix } from '../lib/core.js'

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
  const clean = String(text).replace(/^\uFEFF/, '')
  return JSON.parse(clean)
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
  if (args['answers-file']) {
    return toList(parseJson(readFileSync(String(args['answers-file']), 'utf8')))
  }
  const raw = args.answers
  if (!raw) throw new Error('缺少 --answers 或 --answers-file')
  return toList(parseJson(raw))
}

const HELP = `学习通自动作答（只填充，不提交）

用法: node bin/xxt.mjs <命令> [参数]

命令:
  status                                看窗口/本页题数/是否已作答/题库条数
  scan   [--from 1] [--to 999] [--full] 整页扫描（只读，约 0.9 秒/题）
  run    [--dry-run] [--force] [--threshold 0.86]   题库自动作答
  apply  --answers <json>               按答案整题点选（首次作答）
  verify --answers <json>               只比对，不点选
  fix    --answers <json>               只改不一致的题（重做用）

环境变量:
  XXT_HOME   数据目录（题库 bank.json、工作文件）。默认 DSH_HOME/auto-answer，否则 ~/.xuexitong-answer
`

const args = parseArgs(process.argv.slice(2))
const cmd = args._[0] || 'status'

try {
  let out = ''
  switch (cmd) {
    case 'status': out = await status(); break
    case 'scan': out = await scan({ from: args.from, to: args.to, full: !!args.full }); break
    case 'run': out = await run({ from: args.from, to: args.to, dryRun: !!(args['dry-run'] || args.dryRun), threshold: args.threshold, force: !!args.force }); break
    case 'apply': out = await applyAnswers(parseAnswers(args)); break
    case 'verify': out = await verify(parseAnswers(args)); break
    case 'fix': out = await fix(parseAnswers(args)); break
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
