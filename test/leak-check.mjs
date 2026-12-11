#!/usr/bin/env node
/**
 * 提交前泄露自查：node test/leak-check.mjs
 *
 * 这个工具会读出答题页的题干、选项、窗口标题，还能截屏。那些东西一旦进了 git，
 * 推到 GitHub 上就收不回来了（历史里永远躺着）。所以：
 *   - 产物只该写在数据目录（~/.dsh/auto-answer/work），不该出现在仓库里
 *   - 万一有人 -OutJson 指到仓库，这里会在提交前拦住
 *
 * 检查三件事：
 *   1. 被 git 跟踪的文件里有没有产物（截图、scan/tree/text、progress、题库）
 *   2. 文本里有没有本机用户名拼出的绝对路径
 *   3. 文本里有没有疑似真实题目（题型标记 + 批改页字段）或密钥
 *
 * 找不到 .git 时（比如装到 ~/.dsh/plugins 里的副本）直接跳过。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')

const ARTIFACT = [
  /(^|\/)work\//, /(^|\/)shots\//,
  /\.(png|jpe?g|webp|bmp|gif)$/i, /\.log$/i,
  /(^|\/)progress\.txt$/, /(^|\/)redo\.txt$/,
  /(^|\/)text\.json$/, /(^|\/)tree[^/]*\.json$/,
  /(^|\/)scan[^/]*\.json$/, /(^|\/)plan[^/]*\.json$/, /(^|\/)bank\.json$/,
  /(^|\/)_match_[^/]*\.json$/, /\.jsonl$/i
]

const SECRET = /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/

/** 真实题目/题库的痕迹：题型括号 + 题号，或批改页的字段 */
const QUIZ_MARK = /（\s*(单选题|多选题|判断题)\s*）|\(\s*(单选题|多选题|判断题)\s*\)/
const GRADE_MARK = /我的答案[:：]|正确答案[:：]/

function git(args) {
  const opts = { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  try {
    return execFileSync('git', ['-C', ROOT, ...args], opts)
  } catch (error) {
    // Windows 上 execFile 有时解析不到没有扩展名的 git，退一步试 git.exe
    if (error && error.code === 'ENOENT') return execFileSync('git.exe', ['-C', ROOT, ...args], opts)
    throw error
  }
}

function isRepo() {
  try { git(['rev-parse', '--is-inside-work-tree']); return { ok: true } }
  catch (error) { return { ok: false, reason: (error && error.message) || String(error) } }
}

const problems = []

function scanFile(rel) {
  const abs = path.join(ROOT, rel)
  let size = 0
  try { size = statSync(abs).size } catch { return }
  if (size > 2 * 1024 * 1024) return
  let text = ''
  try { text = readFileSync(abs, 'utf8') } catch { return }

  const user = (process.env.USERPROFILE || '').split(/[\\/]/).filter(Boolean).pop() || ''
  if (user.length >= 3) {
    const re = new RegExp('[A-Za-z]:[\\\\/]+Users[\\\\/]+' + user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i')
    if (re.test(text)) problems.push(`${rel}: 含本机用户名的绝对路径（${user}）`)
  }
  if (SECRET.test(text)) problems.push(`${rel}: 疑似密钥/token`)
  if (QUIZ_MARK.test(text) && GRADE_MARK.test(text)) problems.push(`${rel}: 疑似真实题目与批改结果`)
}

const repo = isRepo()
if (!repo.ok) {
  console.log('不是 git 仓库（大概率是 ~/.dsh/plugins 里的安装副本），跳过泄露检查。')
  if (process.env.LEAK_DEBUG) console.log('原因：' + repo.reason)
  process.exit(0)
}

// 已跟踪的文件才是「会不会传到 GitHub」的关键；未跟踪的产物由 .gitignore 挡着，
// 单独在下面按工作区扫一遍给提醒（防止有人 git add -f）。
const files = git(['ls-files']).split('\n').filter(Boolean)
const artifacts = files.filter((f) => ARTIFACT.some((re) => re.test(f)))
for (const f of artifacts) problems.push(`${f}: 这是引擎产物，不该进仓库`)

// 工作区里散落的产物：不算硬失败，但得提醒（它们可能被 git add -f 强加进去）
const stray = []
;(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const abs = path.join(dir, entry.name)
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/')
    if (entry.isDirectory()) { walk(abs); continue }
    if (ARTIFACT.some((re) => re.test(rel))) stray.push(rel)
  }
})(ROOT)

const suspicious = files.filter((f) => !artifacts.includes(f) && /\.(md|mjs|js|json|ps1|yml|txt)$/i.test(f))
for (const f of suspicious) scanFile(f)

if (stray.length) {
  console.warn('注意：仓库目录里有引擎产物（已被 .gitignore 忽略，别用 git add -f 硬加）：')
  for (const f of stray.slice(0, 10)) console.warn('  · ' + f)
  if (stray.length > 10) console.warn(`  · …… 共 ${stray.length} 个`)
}

if (problems.length) {
  console.error('\n发现疑似泄露，别提交：')
  for (const p of problems) console.error('  - ' + p)
  console.error('\n产物应该只写在数据目录：~/.dsh/auto-answer/work（或 $QUIZ_HOME/work）。')
  process.exit(1)
}

console.log(`泄露检查通过：${files.length} 个被跟踪文件，无产物、无本机路径、无密钥、无题干。`)
