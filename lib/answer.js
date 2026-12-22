/**
 * 主观题 / 填空题：让 DSH 的模型根据 OCR 读到的题目和知识点总结生成答案。
 * 只生成文字，不直接往页面里填；填不填、改不改由用户在面板里决定。
 */
import { askModel } from './llm.js'
import { readKnowledge } from './knowledge.js'

export function buildAnswerPrompt(questionText) {
  const knowledge = readKnowledge().slice(0, 20).map((k, i) => {
    const content = k.content.replace(/\s+/g, ' ').slice(0, 400)
    return `${i + 1}. ${k.title}：${content}`
  }).join('\n')
  return [
    '下面是学习通答题页的 OCR 文本，可能混有界面文字（字体、字号、工具栏、未提交、提交等）。请先辨认其中的题目，再写出可以直接填进作答框的答案。',
    '【要求】',
    '- 只输出答案正文，不要重复题目、不要解释过程、不要用代码块。',
    '- 论述题 / 简答题按要点分条作答，条理清楚；分值和题目要求可以帮你判断详略。',
    '- 可以参考下面的知识点总结，但不要编造与题目无关的内容。',
    knowledge ? `【知识点参考】\n${knowledge}` : '',
    '【OCR 文本】',
    String(questionText || '').slice(0, 12000),
    '【答案】'
  ].filter(Boolean).join('\n')
}

export async function generateAnswer(ctx, questionText) {
  const r = await askModel(ctx, buildAnswerPrompt(questionText), { maxTokens: 2400 })
  const text = String(r.text || '').trim()
  if (!text) throw new Error('模型没有返回答案')
  return { text, route: r.route }
}
