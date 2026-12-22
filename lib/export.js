/**
 * 知识点导出：Markdown / Word(.docx)。
 * 不依赖第三方包，docx 用一个最小 ZIP 写入器（store 无压缩）生成。
 */
import { readKnowledge } from './knowledge.js'

function groupKnowledge(list) {
  const groups = []
  const map = new Map()
  for (const k of list) {
    const subject = k.subject || '未分类'
    if (!map.has(subject)) {
      map.set(subject, { subject, chapters: [], chapterMap: new Map() })
      groups.push(map.get(subject))
    }
    const subjectGroup = map.get(subject)
    const chapter = k.chapter || ''
    if (!subjectGroup.chapterMap.has(chapter)) {
      subjectGroup.chapterMap.set(chapter, { chapter, items: [] })
      subjectGroup.chapters.push(subjectGroup.chapterMap.get(chapter))
    }
    subjectGroup.chapterMap.get(chapter).items.push(k)
  }
  return groups
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

function mdLinkText(s) { return String(s || '').replace(/[\[\]]/g, '').trim() }

export function buildMarkdown(list = readKnowledge()) {
  const groups = groupKnowledge(list)
  const lines = [
    '# 知识点总结',
    '',
    `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
    `- 共 ${list.length} 条，${groups.length} 个科目`,
    ''
  ]
  for (const g of groups) {
    lines.push(`## 科目：${g.subject}`, '')
    for (const c of g.chapters) {
      if (c.chapter) lines.push(`### 章节：${c.chapter}`, '')
      c.items.forEach((k, i) => {
        lines.push(`#### ${i + 1}. ${k.title}`, '')
        if (k.tags && k.tags.length) lines.push(`- 标签：${k.tags.join('、')}`)
        if (k.itemIds && k.itemIds.length) lines.push(`- 关联题目：${k.itemIds.length} 道`)
        if (k.webChecked) lines.push(`- 联网校核：${k.sources && k.sources.length ? '是' : '已检索，未引用具体来源'}`)
        lines.push('', k.content, '')
        if (k.sources && k.sources.length) {
          lines.push('**参考来源**', '')
          for (const s of k.sources) lines.push(`- [${mdLinkText(s.title || s.url)}](${s.url})`)
          lines.push('')
        }
      })
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

function xmlEsc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function wordParagraph(text, { bold = false, size = 22, indent = false } = {}) {
  const props = []
  if (bold) props.push('<w:b/>')
  if (size) props.push(`<w:sz w:val="${size}"/>`)
  const pPr = indent ? '<w:pPr><w:ind w:left="360"/></w:pPr>' : ''
  return `<w:p>${pPr}<w:r><w:rPr>${props.join('')}</w:rPr><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`
}

function wordLines(text, opts) {
  return String(text || '').split(/\r?\n/).map((line) => {
    let t = line.trim()
    let indent = !!opts.indent
    if (/^([-*·•])\s+/.test(t)) {
      t = '• ' + t.replace(/^([-*·•])\s+/, '')
      indent = true
    }
    return wordParagraph(t, { ...opts, indent })
  }).join('')
}

export function buildDocx(list = readKnowledge()) {
  const groups = groupKnowledge(list)
  const body = []
  body.push(wordParagraph('知识点总结', { bold: true, size: 36 }))
  body.push(wordParagraph(`共 ${list.length} 条，${groups.length} 个科目 · 导出时间 ${new Date().toLocaleString('zh-CN')}`, { size: 20 }))
  for (const g of groups) {
    body.push(wordParagraph(`科目：${g.subject}`, { bold: true, size: 30 }))
    for (const c of g.chapters) {
      if (c.chapter) body.push(wordParagraph(`章节：${c.chapter}`, { bold: true, size: 26 }))
      c.items.forEach((k, i) => {
        body.push(wordParagraph(`${i + 1}. ${k.title}`, { bold: true, size: 24 }))
        if (k.tags && k.tags.length) body.push(wordParagraph(`标签：${k.tags.join('、')}`, { size: 20 }))
        if (k.itemIds && k.itemIds.length) body.push(wordParagraph(`关联题目：${k.itemIds.length} 道`, { size: 20 }))
        if (k.webChecked) body.push(wordParagraph(`联网校核：${k.sources && k.sources.length ? '是' : '已检索，未引用具体来源'}`, { size: 20 }))
        body.push(wordLines(k.content, { size: 22 }))
        if (k.sources && k.sources.length) {
          body.push(wordParagraph('参考来源：', { bold: true, size: 22 }))
          for (const s of k.sources) body.push(wordParagraph(`• ${s.title || s.url}  ${s.url}`, { size: 20, indent: true }))
        }
        body.push(wordParagraph('', { size: 20 }))
      })
    }
  }
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
    '</w:body></w:document>'

  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>'
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>'

  return zipStore([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') }
  ])
}

// ---- 最小 ZIP（store） ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d = new Date()) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1f)
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f)
  return { time, date }
}

function zipStore(files) {
  const { time, date } = dosDateTime()
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8')
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(date, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralStart = offset
  const centralSize = centralParts.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(centralStart, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, ...centralParts, end])
}

/**
 * @param {'md'|'docx'} format
 * @returns {{ filename: string, mime: string, data: Buffer }}
 */
export function exportKnowledge(format = 'md') {
  const list = readKnowledge()
  const date = stamp()
  if (format === 'docx') {
    return {
      filename: `知识点总结-${date}.docx`,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      data: buildDocx(list)
    }
  }
  const text = buildMarkdown(list)
  return {
    filename: `知识点总结-${date}.md`,
    mime: 'text/markdown; charset=utf-8',
    data: Buffer.from(text, 'utf8')
  }
}
