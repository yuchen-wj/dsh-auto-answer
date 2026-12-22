/**
 * 知识点总结与题库浏览。
 *
 * 数据放哪儿：和题库同一个 bank.json（<数据目录>/bank.json），
 *   { name, createdAt, items: [...题目], knowledge: [...] }
 * knowledge 是数组，一条一个知识点：
 *   { id, subject, title, content, tags, itemIds, sources, webChecked, createdAt, updatedAt, model }
 * itemIds 指向题目 id（题目没有 id 时按「题型 + 题干」算一个稳定 id）。
 * subject 是科目/章节，界面按它分组；sources 是联网校核时用到的来源链接。
 * 这样题目匹配逻辑完全不受影响，题库、知识点在同一个文件里，随时可以一起备份和翻阅。
 */
import crypto from 'node:crypto'
import { bankPath, readJson, writeJson } from './store.js'
import { askModel } from './llm.js'

const TYPE_LABEL = { single: '单选', multi: '多选', judge: '判断', fill: '填空', short: '简答' }

/** 每道题一个稳定 id：优先用原 id，否则按题型+题干哈希。 */
export function questionId(item) {
  if (item && typeof item.id === 'string' && item.id.trim()) return item.id.trim()
  const base = `${(item && item.type) || 'single'}\u0000${String((item && item.stem) || '')}`
  return 'q-' + crypto.createHash('sha1').update(base).digest('hex').slice(0, 10)
}

function rawBank() {
  const raw = readJson(bankPath(), null)
  if (!raw) return { items: [] }
  if (Array.isArray(raw)) return { items: raw }
  if (typeof raw === 'object') return { ...raw, items: Array.isArray(raw.items) ? raw.items : [] }
  return { items: [] }
}

function cleanText(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max)
}

function cleanTitle(v) { return cleanText(v, 80).replace(/\s+/g, ' ') }

function cleanSubject(v) { return cleanText(v, 40).replace(/\s+/g, ' ') }

function cleanTags(v) {
  const list = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[,，、\s]+/) : [])
  const out = []
  for (const t of list) {
    const s = String(t || '').trim().slice(0, 24)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 8) break
  }
  return out
}

function cleanIds(v) {
  const list = Array.isArray(v) ? v : []
  const out = []
  for (const id of list) {
    const s = String(id || '').trim()
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 100) break
  }
  return out
}

function cleanSources(v) {
  const list = Array.isArray(v) ? v : []
  const out = []
  for (const s of list) {
    let title = ''
    let url = ''
    if (typeof s === 'string') url = s.trim()
    else if (s && typeof s === 'object') {
      title = cleanText(s.title, 120)
      url = String(s.url || '').trim()
    }
    if (!/^https?:\/\//i.test(url)) continue
    if (out.some((x) => x.url === url)) continue
    out.push({ title: title || url, url })
    if (out.length >= 6) break
  }
  return out
}

function getService(ctx, name) {
  try {
    const v = typeof ctx.get === 'function' ? ctx.get(name) : undefined
    return v ?? ctx[name]
  } catch { return undefined }
}

/** 题库里的题目（给界面看、给总结用的统一结构） */
export function listQuestions() {
  const raw = rawBank()
  return raw.items
    .filter((it) => it && typeof it === 'object' && String(it.stem || '').trim())
    .map((item, i) => ({
      id: questionId(item),
      index: i + 1,
      type: item.type || 'single',
      typeLabel: TYPE_LABEL[item.type] || item.type || '题目',
      stem: String(item.stem || '').trim(),
      answer: String(item.answer === undefined || item.answer === null ? '' : item.answer),
      options: Array.isArray(item.options)
        ? item.options.map((o) => (typeof o === 'string' ? o : String((o && o.text) || '')))
        : [],
      source: String(item.source || '')
    }))
}

/** 已保存的知识点 */
export function readKnowledge() {
  const raw = rawBank()
  const list = Array.isArray(raw.knowledge) ? raw.knowledge : []
  return list
    .filter((k) => k && typeof k === 'object')
    .map((k, i) => ({
      id: String(k.id || `k-${i + 1}`),
      subject: cleanSubject(k.subject) || '未分类',
      chapter: cleanSubject(k.chapter),
      title: cleanTitle(k.title) || '未命名知识点',
      content: cleanText(k.content, 12000),
      tags: cleanTags(k.tags),
      itemIds: cleanIds(k.itemIds),
      sources: cleanSources(k.sources),
      webChecked: k.webChecked === true,
      createdAt: k.createdAt || '',
      updatedAt: k.updatedAt || '',
      model: k.model || ''
    }))
}

function writeKnowledge(list) {
  const raw = rawBank()
  writeJson(bankPath(), { ...raw, knowledge: list })
}

/** 新增或修改一条（带 id 就是改，没带就是新建） */
export function saveKnowledge(input) {
  const src = input && typeof input === 'object' ? input : {}
  const title = cleanTitle(src.title)
  const content = cleanText(src.content, 12000)
  if (!title) throw new Error('知识点标题不能为空')
  if (!content) throw new Error('知识点内容不能为空')
  const list = readKnowledge()
  const now = new Date().toISOString()
  const tags = src.tags === undefined ? null : cleanTags(src.tags)
  const itemIds = cleanIds(src.itemIds)
  const subject = cleanSubject(src.subject)
  const chapter = cleanSubject(src.chapter)
  const sources = src.sources === undefined ? null : cleanSources(src.sources)
  if (src.id) {
    const i = list.findIndex((k) => k.id === String(src.id))
    if (i >= 0) {
      list[i] = {
        ...list[i],
        title,
        content,
        subject: subject || list[i].subject,
        chapter: chapter || list[i].chapter,
        tags: tags === null ? list[i].tags : tags,
        itemIds: itemIds.length ? itemIds : list[i].itemIds,
        sources: sources === null ? list[i].sources : sources,
        webChecked: typeof src.webChecked === 'boolean' ? src.webChecked : list[i].webChecked,
        updatedAt: now
      }
      writeKnowledge(list)
      return list[i]
    }
  }
  const item = {
    id: src.id ? String(src.id) : 'k-' + crypto.randomUUID().slice(0, 8),
    subject: subject || '未分类',
    chapter,
    title,
    content,
    tags: tags || [],
    itemIds,
    sources: sources || [],
    webChecked: src.webChecked === true,
    createdAt: now,
    updatedAt: now,
    model: String(src.model || '')
  }
  list.push(item)
  writeKnowledge(list)
  return item
}

export function deleteKnowledge(id) {
  const key = String(id || '')
  if (!key) throw new Error('缺少知识点 id')
  const list = readKnowledge().filter((k) => k.id !== key)
  writeKnowledge(list)
  return list
}

export function deleteAllKnowledge() {
  writeKnowledge([])
  return []
}

/** 把模型给的新知识点写回：同标题就更新内容并合并来源题号，不同标题就新增。 */
export function upsertKnowledge(items, model) {
  const list = readKnowledge()
  const now = new Date().toISOString()
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase()
  for (const g of Array.isArray(items) ? items : []) {
    const title = cleanTitle(g.title)
    const content = cleanText(g.content, 12000)
    if (!title || !content) continue
    const tags = cleanTags(g.tags)
    const itemIds = cleanIds(g.itemIds)
    const subject = cleanSubject(g.subject)
    const chapter = cleanSubject(g.chapter)
    const sources = g.sources === undefined ? null : cleanSources(g.sources)
    const i = list.findIndex((k) => norm(k.title) === norm(title))
    if (i >= 0) {
      list[i] = {
        ...list[i],
        content,
        subject: subject || list[i].subject || '未分类',
        chapter: chapter || list[i].chapter || '',
        tags: [...new Set([...(list[i].tags || []), ...tags])].slice(0, 8),
        itemIds: [...new Set([...(list[i].itemIds || []), ...itemIds])].slice(0, 100),
        sources: sources === null ? list[i].sources : sources,
        webChecked: g.webChecked === true ? true : (g.webChecked === false ? false : list[i].webChecked),
        updatedAt: now,
        model: model || list[i].model || ''
      }
    } else {
      list.push({
        id: 'k-' + crypto.randomUUID().slice(0, 8),
        subject: subject || '未分类',
        chapter,
        title,
        content,
        tags,
        itemIds,
        sources: sources || [],
        webChecked: g.webChecked === true,
        createdAt: now,
        updatedAt: now,
        model: model || ''
      })
    }
  }
  writeKnowledge(list)
  return list
}

function extractJson(text) {
  let s = String(text === undefined || text === null ? '' : text).trim()
  if (/^```/.test(s)) s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const tryParse = (t) => { try { return JSON.parse(t) } catch { return null } }
  let v = tryParse(s)
  if (v) return v
  for (const [open, close] of [['[', ']'], ['{', '}']]) {
    const a = s.indexOf(open)
    const b = s.lastIndexOf(close)
    if (a >= 0 && b > a) {
      const sub = s.slice(a, b + 1)
      v = tryParse(sub) ?? tryParse(repairJson(sub))
      if (v) return v
    }
  }
  return null
}

/** 模型偶尔会把字符串里的换行直接写出来，或者多写一个尾逗号；尽量修掉再解析。 */
function repairJson(s) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) { out += ch; escaped = false; continue }
      if (ch === '\\') { out += ch; escaped = true; continue }
      if (ch === '"') { inString = false; out += ch; continue }
      if (ch === '\n') { out += '\\n'; continue }
      if (ch === '\r') continue
      if (ch === '\t') { out += '\\t'; continue }
      out += ch
    } else {
      if (ch === '"') inString = true
      out += ch
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1')
}

function indexList(v) {
  const arr = Array.isArray(v)
    ? v
    : (typeof v === 'string' ? v.split(/[,，、\s]+/) : [])
  return arr
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n >= 1)
}

function titleKey(v) { return String(v || '').replace(/\s+/g, '').toLowerCase() }

/** 解析模型输出：只认 JSON，字段缺了能补的都补一下。 */
export function parseGenerated(text) {
  const v = extractJson(text)
  let arr = Array.isArray(v)
    ? v
    : (v && Array.isArray(v.knowledge) ? v.knowledge : (v && Array.isArray(v.items) ? v.items : null))
  if (!arr && v && typeof v === 'object' && (v.title || v.content)) arr = [v]
  if (!arr && v && typeof v === 'object') {
    const firstArray = Object.values(v).find((x) => Array.isArray(x))
    if (firstArray && firstArray.length && firstArray.every((x) => x && typeof x === 'object')) arr = firstArray
  }
  if (!arr) throw new Error('模型返回的不是知识点 JSON')
  const out = []
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue
    const title = cleanTitle(raw.title ?? raw.name)
    let content = raw.content ?? raw.summary ?? ''
    if (!content && Array.isArray(raw.points)) content = raw.points.map((p) => '- ' + String(p)).join('\n')
    content = cleanText(content, 12000)
    if (!title || !content) continue
    const indexes = indexList(raw.itemIndexes ?? raw.questionIndexes ?? raw.questions)
    const sourceUrls = Array.isArray(raw.sources)
      ? raw.sources.map((s) => (typeof s === 'string' ? s : (s && s.url) || '')).filter(Boolean)
      : []
    out.push({
      title,
      subject: cleanSubject(raw.subject ?? raw.category ?? raw.chapter),
      chapter: cleanText(raw.chapter ?? raw.topic ?? raw.section, 60).replace(/\s+/g, ' '),
      content,
      tags: cleanTags(raw.tags ?? raw.keywords),
      indexes,
      sourceUrls: cleanSources(sourceUrls).map((s) => s.url)
    })
  }
  if (!out.length) throw new Error('模型没有返回可用的知识点')
  return out
}

/** 给模型看的一批题目 + 要求 */
export function buildKnowledgePrompt(questions, existingTitles, hint, meta = {}) {
  const subjects = Array.isArray(meta.subjects) ? meta.subjects.filter(Boolean) : []
  const chapters = Array.isArray(meta.chapters) ? meta.chapters.filter(Boolean) : []
  const lines = [
    '你是一位细心的复习助教。下面是若干道题（带答案），请据此把这批题目涉及的知识点整理成可长期翻阅的总结。',
    '你的回复必须且只能是一个合法的 JSON 数组：第一个字符是 [，最后一个字符是 ]。不要加 Markdown 代码块标记，不要写任何解释文字。',
    meta.bankName ? `题库名：${String(meta.bankName).slice(0, 80)}` : '',
    '【要求】',
    '- 按主题合并，每个知识点一条；标题简短（20 字以内），内容用 Markdown 分点写清核心概念、易错点和记忆线索，150–300 字。',
    '- 上面这批题最多提炼 6 个知识点，宁可合并，不要凑数。',
    '- 只依据题目和答案，不要编造题目之外的细节。',
    '- subject 写课程/科目名（如「马克思主义基本原理」「高等数学」）；chapter 写该科目下的章节/专题（如「唯物辩证法」「极限与连续」「毛泽东思想」）；同一科目的不同章节要分开，不要把整批题都归到一个 chapter；确实无法判断就写题库名或「未分类」。',
    '- tags 写 2–5 个关键词；itemIndexes 写该知识点对应的题号（下面题目列表里的序号）。',
    '- 如果与已有知识点标题相同，就沿用同一个标题，方便合并更新。',
    existingTitles && existingTitles.length ? `【已有知识点标题】\n${existingTitles.slice(0, 80).map((t) => '- ' + t).join('\n')}` : '',
    subjects.length ? `【已有科目】\n${subjects.slice(0, 40).map((s) => '- ' + s).join('\n')}` : '',
    chapters.length ? `【已有章节】\n${chapters.slice(0, 80).map((s) => '- ' + s).join('\n')}` : '',
    hint ? `【补充要求（优先满足）】${String(hint).slice(0, 500)}` : '',
    '【题目】',
    questions.map((q, i) => {
      const opts = (q.options || []).map((o, j) => `${String.fromCharCode(65 + j)}.${o}`).join(' | ')
      return `${i + 1}. [${q.typeLabel}] ${q.stem}${opts ? `\n   选项：${opts}` : ''}\n   答案：${q.answer || '（无）'}`
    }).join('\n'),
    '只输出一个 JSON 数组，不要任何其他文字或代码块标记：',
    '[{"title":"知识点标题","subject":"课程或科目","chapter":"章节或专题","content":"分点内容","tags":["关键词"],"itemIndexes":[1,2]}]'
  ]
  return lines.filter(Boolean).join('\n')
}

/** 联网校核阶段：把原总结和检索资料交给模型核对、补充。 */
export function buildVerifyPrompt(batch) {
  const lines = [
    '你是严谨的复习资料校订者。下面每个知识点先根据题目整理，后附联网检索到的资料。请逐条核对，修正错误、补充题目没覆盖到的关键点。',
    '【要求】',
    '- 只依据给定的联网资料补充和修正，不要编造资料里没有的内容；资料不可靠或与题目冲突时，保留原总结并说明不采用。',
    '- 每条保持原 title 不变，便于回填。',
    '- subject 和 chapter 保持不变；只有资料明确说明归类有误时才改。',
    '- content 用 Markdown 分点，150–300 字，突出核心概念、易错点和记忆线索。',
    '- tags 写 2–5 个关键词。',
    '- sources 只填下面实际给出的 URL，确实用到的才填，最多 3 个；没用到就留空数组。',
    '只输出一个 JSON 数组，不要任何其他文字或代码块标记：',
    '[{"title":"原样保留的标题","subject":"科目","chapter":"章节","content":"校订后的内容","tags":["关键词"],"sources":["https://..."]}]',
    '【待核对知识点与资料】'
  ]
  batch.forEach((b, i) => {
    lines.push(`\n【知识点 ${i + 1}】`)
    lines.push(`标题：${b.knowledge.title}`)
    lines.push(`科目：${b.knowledge.subject || '未分类'}`)
    lines.push(`章节：${b.knowledge.chapter || '未分章节'}`)
    lines.push(`原总结：\n${b.knowledge.content}`)
    lines.push('联网检索资料：')
    if (!b.results.length) lines.push('- （没有检索到可用资料）')
    b.results.slice(0, 5).forEach((r) => {
      const snippet = String(r.snippet || r.summary || '').replace(/\s+/g, ' ').slice(0, 280)
      lines.push(`- ${String(r.title || '').slice(0, 80)} (${r.url}) ${snippet}`)
    })
    if (b.content) lines.push(`检索摘要：${String(b.content).replace(/\s+/g, ' ').slice(0, 1200)}`)
  })
  lines.push('再次强调：只输出 JSON 数组，title 原样保留，sources 只能使用上面给出的 URL。')
  return lines.join('\n')
}

/** 给工具用：列表文本 */
export function knowledgeText(query) {
  const kw = String(query || '').trim().toLowerCase()
  const list = readKnowledge().filter((k) => {
    if (!kw) return true
    return `${k.title}\n${k.content}\n${k.tags.join(' ')}`.toLowerCase().includes(kw)
  })
  if (!list.length) return '还没有知识点。在左侧栏「自应答」入口里点「总结全部」，或让我调用 quiz_knowledge_generate。'
  return `共 ${list.length} 条知识点\n` + list.map((k, i) => {
    const oneLine = k.content.replace(/\n+/g, ' ').slice(0, 120)
    return `${i + 1}. [${k.subject}${k.chapter ? ' · ' + k.chapter : ''}] ${k.title}${k.tags.length ? ' [' + k.tags.join('、') + ']' : ''}\n   ${oneLine}${k.content.length > 120 ? '…' : ''}`
  }).join('\n')
}

/**
 * 总结知识点并保存到题库。
 * @param {object} ctx 插件 ctx
 * @param {object} options { ids?: string[], replace?: boolean, hint?: string, chunkSize?: number, signal?: AbortSignal }
 * @returns {Promise<{ generated: number, knowledge: object[], route: string, questions: number }>}
 */
export async function generateKnowledge(ctx, options = {}) {
  const all = listQuestions()
  if (!all.length) throw new Error(`题库是空的：${bankPath()}`)
  const ids = Array.isArray(options.ids) && options.ids.length ? new Set(options.ids.map(String)) : null
  const selected = ids ? all.filter((q) => ids.has(q.id)) : all
  if (!selected.length) throw new Error('没有找到要总结的题目')
  if (options.replace && !ids) deleteAllKnowledge()
  let titles = readKnowledge().map((k) => k.title)
  const size = Math.min(60, Math.max(5, Number(options.chunkSize) || 15))
  let generated = 0
  let route = ''
  const generatedTitles = new Set()
  const queue = []
  const meta = {
    bankName: rawBank().name || '',
    subjects: [...new Set(readKnowledge().map((k) => k.subject).filter((s) => s && s !== '未分类'))],
    chapters: [...new Set(readKnowledge().map((k) => k.chapter).filter(Boolean))]
  }
  for (let start = 0; start < selected.length; start += size) queue.push(selected.slice(start, start + size))

  while (queue.length) {
    const chunk = queue.shift()
    let res
    try {
      res = await askModel(ctx, buildKnowledgePrompt(chunk, titles, options.hint, meta), { maxTokens: 8000, signal: options.signal })
    } catch (e) {
      const err = new Error('知识点总结失败：' + (e && e.message ? e.message : e))
      err.generated = generated
      throw err
    }
    route = res.route || route
    const text = res.text || ''
    if ((res.finish === 'max-tokens' || !text.trim()) && chunk.length > 4) {
      const mid = Math.ceil(chunk.length / 2)
      queue.unshift(chunk.slice(0, mid), chunk.slice(mid))
      continue
    }
    let parsed
    try {
      parsed = parseGenerated(text)
    } catch (e) {
      if (chunk.length >= 8) {
        const mid = Math.ceil(chunk.length / 2)
        queue.unshift(chunk.slice(0, mid), chunk.slice(mid))
        continue
      }
      const snippet = String(text || '').replace(/\s+/g, ' ').slice(0, 240)
      const err = new Error('知识点总结失败：' + (e && e.message ? e.message : e) +
        (snippet ? '；模型输出片段：' + snippet : '；模型没有返回文字' + (res.finish ? '（finish=' + res.finish + '）' : '')))
      err.generated = generated
      throw err
    }
    const batch = parsed.map((p) => {
      const qids = p.indexes.length
        ? p.indexes.map((n) => chunk[n - 1] && chunk[n - 1].id).filter(Boolean)
        : chunk.map((q) => q.id)
      generatedTitles.add(titleKey(p.title))
      return {
        title: p.title,
        subject: p.subject,
        chapter: p.chapter,
        content: p.content,
        tags: p.tags,
        itemIds: [...new Set(qids)],
        sources: [],
        webChecked: false,
        model: route
      }
    })
    upsertKnowledge(batch, route)
    generated += batch.length
    titles = readKnowledge().map((k) => k.title)
  }

  const web = { searched: 0, verified: 0, errors: 0, available: false, error: '' }
  if (options.webSearch !== false && generatedTitles.size > 0) {
    const webService = getService(ctx, 'web')
    if (webService && typeof webService.search === 'function') {
      web.available = true
      const llmProvider = route.includes('/') ? route.slice(0, route.indexOf('/')) : undefined
      const current = readKnowledge().filter((k) => generatedTitles.has(titleKey(k.title)))
      const limit = Math.min(current.length, Math.max(1, Number(options.webLimit) || 40))
      const batches = []
      let batch = []
      for (const k of current.slice(0, limit)) {
        let results = []
        let content = ''
        try {
          const query = `${k.title} ${k.tags.slice(0, 3).join(' ')}`.trim()
          const r = await webService.search({
            query,
            maxResults: 3,
            ...(llmProvider ? { llmProvider } : {})
          }, options.signal)
          results = Array.isArray(r && r.sources)
            ? r.sources
              .filter((s) => s && /^https?:\/\//i.test(String(s.url || '')))
              .map((s) => ({ title: s.title || '', url: String(s.url), snippet: s.snippet || s.summary || '' }))
            : []
          content = String((r && r.content) || '')
          web.searched += 1
        } catch (e) {
          web.errors += 1
        }
        if (results.length || content) {
          batch.push({ knowledge: k, results, content })
          if (batch.length >= 4) { batches.push(batch); batch = [] }
        }
      }
      if (batch.length) batches.push(batch)

      for (const group of batches) {
        const allowed = new Map()
        for (const b of group) for (const r of b.results) allowed.set(r.url, { title: r.title || r.url, url: r.url })
        let parsed
        try {
          const r = await askModel(ctx, buildVerifyPrompt(group), { maxTokens: 8000, signal: options.signal })
          parsed = parseGenerated(r.text || '')
          route = r.route || route
        } catch (e) {
          web.errors += 1
          continue
        }
        const updates = []
        for (let i = 0; i < group.length; i++) {
          const b = group[i]
          const p = parsed.find((x) => titleKey(x.title) === titleKey(b.knowledge.title)) ||
            (parsed.length === group.length ? parsed[i] : null)
          if (!p) continue
          const sources = (p.sourceUrls || []).map((u) => allowed.get(u)).filter(Boolean)
          updates.push({
            title: b.knowledge.title,
            subject: p.subject || b.knowledge.subject,
            chapter: p.chapter || b.knowledge.chapter,
            content: p.content,
            tags: p.tags,
            sources,
            webChecked: true
          })
        }
        if (updates.length) {
          upsertKnowledge(updates, route)
          web.verified += updates.length
        }
      }
    } else {
      web.error = '联网搜索服务不可用'
    }
  }

  return { generated, knowledge: readKnowledge(), route, questions: selected.length, web }
}
