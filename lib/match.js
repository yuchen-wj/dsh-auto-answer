/**
 * 复用扩展里那套已测过的匹配逻辑（vendor/util.js + vendor/matcher.js 是原文件拷贝）。
 * 那两个文件是 IIFE，挂在 window/globalThis 上；这里给它们一个假的 window 承载。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function loadVendor(name, sandbox) {
  const src = readFileSync(path.join(HERE, 'vendor', name), 'utf8')
  // eslint-disable-next-line no-new-func
  const fn = new Function('window', 'globalThis', src)
  fn(sandbox, sandbox)
}

let cached = null
function api() {
  if (cached) return cached
  // 两个文件必须活在同一个 sandbox 里：matcher.js 加载时会读同级的 XZT.util
  const sandbox = {}
  loadVendor('util.js', sandbox)
  loadVendor('matcher.js', sandbox)
  cached = { util: sandbox.XZT.util, matcher: sandbox.XZT.matcher }
  return cached
}

export function buildIndex(items) {
  const { util, matcher } = api()
  const normalized = (items || []).map((it) => ({
    id: it.id || '',
    type: it.type || 'single',
    stem: it.stem || '',
    stemKey: it.stemKey || util.normalizeStem(it.stem || ''),
    answer: String(it.answer === undefined || it.answer === null ? '' : it.answer),
    options: it.options || []
  }))
  return { index: matcher.build(normalized), count: normalized.length }
}

/**
 * @returns {{ n, status, score, letters: string[], note: string }}
 */
export function matchQuestion(question, index, settings) {
  const { util, matcher } = api()
  const q = {
    type: question.type || 'single',
    stem: question.stem || '',
    stemKey: util.normalizeStem(question.stem || ''),
    options: (question.options || []).map((o, i) => ({
      index: i,
      letter: o.letter || String.fromCharCode(65 + i),
      text: o.text || ''
    })),
    blankCount: 1
  }
  const found = matcher.find(q, index, settings)
  const out = { n: question.n, status: found.status, score: Number((found.score || 0).toFixed(3)), letters: [], note: '' }
  if (found.item) {
    out.matchedStem = found.item.stem
    out.answer = found.item.answer
    const plan = matcher.resolve(found.item, q)
    if (plan.ok) {
      out.letters = (plan.clicks || []).map((i) => q.options[i] && q.options[i].letter).filter(Boolean)
      out.note = plan.note || ''
    } else {
      out.note = plan.error || '答案落不到页面'
      if (out.status === 'hit') out.status = 'unmappable'
    }
  }
  return out
}
