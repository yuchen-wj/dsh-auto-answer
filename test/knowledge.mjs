/**
 * 知识点总结 / 题库接口测试：node test/knowledge.mjs
 * 全程在临时目录里跑，不碰真实的 bank.json，也不调用模型与引擎。
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const url = (rel) => pathToFileURL(path.join(HERE, '..', rel)).href

const tmp = mkdtempSync(path.join(os.tmpdir(), 'quiz-knowledge-'))
process.env.QUIZ_HOME = tmp
mkdirSync(tmp, { recursive: true })
writeFileSync(path.join(tmp, 'bank.json'), JSON.stringify({
  name: '测试题库',
  createdAt: '2026-01-01T00:00:00.000Z',
  items: [
    { type: 'single', stem: '示例题干甲：关于示例主题的正确说法是（　）。', answer: 'C' },
    { type: 'multi', stem: '示例题干乙：以下属于示例组合项的有', answer: 'ABD' },
    { type: 'judge', stem: '示例题干丙：示例陈述为真', answer: '对' }
  ]
}), 'utf8')

let pass = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { console.error('  ✗ ' + name + (extra ? ' — ' + extra : '')); process.exitCode = 1 }
}

console.log('\n[1] 题目 id 与列表')
const k = await import(url('lib/knowledge.js'))
const q1 = k.listQuestions()
ok('读到 3 道题', q1.length === 3)
ok('题型有中文标签', q1[0].typeLabel === '单选' && q1[1].typeLabel === '多选')
ok('id 稳定', k.questionId({ type: 'single', stem: 'abc' }) === k.questionId({ type: 'single', stem: 'abc' }))
ok('不同题干 id 不同', k.questionId({ type: 'single', stem: 'abc' }) !== k.questionId({ type: 'single', stem: 'abd' }))
ok('优先用题目原有 id', k.questionId({ id: 'orig-1', stem: 'x' }) === 'orig-1')

console.log('\n[2] 解析模型输出')
const parsed = k.parseGenerated('```json\n[{"title":" 示例主题 ","content":"- 第一条\\n- 第二条","tags":"示例、标签","itemIndexes":[1]},{"title":"示例主题二","content":"要点二","tags":["示例"],"itemIndexes":[2]},{"title":"坏的条目"}]\n```')
ok('解析出 2 条有效知识点', parsed.length === 2, JSON.stringify(parsed))
ok('标题去掉首尾空格', parsed[0].title === '示例主题')
ok('字符串标签被拆分', parsed[0].tags.length === 2)
ok('题号被解析', parsed[0].indexes[0] === 1)
const parsedSubject = k.parseGenerated('[{"title":"T","subject":"科目A","chapter":"章节A","content":"C","itemIndexes":[1],"sources":["https://example.com/a"]}]')[0]
ok('解析出科目', parsedSubject.subject === '科目A')
ok('解析出章节', parsedSubject.chapter === '章节A')
ok('解析出来源 URL', parsedSubject.sourceUrls[0] === 'https://example.com/a')
ok('也支持 {knowledge:[...]}', k.parseGenerated('{"knowledge":[{"title":"T","content":"C"}]}').length === 1)
ok('单个知识点对象也能救回来', k.parseGenerated('{"title":"单条","content":"内容"}').length === 1)
ok('对象里任意数组字段也能认', k.parseGenerated('{"知识点":[{"title":"T2","content":"C2"}]}')[0].title === 'T2')
ok('字符串里没转义的换行能修好', k.parseGenerated('{"title":"换行","content":"第一行\n第二行"}')[0].content === '第一行\n第二行')
ok('尾逗号能修好', k.parseGenerated('{"knowledge":[{"title":"尾逗号","content":"内容"},]}').length === 1)
let threw = false
try { k.parseGenerated('not json') } catch { threw = true }
ok('非 JSON 会报错', threw)

console.log('\n[3] 保存、合并、删除')
const saved = k.saveKnowledge({ title: '手写知识点', content: '第一版内容', tags: ['手写'] })
ok('新增一条', saved.id && k.readKnowledge().length === 1)
ok('没写科目时归未分类', k.readKnowledge()[0].subject === '未分类')
k.saveKnowledge({ id: saved.id, subject: '测试科目', title: '手写知识点', content: '第一版内容' })
ok('可以改科目', k.readKnowledge()[0].subject === '测试科目')
k.saveKnowledge({ id: saved.id, chapter: '测试章节', title: '手写知识点', content: '第一版内容' })
ok('可以改章节', k.readKnowledge()[0].chapter === '测试章节')
k.saveKnowledge({ id: saved.id, title: '手写知识点', content: '第二版内容' })
ok('按 id 修改内容', k.readKnowledge()[0].content === '第二版内容')
ok('修改保留原标签', k.readKnowledge()[0].tags[0] === '手写')
k.upsertKnowledge([
  { title: '手写知识点', content: '模型更新', tags: ['模型'], itemIds: [q1[0].id] },
  { title: '模型新增', content: '模型内容', tags: ['新增'], itemIds: [q1[1].id] }
], 'fake/model')
const after = k.readKnowledge()
ok('同标题合并而不是重复', after.length === 2, JSON.stringify(after.map((x) => x.title)))
const merged = after.find((x) => x.title === '手写知识点')
ok('合并后内容更新', merged.content === '模型更新')
ok('合并后标签并集', merged.tags.includes('手写') && merged.tags.includes('模型'))
ok('合并后记录来源题号', merged.itemIds.includes(q1[0].id))
k.deleteKnowledge(saved.id)
ok('按 id 删除', k.readKnowledge().length === 1)

console.log('\n[4] 题库文件原样保留')
const raw = JSON.parse((await import('node:fs')).readFileSync(path.join(tmp, 'bank.json'), 'utf8'))
ok('name 没丢', raw.name === '测试题库')
ok('items 没丢', raw.items.length === 3)
ok('knowledge 与题目同文件', Array.isArray(raw.knowledge))

console.log('\n[5] HTTP 接口（不触发引擎与模型）')
const api = await import(url('lib/api.js'))
const handler = api.createHandler({})
function request(method, route, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method
    req.url = api.API_PREFIX + route
    req.headers = {}
    const chunks = []
    const res = {
      writeHead(code) { this.status = code },
      end(buf) { chunks.push(Buffer.from(buf)); resolve({ status: this.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) }
    }
    handler(req, res).catch(reject)
  })
}
const s = await request('GET', '/state')
ok('GET /state 200', s.status === 200)
ok('state 返回题目与知识点', s.json.questions.length === 3 && s.json.knowledge.length === 1)
ok('state 带统计', s.json.stats.questions === 3 && s.json.stats.knowledge === 1)
const bad = await request('POST', '/knowledge/delete', {})
ok('缺少 id 返回 400', bad.status === 400)
const notFound = await request('GET', '/nope')
ok('未知接口返回 404', notFound.status === 404)
mkdirSync(path.join(tmp, 'work'), { recursive: true })
writeFileSync(path.join(tmp, 'work', 'progress.txt'), '[10:00:00] 扫描中\n', 'utf8')
const progress = await request('GET', '/progress')
ok('GET /progress 返回进度', progress.status === 200 && progress.json.text.includes('扫描中'))
const noConfirm = await request('POST', '/open-edge', {})
ok('open-edge 不带确认会拒绝', noConfirm.status === 400)
const imgNoCoords = await request('POST', '/image/click', {})
ok('image/click 缺坐标返回 400', imgNoCoords.status === 400)
const imgNoConfirm = await request('POST', '/image/click', { x: 1, y: 2 })
ok('image/click 不带确认会拒绝', imgNoConfirm.status === 400)

console.log('\n[6] 总结接口（假模型，不联网）')
const fakeCtx = {
  get(name) {
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
    if (name === 'llm') return {
      stream() {
        return (async function* () {
          yield {
            type: 'text-delta',
            index: 0,
            text: '[{"title":"生成的知识点","content":"- 第一条","tags":["自动"],"itemIndexes":[1]}]'
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
    }
    return undefined
  }
}
const handler2 = api.createHandler(fakeCtx)
function request2(method, route, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method
    req.url = api.API_PREFIX + route
    req.headers = {}
    const chunks = []
    const res = {
      writeHead(code) { this.status = code },
      end(buf) { chunks.push(Buffer.from(buf)); resolve({ status: this.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) }
    }
    handler2(req, res).catch(reject)
  })
}
const gen = await request2('POST', '/knowledge/generate', {})
ok('POST /knowledge/generate 200', gen.status === 200, JSON.stringify(gen.json).slice(0, 200))
ok('总结后 state 仍是题目数组', Array.isArray(gen.json.questions) && gen.json.questions.length === 3)
ok('另外给出 questionCount', gen.json.questionCount === 3)
ok('生成 1 条并保存', gen.json.generated === 1 && gen.json.knowledge.length === 2)
ok('总结结果带模型路由', gen.json.route === 'fake/fake-model')
const listed = k.readKnowledge()
ok('知识点写进了 bank.json', listed.some((x) => x.title === '生成的知识点'))
ok('来源题目被关联', listed.find((x) => x.title === '生成的知识点').itemIds.includes(q1[0].id))

console.log('\n[7] 联网校核')
k.deleteAllKnowledge()
const webCtx = {
  get(name) {
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
    if (name === 'web') return {
      async search() {
        return {
          sources: [{ title: '参考资料', url: 'https://example.com/ref', snippet: '可补充的知识点资料' }],
          content: '检索摘要',
          truncated: false
        }
      }
    }
    if (name === 'llm') return {
      stream(options) {
        const prompt = options.messages[0].content[0].text
        return (async function* () {
          if (prompt.includes('联网检索资料')) {
            yield {
              type: 'text-delta',
              index: 0,
              text: '[{"title":"生成的知识点","subject":"测试科目","chapter":"测试章节","content":"- 已联网核对","tags":["联网"],"sources":["https://example.com/ref","https://fake.example/x"]}]'
            }
          } else {
            yield {
              type: 'text-delta',
              index: 0,
              text: '[{"title":"生成的知识点","subject":"测试科目","chapter":"测试章节","content":"- 题目总结","tags":["题目"],"itemIndexes":[1]}]'
            }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
    }
    return undefined
  }
}
const handler3 = api.createHandler(webCtx)
function request3(method, route, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method
    req.url = api.API_PREFIX + route
    req.headers = {}
    const chunks = []
    const res = {
      writeHead(code) { this.status = code },
      end(buf) { chunks.push(Buffer.from(buf)); resolve({ status: this.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) }
    }
    handler3(req, res).catch(reject)
  })
}
const webGen = await request3('POST', '/knowledge/generate', {})
ok('联网校核接口 200', webGen.status === 200, JSON.stringify(webGen.json).slice(0, 200))
ok('返回联网校核统计', !!(webGen.json.web && webGen.json.web.available && webGen.json.web.searched === 1 && webGen.json.web.verified === 1))
const webItem = k.readKnowledge().find((x) => x.title === '生成的知识点')
ok('保留允许的来源', !!webItem && webItem.sources.length === 1 && webItem.sources[0].url === 'https://example.com/ref')
ok('过滤掉模型编造的来源', !!webItem && !webItem.sources.some((s) => /fake/.test(s.url)))
ok('内容被联网校订', !!webItem && webItem.content.includes('已联网核对'))
ok('标记为已联网校核', !!webItem && webItem.webChecked === true)
ok('科目保留', !!webItem && webItem.subject === '测试科目')
ok('章节保留', !!webItem && webItem.chapter === '测试章节')

console.log('\n[8] 导出 Markdown / Word')
const md = await request3('POST', '/export', { format: 'md' })
ok('导出 Markdown 200', md.status === 200 && md.json.filename.endsWith('.md'))
const mdText = Buffer.from(md.json.base64, 'base64').toString('utf8')
ok('Markdown 按科目分组', mdText.includes('## 科目：测试科目'))
ok('Markdown 含正文与来源', mdText.includes('已联网核对') && mdText.includes('https://example.com/ref'))
const docx = await request3('POST', '/export', { format: 'docx' })
ok('导出 Word 200', docx.status === 200 && docx.json.filename.endsWith('.docx'))
const docxBuf = Buffer.from(docx.json.base64, 'base64')
ok('docx 是 ZIP 头', docxBuf[0] === 0x50 && docxBuf[1] === 0x4b)
ok('docx 含 document.xml', docxBuf.includes(Buffer.from('word/document.xml')))
ok('docx 含中文内容', docxBuf.includes(Buffer.from('测试科目')))

console.log('\n[9] 主观题接口（假模型，不联网）')
const answerCtx = {
  get(name) {
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
    if (name === 'llm') return {
      stream() {
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: '这是模型生成的答案' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      }
    }
    return undefined
  }
}
const handler4 = api.createHandler(answerCtx)
function request4(method, route, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    req.method = method
    req.url = api.API_PREFIX + route
    req.headers = {}
    const chunks = []
    const res = {
      writeHead(code) { this.status = code },
      end(buf) { chunks.push(Buffer.from(buf)); resolve({ status: this.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) }
    }
    handler4(req, res).catch(reject)
  })
}
const ans = await request4('POST', '/text/answer', { question: '请回答这道论述题' })
ok('POST /text/answer 200', ans.status === 200, JSON.stringify(ans.json).slice(0, 200))
ok('返回模型答案', String(ans.json.text || '').includes('这是模型生成的答案'))
const noQ = await request4('POST', '/text/answer', {})
ok('缺少题目返回 400', noQ.status === 400)
const emptyFill = await request4('POST', '/text/fill', {})
ok('空填答案返回正常提示', emptyFill.status === 200 && String(emptyFill.json.text || '').includes('没有给要填的文字'))

rmSync(tmp, { recursive: true, force: true })
console.log(`\n通过 ${pass} 项`)
