/**
 * 左侧栏「自应答」面板用的同源接口：/api/auto-answer/*
 * 面板只认这些 JSON 接口；有没有界面都不影响原有的工具和命令行用法。
 */
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bankPath, workDir } from './store.js'
import { run, scan, status, readText, fillText, analyzePage, ocrScreenResult, clickPoint } from './core.js'
import {
  deleteKnowledge, generateKnowledge, listQuestions, readKnowledge, saveKnowledge
} from './knowledge.js'
import { exportKnowledge } from './export.js'
import { generateAnswer } from './answer.js'

export const API_PREFIX = '/api/auto-answer'
const MAX_BODY = 2 * 1024 * 1024
const execFileAsync = promisify(execFile)
const EDGE_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'open-edge-a11y.cmd')

function sendJson(res, code, body) {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.length),
    'cache-control': 'no-store'
  })
  res.end(bytes)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        req.destroy()
        reject(Object.assign(new Error('请求太大'), { status: 413 }))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        const t = Buffer.concat(chunks).toString('utf8')
        resolve(t.trim() === '' ? {} : JSON.parse(t))
      } catch (e) {
        reject(Object.assign(new Error(`请求体不是合法 JSON：${e.message}`), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

const bad = (m, s = 400) => Object.assign(new Error(m), { status: s })
const ACCESS_FAIL = /没找到像答题页的窗口|选项数还是 0|目标窗口没能切到前台|没找到.*答题页/

async function imageModeResult() {
  const r = await ocrScreenResult()
  return {
    ok: r.ok,
    kind: 'image',
    imageText: r.text,
    image: r.data && r.data.win ? { win: r.data.win, lines: r.data.lines } : null
  }
}

async function imageModePayload(analysis) {
  const img = await imageModeResult()
  if (!img.ok) {
    return {
      text: '无障碍读不到可控制的题目，自动切换到截图模式也失败了：\n' + img.imageText,
      kind: 'unknown',
      analysis
    }
  }
  return {
    text: '无障碍读不到可控制的题目，已自动切换到截图模式。\n' + img.imageText,
    kind: 'image',
    analysis,
    imageText: img.imageText,
    image: img.image
  }
}

function statePayload() {
  const questions = listQuestions()
  const knowledge = readKnowledge()
  return {
    questions,
    knowledge,
    stats: { questions: questions.length, knowledge: knowledge.length },
    bankPath: bankPath(),
    engine: '只填充，不提交'
  }
}

export function createHandler(ctx = {}) {
  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const route = url.pathname.slice(API_PREFIX.length) || '/'
    const m = req.method
    try {
      if (route === '/state' && m === 'GET') {
        return sendJson(res, 200, statePayload())
      }

      if (route === '/progress' && m === 'GET') {
        let text = ''
        try { text = await readFile(path.join(workDir(), 'progress.txt'), 'utf8') } catch { }
        const lines = text.trim().split(/\r?\n/).filter(Boolean).slice(-20)
        return sendJson(res, 200, { text: lines.join('\n'), lines })
      }

      if (route === '/open-edge' && m === 'POST') {
        const body = await readBody(req)
        if (body.confirm !== true) throw bad('需要确认后再关闭并重启 Edge', 400)
        try {
          await execFileAsync(process.env.ComSpec || 'cmd.exe', ['/c', EDGE_SCRIPT], {
            windowsHide: true,
            timeout: 20000
          })
        } catch (e) {
          throw new Error('启动无障碍 Edge 失败：' + String((e && (e.message || e.stderr)) || e))
        }
        return sendJson(res, 200, { text: '已关闭 Edge 并以无障碍模式重新打开，请等几秒后再扫描。' })
      }

      if (route === '/knowledge/generate' && m === 'POST') {
        const body = await readBody(req)
        const ids = Array.isArray(body.ids) && body.ids.length ? body.ids.map(String) : undefined
        const r = await generateKnowledge(ctx, {
          ids,
          replace: body.replace === true,
          hint: body.hint,
          chunkSize: body.chunkSize,
          webSearch: body.webSearch !== false,
          webLimit: body.webLimit
        })
        return sendJson(res, 200, {
          ...statePayload(),
          generated: r.generated,
          route: r.route,
          questionCount: r.questions,
          web: r.web
        })
      }

      if (route === '/export' && m === 'POST') {
        const body = await readBody(req)
        const r = exportKnowledge(String(body.format || 'md') === 'docx' ? 'docx' : 'md')
        return sendJson(res, 200, {
          filename: r.filename,
          mime: r.mime,
          base64: r.data.toString('base64')
        })
      }

      if (route === '/knowledge/save' && m === 'POST') {
        const body = await readBody(req)
        saveKnowledge(body && body.knowledge ? body.knowledge : body)
        return sendJson(res, 200, statePayload())
      }

      if (route === '/knowledge/delete' && m === 'POST') {
        const body = await readBody(req)
        if (!body || !body.id) throw bad('缺少知识点 id')
        deleteKnowledge(body.id)
        return sendJson(res, 200, statePayload())
      }

      if (route === '/status' && m === 'POST') {
        const analysis = await analyzePage()
        if (analysis.kind === 'subjective') {
          return sendJson(res, 200, { text: '当前页是论述/简答/填空题，没有选择题状态可查。直接点「扫描当前页」读题即可。' })
        }
        if (analysis.kind === 'unknown') {
          return sendJson(res, 200, { text: '当前页没有识别到选择题或主观题，先把具体作业答题页打开。' })
        }
        return sendJson(res, 200, { text: await status() })
      }

      if (route === '/scan' && m === 'POST') {
        const body = await readBody(req)
        const analysis = await analyzePage()
        let objectiveText = ''
        let subjectiveText = ''
        let kind = analysis.kind
        const wantObjective = kind === 'objective' || kind === 'mixed'
        const wantSubjective = kind === 'subjective' || kind === 'mixed'
        if (wantObjective) {
          objectiveText = await scan({
            from: body.from,
            to: body.to,
            full: body.full === true,
            allowAnyWindow: true
          })
          if (ACCESS_FAIL.test(objectiveText)) {
            return sendJson(res, 200, await imageModePayload(analysis))
          }
        }
        if (wantSubjective) {
          try {
            subjectiveText = await readText()
          } catch (e) {
            subjectiveText = '主观题读题失败：' + String((e && e.message) || e)
          }
          if (/^主观题读题失败：/.test(subjectiveText)) {
            return sendJson(res, 200, await imageModePayload(analysis))
          }
        }
        if (kind === 'unknown') {
          objectiveText = await scan({
            from: body.from,
            to: body.to,
            full: body.full === true
          })
          if (/共 \d+ 题/.test(objectiveText) && !/^扫描失败/.test(objectiveText)) {
            kind = 'objective'
          } else {
            return sendJson(res, 200, await imageModePayload(analysis))
          }
        }
        const parts = []
        if (kind !== 'unknown') {
          const details = []
          if (analysis.options) details.push(`选项控件 ${analysis.options} 个`)
          if (analysis.questionGroups) details.push(`题目分组 ${analysis.questionGroups} 个`)
          if (analysis.editors) details.push('检测到富文本编辑器')
          if (analysis.typeText) details.push(`题型：${analysis.typeText}`)
          parts.push(`检测到页面类型：${kind === 'mixed' ? '选择题 + 主观题' : (kind === 'objective' ? '选择题' : '主观题/填空题')}${details.length ? '（' + details.join('，') + '）' : ''}`)
        }
        if (objectiveText) parts.push(objectiveText)
        if (subjectiveText) parts.push('【主观题 / 填空题读题】\n' + subjectiveText)
        if (!parts.length) parts.push('没有识别到可作答的题目。请先把具体作业答题页打开。')
        return sendJson(res, 200, {
          text: parts.join('\n\n'),
          kind,
          analysis,
          objectiveText,
          subjectiveText
        })
      }

      if (route === '/text/read' && m === 'POST') {
        const text = await readText()
        return sendJson(res, 200, { text })
      }

      if (route === '/text/fill' && m === 'POST') {
        const body = await readBody(req)
        const text = await fillText({
          text: body.text,
          x: body.x,
          y: body.y,
          clear: body.clear,
          fields: body.fields,
          dryRun: body.dryRun === true
        })
        return sendJson(res, 200, { text })
      }

      if (route === '/text/answer' && m === 'POST') {
        const body = await readBody(req)
        const question = String(body.question || '').trim()
        if (!question) throw bad('缺少题目文字：先读题或扫描当前页')
        const r = await generateAnswer(ctx, question)
        return sendJson(res, 200, { text: r.text, route: r.route })
      }

      if (route === '/image/read' && m === 'POST') {
        const r = await ocrScreenResult()
        return sendJson(res, 200, {
          text: r.text,
          ok: r.ok,
          image: r.data && r.data.win ? { win: r.data.win, lines: r.data.lines } : null
        })
      }

      if (route === '/image/click' && m === 'POST') {
        const body = await readBody(req)
        const x = Number(body.x)
        const y = Number(body.y)
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw bad('需要窗口内坐标 x、y')
        if (body.confirm !== true) throw bad('点击坐标需要确认')
        const text = await clickPoint({ x, y, dryRun: body.dryRun === true })
        return sendJson(res, 200, { text })
      }

      if (route === '/run' && m === 'POST') {
        const body = await readBody(req)
        const text = await run({
          from: body.from,
          to: body.to,
          dryRun: body.dryRun === true,
          threshold: body.threshold,
          force: body.force === true
        })
        if (ACCESS_FAIL.test(text)) {
          const analysis = await analyzePage()
          return sendJson(res, 200, await imageModePayload(analysis))
        }
        return sendJson(res, 200, { text })
      }

      return sendJson(res, 404, { error: `未知接口：${route}` })
    } catch (e) {
      const code = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500
      return sendJson(res, code, { error: String(e?.message || e) })
    }
  }
}
