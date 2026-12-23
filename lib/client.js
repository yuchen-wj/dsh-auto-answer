/**
 * dsh-auto-answer —— 浏览器半侧（手写的 __ModuleLoader__ bundle，无需构建）。
 *
 * 入口：左侧栏「自应答」按钮（sidebar.panellist）+ 主面板（main）。
 * 面板三页：
 *   题库   浏览 bank.json 里的题目，勾选后让模型总结知识点
 *   知识点 随时翻阅已保存的知识点，支持搜索、新增、编辑、删除
 *   作答   在面板里触发预演 / 扫描 / 填充（只填充不提交）
 * 与宿主只走同源 fetch（/api/auto-answer/*）。修改后用 node --check lib/client.js 验证语法。
 */

window.__ModuleLoader__.load({
  id: 'dsh-auto-answer',
  factory: function (require) {
    var module = { exports: {} }
    var React = require('react')
    var h = React.createElement
    var useCallback = React.useCallback
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useState = React.useState

    var NS = 'dsh-auto-answer'
    var API = '/api/auto-answer'

    var EN = {
      'sidebar.title': 'Auto answer',
      'title': 'Auto answer',
      'subtitle': 'Browse the question bank, summarize knowledge points, and fill the quiz page (fill only, never submit).',
      'tab.bank': 'Question bank',
      'tab.knowledge': 'Knowledge',
      'tab.answer': 'Answer',
      'stat.questions': 'Questions',
      'stat.knowledge': 'Knowledge points',
      'search.questions': 'Search stems, options or answers',
      'filter.type': 'Type',
      'type.all': 'All types',
      'type.single': 'Single choice',
      'type.multi': 'Multiple choice',
      'type.judge': 'True / false',
      'type.fill': 'Fill in',
      'type.short': 'Short answer',
      'action.summarizeSelected': 'Summarize selected',
      'action.summarizeAll': 'Summarize all',
      'action.regenerateAll': 'Clear and summarize again',
      'action.clearSelection': 'Clear selection',
      'action.generate': 'Generate',
      'action.cancel': 'Cancel',
      'action.save': 'Save',
      'action.add': 'Add knowledge point',
      'action.edit': 'Edit',
      'action.delete': 'Delete',
      'action.dryRun': 'Preview (no clicks)',
      'action.scan': 'Scan current page',
      'action.fill': 'Start filling',
      'action.status': 'Check status',
      'action.openEdge': 'Open Edge (accessibility)',
      'action.textRead': 'Read question (essay)',
      'action.textAnswer': 'Ask model for answer',
      'action.textFill': 'Fill answer',
      'action.imageRead': 'Read via screenshot',
      'action.imageClick': 'Click this coordinate',
      'hint.status': 'Read-only: checks whether the current quiz page is already answered, how many questions are in view, and how many items the bank has.',
      'hint.dry': 'Dry run: scans and matches the bank, but never clicks options. Use it to check matching before filling.',
      'knowledge.empty': 'No knowledge points yet. On the Question bank tab, select questions and summarize them, or ask me to run quiz_knowledge_generate.',
      'knowledge.search': 'Search titles, content or tags',
      'knowledge.linked': 'Linked to {n} questions',
      'knowledge.sources': 'Sources',
      'knowledge.webChecked': 'Web-checked',
      'filter.subject': 'Subject',
      'subject.all': 'All subjects',
      'subject.uncategorized': 'Uncategorized',
      'action.selectAll': 'Select all shown',
      'action.expandAll': 'Expand all',
      'action.collapseAll': 'Collapse all',
      'action.exportMd': 'Export Markdown',
      'action.exportDocx': 'Export Word',
      'web.check': 'Web check',
      'web.checkHint': 'Search the web to verify and supplement knowledge points',
      'web.summary': 'Web check: searched {searched}, verified {verified}, failed {errors}.',
      'toast.exported': 'Exported',
      'editor.title': 'Title',
      'editor.subject': 'Subject / chapter',
      'editor.content': 'Content (Markdown bullets are fine)',
      'editor.tags': 'Tags (separate with commas)',
      'editor.newTitle': 'New knowledge point',
      'editor.editTitle': 'Edit knowledge point',
      'bank.empty': 'The question bank is empty. Put a bank.json into the data directory first (the path is shown above).',
      'bank.noMatch': 'No matching questions.',
      'loading': 'Loading...',
      'generating': 'Summarizing knowledge points, this may take a while...',
      'confirm.delete': 'Delete this knowledge point?',
      'confirm.regenerate': 'Clear all existing knowledge points and summarize all questions again?',
      'toast.saved': 'Saved',
      'toast.deleted': 'Deleted',
      'answer.note': 'Filling only; the submit button is permanently blacklisted. Put the quiz window in the foreground first, and do not move the mouse or switch windows while it runs. Preview first if unsure.',
      'answer.idle': 'Click a button above. Status, scan, preview and fill all run on the Host.',
      'answer.running': 'Running — do not move the mouse or switch windows...',
      'answer.edgeHint': 'If scanning says the quiz window exposes 0 options, use “Open Edge (accessibility)”, then open the quiz page in Edge and scan again.',
      'answer.typeHint': 'Scan first: it detects multiple-choice vs essay/fill-in pages and switches to screenshot mode automatically when accessibility is unavailable.',
      'text.title': 'Essay / fill-in questions',
      'text.note': 'Read or scan first, write/generate an answer, then fill. Fills only; do not move the mouse or switch windows while it runs.',
      'text.answerPlaceholder': 'Write the answer here, or generate one with “Ask model for answer” and edit it before filling',
      'confirm.text.read': 'About to read the question. Keep the quiz window in the foreground; do not move the mouse or switch windows. Continue?',
      'confirm.text.fill': 'About to fill the answer. Keep the quiz window in the foreground; do not move the mouse or switch windows. It fills only and never submits. Continue?',
      'toast.answerReady': 'Answer generated; you can edit it before filling',
      'error.needQuestion': 'Read or scan the current page first to get the question text',
      'error.needAnswer': 'The answer is still empty',
      'error.needCoords': 'Fill in window-relative x and y first',
      'text.imageTitle': 'Screenshot mode (when accessibility is unavailable)',
      'text.imageNote': 'Automatically enabled when a browser page exposes no controllable options. The y/x in the OCR lines are window-relative coordinates; fill them in and click once after confirming the option position. Never submits.',
      'confirm.imageClick': 'Click window-relative ({x},{y}) once? Make sure this is the option position; it will not submit.',
      'toast.imageMode': 'Accessibility unavailable; switched to screenshot mode',
      'confirm.openEdge': 'This will close all Edge windows, reopen Edge with accessibility enabled, and restore the last session. Continue?',
      'confirm.answer.scan': 'About to scan the current page. Keep the quiz window in the foreground; do not move the mouse or switch windows while it runs. Continue?',
      'confirm.answer.dry': 'About to run a preview. Keep the quiz window in the foreground; do not move the mouse or switch windows while it runs. Preview will not click options. Continue?',
      'confirm.answer.fill': 'About to start filling. Keep the quiz window in the foreground; do not move the mouse or switch windows while it runs. It fills only and never submits. Continue?',
      'selections': '{n} selected',
      'empty.questions': 'No questions yet.'
    }

    var ZH = {
      'sidebar.title': '自应答',
      'title': '自应答',
      'subtitle': '浏览题库、总结知识点、在面板里预演或填充答题页（只填充，不提交）。',
      'tab.bank': '题库',
      'tab.knowledge': '知识点',
      'tab.answer': '作答',
      'stat.questions': '道题',
      'stat.knowledge': '条知识点',
      'search.questions': '搜题干、选项或答案',
      'filter.type': '题型',
      'type.all': '全部题型',
      'type.single': '单选',
      'type.multi': '多选',
      'type.judge': '判断',
      'type.fill': '填空',
      'type.short': '简答',
      'action.summarizeSelected': '总结选中',
      'action.summarizeAll': '总结全部',
      'action.regenerateAll': '清空后重新总结',
      'action.clearSelection': '清空选择',
      'action.generate': '生成',
      'action.cancel': '取消',
      'action.save': '保存',
      'action.add': '新增知识点',
      'action.edit': '编辑',
      'action.delete': '删除',
      'action.dryRun': '预演（不点选）',
      'action.scan': '扫描当前页',
      'action.fill': '开始填充',
      'action.status': '查看状态',
      'action.openEdge': '用无障碍 Edge 打开',
      'action.textRead': '读题（主观题）',
      'action.textAnswer': '让模型作答',
      'action.textFill': '填入答案',
      'action.imageRead': '截图读题',
      'action.imageClick': '点击这个坐标',
      'hint.status': '只读检查：看当前页是否已作答、视野内有多少题、题库有多少条；不会点选。',
      'hint.dry': '预演：只扫描并匹配题库，不点任何选项；用来在实际填充前确认匹配结果。',
      'knowledge.empty': '还没有知识点。到「题库」页勾选题目后点「总结选中」，或让我调用 quiz_knowledge_generate。',
      'knowledge.search': '搜标题、内容或标签',
      'knowledge.linked': '关联 {n} 道题',
      'knowledge.sources': '参考来源',
      'knowledge.webChecked': '已联网校核',
      'filter.subject': '科目',
      'subject.all': '全部科目',
      'subject.uncategorized': '未分类',
      'action.selectAll': '全选当前',
      'action.expandAll': '全部展开',
      'action.collapseAll': '全部折叠',
      'action.exportMd': '导出 Markdown',
      'action.exportDocx': '导出 Word',
      'web.check': '联网校核',
      'web.checkHint': '总结时联网搜索资料，核对并补充知识点',
      'web.summary': '联网校核：检索 {searched} 条，校订 {verified} 条，失败 {errors} 条。',
      'toast.exported': '已导出',
      'editor.title': '标题',
      'editor.subject': '科目 / 章节',
      'editor.content': '内容（可以写 Markdown 分点）',
      'editor.tags': '标签（逗号分隔）',
      'editor.newTitle': '新增知识点',
      'editor.editTitle': '编辑知识点',
      'bank.empty': '题库是空的。先把 bank.json 放到数据目录（路径见上方）。',
      'bank.noMatch': '没有匹配的题目。',
      'loading': '加载中…',
      'generating': '正在总结知识点，可能要一会儿…',
      'confirm.delete': '删除这条知识点？',
      'confirm.regenerate': '清空现有全部知识点并重新总结全部题目？',
      'toast.saved': '已保存',
      'toast.deleted': '已删除',
      'answer.note': '只填充，交卷按钮永久黑名单。先把学习通答题窗口切到前台；执行期间不要移动鼠标、不要切换或最小化窗口。不确定就先点「预演」。',
      'answer.idle': '点上面的按钮。状态、扫描、预演和填充都在宿主上执行。',
      'answer.running': '正在执行：请不要移动鼠标、不要切换或最小化窗口…',
      'answer.edgeHint': '如果扫描提示学习通窗口「选项 0」，点「用无障碍 Edge 打开」，再用 Edge 打开学习通答题页后扫描。',
      'answer.typeHint': '先点「扫描当前页」，它会自动判断题型；读不到无障碍控件时会自动切到截图模式。',
      'text.title': '主观题 / 填空题',
      'text.note': '先读题或扫描，再写/生成答案，最后填入。只填不提交；执行期间不要移动鼠标、不要切换或最小化窗口。',
      'text.answerPlaceholder': '在这里写答案，或点「让模型作答」生成后再修改',
      'confirm.text.read': '即将读题：请保持学习通答题窗口在前台，不要移动鼠标或切换窗口。继续？',
      'confirm.text.fill': '即将把答案填进作答框：请保持窗口在前台，不要移动鼠标或切换窗口。只填充，不提交。继续？',
      'toast.answerReady': '答案已生成，可以修改后再填入',
      'error.needQuestion': '先读题或扫描当前页，拿到题目文字',
      'error.needAnswer': '答案还是空的',
      'error.needCoords': '先填窗口内坐标 x、y',
      'text.imageTitle': '截图模式（无障碍读不到时）',
      'text.imageNote': '浏览器页面读不到可控制的选项控件时自动启用。OCR 行里的 y/x 是窗口内坐标；确认选项位置后填下面坐标点一次，不会提交。',
      'confirm.imageClick': '将在窗口内坐标 ({x},{y}) 点击一次。确认这是选项位置？不会提交。',
      'toast.imageMode': '无障碍读不到，已自动切换到截图模式',
      'confirm.openEdge': '会关闭当前所有 Edge 窗口，再带无障碍参数重新打开并恢复上次会话。继续？',
      'confirm.answer.scan': '即将扫描当前页：请保持学习通答题窗口在前台；执行期间不要移动鼠标、不要切换或最小化窗口。继续？',
      'confirm.answer.dry': '即将预演：请保持学习通答题窗口在前台；执行期间不要移动鼠标、不要切换或最小化窗口。预演不会点选项。继续？',
      'confirm.answer.fill': '即将开始填充：请保持学习通答题窗口在前台；执行期间不要移动鼠标、不要切换或最小化窗口。只填充，不提交。继续？',
      'selections': '已选 {n} 题',
      'empty.questions': '还没有题目。'
    }

    function fmt(text, n) { return String(text).replace('{n}', String(n)) }
    function fmtAll(text, vars) {
      return String(text).replace(/\{(\w+)\}/g, function (_, key) {
        return vars && vars[key] !== undefined ? String(vars[key]) : '{' + key + '}'
      })
    }

    function translate(key, props) {
      if (props && typeof props.t === 'function') {
        try {
          var v = props.t(key)
          if (v && v !== key) return v
        } catch (e) { }
      }
      return ZH[key] || EN[key] || key
    }

    function errText(e) { return e && e.message ? e.message : String(e) }

    function readJson(res) {
      return res.text().then(function (t) {
        var d = null
        try { d = t === '' ? null : JSON.parse(t) } catch (e) { d = null }
        if (!res.ok) throw new Error(d && d.error ? d.error : 'HTTP ' + res.status)
        return d
      })
    }

    function apiGet(p) { return fetch(API + p, { cache: 'no-store' }).then(readJson) }

    function apiPost(p, body) {
      return fetch(API + p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(readJson)
    }

    var CSS = `
.za-root { height:100%; overflow:auto; padding:24px 28px 48px; box-sizing:border-box; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif; }
.za-root * { box-sizing:border-box; }
.za-inner { max-width:1000px; margin:0 auto; display:flex; flex-direction:column; gap:16px; }
.za-head { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
.za-title { margin:0; font-size:22px; font-weight:650; letter-spacing:0.2px; }
.za-subtitle { margin:6px 0 0; font-size:13px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
.za-stats { display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.za-stat { padding:6px 12px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); font-size:12px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.za-tabs { display:flex; gap:4px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.za-tab { appearance:none; background:transparent; border:none; border-bottom:2px solid transparent; margin-bottom:-1px; padding:9px 12px; font-size:14px; color:var(--dsw-alias-label-secondary); cursor:pointer; border-radius:6px 6px 0 0; }
.za-tab:hover { color:var(--dsw-alias-label-primary); }
.za-tab-on { color:var(--dsw-alias-label-primary); border-bottom-color:var(--dsw-alias-brand-primary); font-weight:600; }
.za-card { background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); border-radius:12px; overflow:hidden; }
.za-card-focus { border-color:var(--dsw-alias-brand-primary); }
.za-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 12px; }
.za-input { background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:8px 10px; color:var(--dsw-alias-label-primary); font-size:13px; font-family:inherit; min-width:0; }
.za-input::placeholder { color:var(--dsw-alias-label-secondary); }
.za-input:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.za-search { flex:1 1 220px; }
.za-select { flex:0 0 auto; }
.za-btn { appearance:none; background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:8px 12px; color:var(--dsw-alias-label-primary); cursor:pointer; font-size:13px; line-height:1.25; font-family:inherit; white-space:nowrap; }
.za-btn:hover:not(:disabled) { border-color:var(--dsw-alias-border-l2); }
.za-btn:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.za-btn:disabled { opacity:0.5; cursor:default; }
.za-btn-primary { background:var(--dsw-alias-bg-layer-2); border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-label-primary); font-weight:600; }
.za-btn-primary:hover:not(:disabled) { border-color:var(--dsw-alias-label-primary); }
.za-btn-danger { color:var(--dsw-alias-state-error-primary); }
.za-btn-ghost { background:transparent; border-color:transparent; padding:4px 7px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.za-btn-ghost:hover:not(:disabled) { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); }
.za-hint { font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.5; padding:0 12px 10px; }
.za-count { font-size:12px; color:var(--dsw-alias-label-secondary); margin-left:auto; }
.za-check-label { display:inline-flex; align-items:center; gap:6px; font-size:12.5px; color:var(--dsw-alias-label-secondary); cursor:pointer; white-space:nowrap; }
.za-check-label input { accent-color:var(--dsw-alias-brand-primary); }
.za-group { border-top:1px solid var(--dsw-alias-border-l1); }
.za-group:first-child { border-top:none; }
.za-group-head { display:flex; align-items:center; gap:10px; padding:9px 12px; background:var(--dsw-alias-bg-layer-2); }
.za-group-toggle { appearance:none; width:100%; border:none; border-radius:0; cursor:pointer; font-family:inherit; text-align:left; color:var(--dsw-alias-label-primary); }
.za-group-toggle:hover { background:var(--dsw-alias-bg-layer-1); }
.za-group-title { appearance:none; background:transparent; border:none; padding:0; color:var(--dsw-alias-label-primary); font-size:13px; font-weight:600; cursor:pointer; font-family:inherit; text-align:left; }
.za-group-head .za-count { margin-left:auto; }
.za-chapter { border-top:1px solid var(--dsw-alias-border-l1); }
.za-chapter:first-child { border-top:none; }
.za-chapter-head { padding:8px 14px 4px; font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary); }
.za-q { border-top:1px solid var(--dsw-alias-border-l1); }
.za-q:first-child { border-top:none; }
.za-q-row { display:flex; align-items:flex-start; gap:10px; padding:10px 12px; cursor:pointer; }
.za-q-row:hover { background:var(--dsw-alias-bg-layer-2); }
.za-check { margin-top:3px; accent-color:var(--dsw-alias-brand-primary); }
.za-badge { padding:2px 8px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; margin-top:1px; }
.za-q-body { flex:1; min-width:0; }
.za-q-stem { font-size:13px; line-height:1.55; word-break:break-word; }
.za-q-meta { margin-top:2px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.za-chev { color:var(--dsw-alias-label-secondary); font-size:12px; padding-top:3px; }
.za-q-extra { padding:0 12px 12px 40px; font-size:12.5px; color:var(--dsw-alias-label-secondary); }
.za-opts { margin:0; padding-left:18px; line-height:1.75; color:var(--dsw-alias-label-primary); }
.za-src { margin-top:6px; font-size:11.5px; }
.za-k { padding:12px 14px; border-top:1px solid var(--dsw-alias-border-l1); }
.za-k:first-child { border-top:none; }
.za-k-head { display:flex; align-items:flex-start; gap:8px; }
.za-k-title { appearance:none; background:transparent; border:none; padding:0; margin:0; text-align:left; color:var(--dsw-alias-label-primary); font-size:14px; font-weight:600; line-height:1.5; cursor:pointer; font-family:inherit; flex:1; min-width:0; }
.za-k-title:hover { color:var(--dsw-alias-brand-primary); }
.za-k-actions { display:flex; gap:2px; flex:0 0 auto; }
.za-tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.za-tag { padding:2px 7px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); font-size:11px; color:var(--dsw-alias-label-secondary); }
.za-tag-ok { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.za-k-preview { margin-top:5px; font-size:12.5px; line-height:1.65; color:var(--dsw-alias-label-secondary); white-space:pre-wrap; word-break:break-word; }
.za-k-content { margin-top:10px; padding:12px 14px; border-radius:8px; background:var(--dsw-alias-bg-layer-2); font-size:13px; line-height:1.75; white-space:pre-wrap; word-break:break-word; }
.za-linked { margin-top:8px; font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.6; }
.za-src-link { color:var(--dsw-alias-brand-primary); text-decoration:underline; text-underline-offset:2px; word-break:break-all; }
.za-editor { display:flex; flex-direction:column; gap:8px; padding:12px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-layer-1); }
.za-editor-head { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:13px; font-weight:600; }
.za-editor textarea { min-height:150px; resize:vertical; line-height:1.7; }
.za-editor-actions { display:flex; gap:8px; justify-content:flex-end; }
.za-empty { padding:34px 18px; text-align:center; font-size:13px; line-height:1.7; color:var(--dsw-alias-label-secondary); }
.za-error { padding:10px 12px; border-radius:8px; border:1px solid var(--dsw-alias-state-error-primary); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-state-error-primary); font-size:12.5px; white-space:pre-wrap; word-break:break-word; }
.za-callout { padding:10px 12px; border-radius:8px; border:1px solid var(--dsw-alias-brand-primary); background:var(--dsw-alias-bg-layer-1); font-size:12.5px; line-height:1.6; color:var(--dsw-alias-label-primary); }
.za-callout-title { font-weight:600; }
.za-progress-pre { margin:8px 0 0; padding:8px 10px; border-radius:6px; background:var(--dsw-alias-bg-layer-2); font-size:11.5px; line-height:1.55; white-space:pre-wrap; word-break:break-word; max-height:180px; overflow:auto; font-family:ui-monospace,Consolas,monospace; color:var(--dsw-alias-label-secondary); }
.za-toast { padding:9px 12px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-2); font-size:12.5px; line-height:1.5; color:var(--dsw-alias-label-secondary); white-space:pre-wrap; word-break:break-word; }
.za-toast-err { color:var(--dsw-alias-state-error-primary); }
.za-pre { margin:0; padding:12px 14px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-2); font-size:12.5px; line-height:1.65; white-space:pre-wrap; word-break:break-word; max-height:55vh; overflow:auto; font-family:ui-monospace,Consolas,monospace; }
.za-note { font-size:12px; line-height:1.65; color:var(--dsw-alias-label-secondary); }
@media (max-width: 640px) {
  .za-root { padding:16px 14px 36px; }
  .za-head { flex-direction:column; }
  .za-stats { justify-content:flex-start; }
  .za-q-extra { padding-left:12px; }
}
`

    function SidebarIcon(props) {
      var size = props && typeof props.size === 'number' ? props.size : 20
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' }
      }, [
        h('path', { key: 'book', d: 'M4 5.5c2-0.8 4.2-0.8 6.2 0v13c-1.9-0.8-4.1-0.8-6.2 0z' }),
        h('path', { key: 'book2', d: 'M13.8 5.5c2-0.8 4.2-0.8 6.2 0v9.5' }),
        h('path', { key: 'spine', d: 'M10.2 5.7v12.8' }),
        h('path', { key: 'check', d: 'M14.2 18.6l2 2 4-4.4' })
      ])
    }

    function Panel(props) {
      var [data, setData] = useState(null)
      var [loading, setLoading] = useState(true)
      var [error, setError] = useState('')
      var [tab, setTab] = useState('bank')
      var [subjectFilter, setSubjectFilter] = useState('all')
      var [webSearch, setWebSearch] = useState(true)
      var [qOpen, setQOpen] = useState({})
      var [kClosed, setKClosed] = useState({})
      var [selected, setSelected] = useState({})
      var [expanded, setExpanded] = useState({})
      var [kQuery, setKQuery] = useState('')
      var [kExpanded, setKExpanded] = useState({})
      var [busy, setBusy] = useState('')
      var [toast, setToast] = useState(null)
      var toastTimer = useRef(null)
      var rootRef = useRef(null)
      var [answerOut, setAnswerOut] = useState('')
      var [progressText, setProgressText] = useState('')
      var [imageText, setImageText] = useState('')
      var [imageX, setImageX] = useState('')
      var [imageY, setImageY] = useState('')
      var [pageKind, setPageKind] = useState('')
      var [textQuestion, setTextQuestion] = useState('')
      var [textAnswer, setTextAnswer] = useState('')
      var [editor, setEditor] = useState(null)

      var t = function (key) { return translate(key, props) }

      var showToast = useCallback(function (text, err) {
        clearTimeout(toastTimer.current)
        setToast({ text: text, err: !!err })
        toastTimer.current = setTimeout(function () { setToast(null) }, err ? 7000 : 3200)
      }, [])

      var reload = useCallback(function () {
        setLoading(true)
        return apiGet('/state').then(function (s) {
          setData(s)
          setError('')
          setLoading(false)
        }, function (e) {
          setError(errText(e))
          setLoading(false)
        })
      }, [])

      useEffect(function () {
        reload()
        return function () { clearTimeout(toastTimer.current) }
      }, [])

      useEffect(function () {
        var answerBusy = busy === 'scan' || busy === 'dry' || busy === 'fill' || busy === 'status' || busy === 'textread' || busy === 'textfill' || busy === 'imageread' || busy === 'imageclick'
        if (!answerBusy) {
          setProgressText('')
          return
        }
        var alive = true
        var tick = function () {
          apiGet('/progress').then(function (r) {
            if (alive && r && r.text) setProgressText(r.text)
          }, function () { })
        }
        tick()
        var timer = setInterval(tick, 1500)
        return function () {
          alive = false
          clearInterval(timer)
        }
      }, [busy])

      if (error && !data) {
        return h('div', { className: 'za-root' }, [
          h('div', { key: 'e', className: 'za-inner' }, [
            h('div', { key: 't', className: 'za-title' }, t('title')),
            h('div', { key: 'err', className: 'za-error' }, error),
            h('button', { key: 'retry', className: 'za-btn', onClick: reload }, t('action.status'))
          ])
        ])
      }

      var questions = data && Array.isArray(data.questions) ? data.questions : []
      var knowledge = data && Array.isArray(data.knowledge) ? data.knowledge : []
      var stats = data && data.stats ? data.stats : { questions: 0, knowledge: 0 }
      var objectiveAllowed = pageKind !== 'subjective' && pageKind !== 'image'
      var selectedIds = Object.keys(selected).filter(function (id) { return selected[id] })
      var selectedCount = selectedIds.length
      function subj(k) { return k && k.subject && k.subject !== '未分类' ? k.subject : t('subject.uncategorized') }
      var questionSubjects = {}
      var questionChapters = {}
      knowledge.forEach(function (k) {
        var s = subj(k)
        var c = k.chapter || ''
        ;(k.itemIds || []).forEach(function (id) {
          if (!questionSubjects[id]) {
            questionSubjects[id] = s
            questionChapters[id] = c
          }
        })
      })
      var subjectNames = []
      questions.forEach(function (q) {
        var s = questionSubjects[q.id] || t('subject.uncategorized')
        if (subjectNames.indexOf(s) < 0) subjectNames.push(s)
      })
      var qGroupsMap = {}
      var qGroups = []
      questions.forEach(function (q) {
        var s = questionSubjects[q.id] || t('subject.uncategorized')
        if (subjectFilter !== 'all' && s !== subjectFilter) return
        var c = questionChapters[q.id] || ''
        var key = s + '\u0000' + c
        if (!qGroupsMap[key]) {
          qGroupsMap[key] = { key: key, subject: s, chapter: c, items: [] }
          qGroups.push(qGroupsMap[key])
        }
        qGroupsMap[key].items.push(q)
      })
      var visibleQuestions = []
      qGroups.forEach(function (g) { visibleQuestions = visibleQuestions.concat(g.items) })
      var kk = kQuery.trim().toLowerCase()
      var kFiltered = knowledge.filter(function (k) {
        if (!kk) return true
        return (k.title + ' ' + k.content + ' ' + (k.tags || []).join(' ')).toLowerCase().indexOf(kk) >= 0
      })
      var kGroupsMap = {}
      var kGroups = []
      kFiltered.forEach(function (k) {
        var s = subj(k)
        var c = k.chapter || ''
        if (!kGroupsMap[s]) {
          kGroupsMap[s] = { subject: s, chapters: [], chapterMap: {} }
          kGroups.push(kGroupsMap[s])
        }
        var g = kGroupsMap[s]
        if (!g.chapterMap[c]) {
          g.chapterMap[c] = { chapter: c, items: [] }
          g.chapters.push(g.chapterMap[c])
        }
        g.chapterMap[c].items.push(k)
      })

      function toggleSelect(id) {
        setSelected(function (s) {
          var n = Object.assign({}, s)
          n[id] = !n[id]
          return n
        })
      }

      function selectAll() {
        setSelected(function (s) {
          var n = Object.assign({}, s)
          visibleQuestions.forEach(function (q) { n[q.id] = true })
          return n
        })
      }

      function toggleGroupSelect(items) {
        setSelected(function (s) {
          var n = Object.assign({}, s)
          var all = items.length > 0 && items.every(function (q) { return n[q.id] })
          items.forEach(function (q) { n[q.id] = !all })
          return n
        })
      }

      function toggleQGroup(subject) {
        setQOpen(function (s) {
          var n = Object.assign({}, s)
          n[subject] = !n[subject]
          return n
        })
      }

      function toggleKGroup(subject) {
        setKClosed(function (s) {
          var n = Object.assign({}, s)
          n[subject] = !n[subject]
          return n
        })
      }

      function expandAllGroups(list) {
        var n = {}
        list.forEach(function (g) { n[g.key] = true })
        setQOpen(n)
      }

      function collapseAllGroups() {
        setQOpen({})
      }

      function toggleExpand(id) {
        setExpanded(function (s) {
          var n = Object.assign({}, s)
          n[id] = !n[id]
          return n
        })
      }

      function toggleK(id) {
        setKExpanded(function (s) {
          var n = Object.assign({}, s)
          n[id] = !n[id]
          return n
        })
      }

      function runGenerate(body) {
        if (busy) return
        setBusy('generate')
        setToast(null)
        var req = apiPost('/knowledge/generate', Object.assign({ webSearch: webSearch }, body || {}))
        req.then(function (res) {
          setData({ questions: res.questions, knowledge: res.knowledge, stats: res.stats, bankPath: res.bankPath })
          setBusy('')
          setSelected({})
          setTab('knowledge')
          var extra = ''
          if (res.web && res.web.available) {
            extra = '，' + fmtAll(t('web.summary'), {
              searched: res.web.searched || 0,
              verified: res.web.verified || 0,
              errors: res.web.errors || 0
            })
          } else if (res.web && res.web.error) {
            extra = '（' + res.web.error + '）'
          }
          showToast('已生成/更新 ' + (res.generated || 0) + ' 条知识点' + extra, false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function generateSelected() {
        if (!selectedCount) return
        runGenerate({ ids: selectedIds })
      }

      function generateAll() {
        runGenerate({})
      }

      function regenerateAll() {
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(t('confirm.regenerate'))) return
        runGenerate({ replace: true })
      }

      function openEditor(k) {
        setEditor(k
          ? { id: k.id, subject: k.subject || '', title: k.title, content: k.content, tagsText: (k.tags || []).join('，') }
          : { subject: '', title: '', content: '', tagsText: '' })
      }

      function saveEditor() {
        if (!editor || busy) return
        if (!String(editor.title || '').trim() || !String(editor.content || '').trim()) {
          showToast('标题和内容都不能为空', true)
          return
        }
        setBusy('save')
        var tags = String(editor.tagsText || '').split(/[,，、\s]+/).filter(Boolean)
        apiPost('/knowledge/save', {
          knowledge: {
            id: editor.id,
            subject: editor.subject,
            title: editor.title,
            content: editor.content,
            tags: tags
          }
        }).then(function (res) {
          setData(res)
          setEditor(null)
          setBusy('')
          showToast(t('toast.saved'), false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function removeKnowledge(id) {
        if (busy) return
        if (typeof window !== 'undefined' && window.confirm && !window.confirm(t('confirm.delete'))) return
        setBusy('delete')
        apiPost('/knowledge/delete', { id: id }).then(function (res) {
          setData(res)
          setBusy('')
          showToast(t('toast.deleted'), false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function exportKnowledgeFile(format) {
        if (busy) return
        setBusy('export')
        apiPost('/export', { format: format }).then(function (res) {
          var bin = atob(res.base64 || '')
          var bytes = new Uint8Array(bin.length)
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          var blob = new Blob([bytes], { type: res.mime || 'application/octet-stream' })
          var url = URL.createObjectURL(blob)
          var a = document.createElement('a')
          a.href = url
          a.download = res.filename || ('knowledge.' + format)
          a.style.display = 'none'
          var host = rootRef.current || document.body
          host.appendChild(a)
          a.click()
          host.removeChild(a)
          setTimeout(function () { URL.revokeObjectURL(url) }, 1500)
          setBusy('')
          showToast(t('toast.exported') + ' ' + (res.filename || ''), false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function openEdge() {
        if (busy) return
        if (window.confirm && !window.confirm(t('confirm.openEdge'))) return
        setBusy('edge')
        setAnswerOut('正在关闭 Edge 并以无障碍模式重新打开…')
        apiPost('/open-edge', { confirm: true }).then(function (res) {
          setBusy('')
          setAnswerOut(res.text || '已请求重启 Edge')
          showToast(res.text || '已请求重启 Edge', false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runTextRead() {
        if (busy) return
        if (window.confirm && !window.confirm(t('confirm.text.read'))) return
        setBusy('textread')
        setPageKind('subjective')
        setAnswerOut('正在读题…')
        apiPost('/text/read', {}).then(function (res) {
          setBusy('')
          setAnswerOut(res.text || '（没有读到文字）')
          if (res.text) setTextQuestion(res.text)
          showToast('读题完成', false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runTextAnswer() {
        if (busy) return
        var q = textQuestion || answerOut
        if (!q || !String(q).trim()) {
          showToast(t('error.needQuestion'), true)
          return
        }
        setBusy('textanswer')
        apiPost('/text/answer', { question: q }).then(function (res) {
          setBusy('')
          setTextAnswer(res.text || '')
          showToast(t('toast.answerReady'), false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runTextFill() {
        if (busy) return
        if (!String(textAnswer || '').trim()) {
          showToast(t('error.needAnswer'), true)
          return
        }
        if (window.confirm && !window.confirm(t('confirm.text.fill'))) return
        setBusy('textfill')
        setAnswerOut('正在填入答案…')
        apiPost('/text/fill', { text: textAnswer }).then(function (res) {
          setBusy('')
          setAnswerOut(res.text || '（没有输出）')
          showToast('已填入，只填不提交', false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runImageRead() {
        if (busy) return
        setBusy('imageread')
        setPageKind('image')
        apiPost('/image/read', {}).then(function (res) {
          setBusy('')
          setImageText(res.text || '（没有读到文字）')
          setAnswerOut('截图模式：OCR 结果见下方「截图模式」区。')
          showToast('截图读题完成', false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runImageClick() {
        if (busy) return
        var x = Number(imageX)
        var y = Number(imageY)
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          showToast(t('error.needCoords'), true)
          return
        }
        if (window.confirm && !window.confirm(fmtAll(t('confirm.imageClick'), { x: x, y: y }))) return
        setBusy('imageclick')
        apiPost('/image/click', { x: x, y: y, confirm: true }).then(function (res) {
          setBusy('')
          setAnswerOut(res.text || '（没有输出）')
          showToast('已点击一次，未提交', false)
        }, function (e) {
          setBusy('')
          showToast(errText(e), true)
        })
      }

      function runAnswer(kind) {
        if (busy) return
        if (kind !== 'status' && window.confirm) {
          var key = kind === 'scan' ? 'confirm.answer.scan' : (kind === 'dry' ? 'confirm.answer.dry' : 'confirm.answer.fill')
          if (!window.confirm(t(key))) return
        }
        setBusy(kind)
        if (kind === 'scan') {
          setPageKind('')
          setImageText('')
        }
        setAnswerOut('…')
        var p
        if (kind === 'dry') p = apiPost('/run', { dryRun: true })
        else if (kind === 'scan') p = apiPost('/scan', {})
        else if (kind === 'status') p = apiPost('/status', {})
        else p = apiPost('/run', { dryRun: false })
        p.then(function (res) {
          setAnswerOut(res && res.text ? res.text : '（没有输出）')
          if (res && res.kind) setPageKind(res.kind)
          if (res && res.subjectiveText) setTextQuestion(res.subjectiveText)
          if (res && res.kind === 'image' && res.imageText) {
            setImageText(res.imageText)
            setTextQuestion(res.imageText)
            setAnswerOut('无障碍读不到可控制的题目，已自动切换到截图模式；OCR 结果见下方「截图模式」区。')
          }
          if (res && res.kind === 'image') {
            showToast(t('toast.imageMode'), false)
          } else if (res && res.fallback === 'text') {
            setTextQuestion(res.text || '')
            showToast('这页是主观题，已读题；在下方写答案或让模型作答', false)
          } else if (res && res.kind === 'subjective') {
            showToast('检测到论述/简答题，用下方主观题区读写答案', false)
          } else if (res && res.kind === 'mixed') {
            showToast('检测到选择题 + 主观题，按需操作', false)
          } else if (res && res.kind === 'objective') {
            showToast('扫描完成：检测到选择题', false)
          } else if (kind === 'dry') {
            showToast('预演完成（未点选）', false)
          } else if (kind === 'fill') {
            showToast('填充完成（未提交）', false)
          } else if (kind === 'status') {
            showToast('状态已刷新', false)
          } else if (kind === 'scan') {
            showToast('扫描完成', false)
          }
          setBusy('')
        }, function (e) {
          setAnswerOut('失败：' + errText(e))
          setBusy('')
        })
      }

      function tabButton(id, label) {
        return h('button', {
          key: id,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === id,
          className: 'za-tab' + (tab === id ? ' za-tab-on' : ''),
          onClick: function () { setTab(id) }
        }, label)
      }

      function renderQuestion(q) {
        var open = !!expanded[q.id]
        return h('div', { key: q.id, className: 'za-q' }, [
          h('div', {
            key: 'row', className: 'za-q-row', role: 'button', tabIndex: 0,
            onClick: function () { toggleExpand(q.id) },
            onKeyDown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpand(q.id) } }
          }, [
            h('input', {
              key: 'cb', type: 'checkbox', className: 'za-check',
              checked: !!selected[q.id],
              'aria-label': '选择题目 ' + q.index,
              onClick: function (e) { e.stopPropagation() },
              onChange: function () { toggleSelect(q.id) }
            }),
            h('span', { key: 'badge', className: 'za-badge' }, q.typeLabel),
            h('div', { key: 'body', className: 'za-q-body' }, [
              h('div', { key: 'stem', className: 'za-q-stem' }, q.stem),
              h('div', { key: 'meta', className: 'za-q-meta' }, '答案：' + (q.answer || '—') + (q.options && q.options.length ? ' · ' + q.options.length + ' 个选项' : ''))
            ]),
            h('span', { key: 'chev', className: 'za-chev' }, open ? '▾' : '▸')
          ]),
          open ? h('div', { key: 'extra', className: 'za-q-extra' }, [
            q.options && q.options.length
              ? h('ol', { key: 'opts', className: 'za-opts' }, q.options.map(function (o, i) {
                return h('li', { key: i }, String.fromCharCode(65 + i) + '. ' + o)
              }))
              : null,
            q.source ? h('div', { key: 'src', className: 'za-src' }, '来源：' + q.source) : null
          ]) : null
        ])
      }

      function renderKnowledgeCard(k) {
        var open = !!kExpanded[k.id]
        var linked = (k.itemIds || []).map(function (id) {
          return questions.find(function (q) { return q.id === id })
        }).filter(Boolean)
        var tagNodes = []
        if (k.webChecked) tagNodes.push(h('span', { key: 'webok', className: 'za-tag za-tag-ok' }, t('knowledge.webChecked')))
        ;(k.tags || []).forEach(function (x, i) {
          tagNodes.push(h('span', { key: 'tag-' + i, className: 'za-tag' }, x))
        })
        return h('div', { key: k.id, className: 'za-k' }, [
          h('div', { key: 'head', className: 'za-k-head' }, [
            h('button', { key: 'title', type: 'button', className: 'za-k-title', onClick: function () { toggleK(k.id) } }, k.title),
            h('div', { key: 'actions', className: 'za-k-actions' }, [
              h('button', { key: 'edit', type: 'button', className: 'za-btn za-btn-ghost', onClick: function () { openEditor(k) } }, t('action.edit')),
              h('button', { key: 'del', type: 'button', className: 'za-btn za-btn-ghost za-btn-danger', onClick: function () { removeKnowledge(k.id) } }, t('action.delete'))
            ])
          ]),
          tagNodes.length ? h('div', { key: 'tags', className: 'za-tags' }, tagNodes) : null,
          !open ? h('div', { key: 'preview', className: 'za-k-preview' }, String(k.content || '').slice(0, 180) + (String(k.content || '').length > 180 ? '…' : '')) : null,
          open ? h('div', { key: 'full', className: 'za-k-content' }, k.content) : null,
          open && linked.length ? h('div', { key: 'linked', className: 'za-linked' }, [
            h('div', { key: 'n' }, fmt(t('knowledge.linked'), linked.length)),
            linked.slice(0, 12).map(function (q) {
              return h('div', { key: q.id }, '· ' + q.stem.slice(0, 90) + (q.stem.length > 90 ? '…' : ''))
            })
          ]) : null,
          open && k.sources && k.sources.length ? h('div', { key: 'sources', className: 'za-linked' }, [
            h('div', { key: 'lbl' }, t('knowledge.sources')),
            k.sources.map(function (s, i) {
              return h('div', { key: 's' + i }, [
                '· ',
                h('a', {
                  key: 'a', href: s.url, target: '_blank', rel: 'noopener noreferrer',
                  className: 'za-src-link'
                }, s.title || s.url)
              ])
            })
          ]) : null
        ])
      }

      var body = null

      if (!data) {
        body = h('div', { key: 'loading', className: 'za-card' }, h('div', { className: 'za-empty' }, t('loading')))
      } else if (tab === 'bank') {
        body = h(React.Fragment, { key: 'bank' }, [
          h('div', { key: 'tb', className: 'za-card' }, [
            h('div', { key: 'bar', className: 'za-toolbar' }, [
              h('select', {
                key: 'subj', className: 'za-input za-select', value: subjectFilter,
                'aria-label': t('filter.subject'),
                onChange: function (e) { setSubjectFilter(e.target.value) }
              }, [h('option', { key: 'all', value: 'all' }, t('subject.all'))].concat(subjectNames.map(function (s) {
                return h('option', { key: s, value: s }, s)
              }))),
              h('button', { key: 'allsel', type: 'button', className: 'za-btn', onClick: selectAll }, t('action.selectAll')),
              h('label', { key: 'web', className: 'za-check-label', title: t('web.checkHint') }, [
                h('input', {
                  key: 'cb', type: 'checkbox', checked: webSearch,
                  onChange: function (e) { setWebSearch(e.target.checked) }
                }),
                h('span', { key: 't' }, t('web.check'))
              ]),
              h('button', { key: 'sum', type: 'button', className: 'za-btn za-btn-primary', disabled: !!busy || !selectedCount, onClick: generateSelected }, t('action.summarizeSelected') + ' (' + selectedCount + ')'),
              h('button', { key: 'sumall', type: 'button', className: 'za-btn', disabled: !!busy, onClick: generateAll }, t('action.summarizeAll') + ' (' + questions.length + ')'),
              h('button', { key: 'regen', type: 'button', className: 'za-btn za-btn-ghost', disabled: !!busy, onClick: regenerateAll }, t('action.regenerateAll'))
            ]),
            h('div', { key: 'hint', className: 'za-hint' },
              (data.bankPath ? data.bankPath + ' · ' : '') +
              (busy === 'generate' ? t('generating') : t('web.checkHint')))
          ]),
          h('div', { key: 'list', className: 'za-card' }, [
            h('div', { key: 'count', className: 'za-toolbar' }, [
              h('span', { key: 'cnt', className: 'za-count' }, questions.length + ' ' + t('stat.questions') + (selectedCount ? ' · ' + fmt(t('selections'), selectedCount) : '')),
              h('button', { key: 'expand', type: 'button', className: 'za-btn za-btn-ghost', onClick: function () { expandAllGroups(qGroups) } }, t('action.expandAll')),
              h('button', { key: 'collapse', type: 'button', className: 'za-btn za-btn-ghost', onClick: collapseAllGroups }, t('action.collapseAll')),
              selectedCount ? h('button', { key: 'clear', type: 'button', className: 'za-btn za-btn-ghost', onClick: function () { setSelected({}) } }, t('action.clearSelection')) : null
            ]),
            !qGroups.length
              ? h('div', { key: 'empty', className: 'za-empty' }, questions.length ? t('bank.noMatch') : t('bank.empty'))
              : qGroups.map(function (g) {
                var open = !!qOpen[g.key]
                var allSel = g.items.length > 0 && g.items.every(function (q) { return !!selected[q.id] })
                var label = subjectFilter === 'all' && g.chapter ? g.subject + ' · ' + g.chapter : (g.chapter || g.subject)
                return h('div', { key: 'group-' + g.key, className: 'za-group' }, [
                  h('div', { key: 'h', className: 'za-group-head' }, [
                    h('input', {
                      key: 'cb', type: 'checkbox', className: 'za-check', checked: allSel,
                      'aria-label': '选择分组 ' + label,
                      onChange: function () { toggleGroupSelect(g.items) }
                    }),
                    h('button', {
                      key: 't', type: 'button', className: 'za-group-title',
                      onClick: function () { toggleQGroup(g.key) }
                    }, (open ? '▾ ' : '▸ ') + label),
                    h('span', { key: 'n', className: 'za-count' }, g.items.length + ' ' + t('stat.questions'))
                  ]),
                  open ? h('div', { key: 'items' }, g.items.map(renderQuestion)) : null
                ])
              })
          ])
        ])
      } else if (tab === 'knowledge') {
        body = h(React.Fragment, { key: 'knowledge' }, [
          editor ? h('div', { key: 'editor', className: 'za-editor' }, [
            h('div', { key: 'head', className: 'za-editor-head' }, [
              h('span', { key: 't' }, editor.id ? t('editor.editTitle') : t('editor.newTitle')),
              h('button', { key: 'x', type: 'button', className: 'za-btn za-btn-ghost', onClick: function () { setEditor(null) } }, t('action.cancel'))
            ]),
            h('input', {
              key: 'subject', className: 'za-input', value: editor.subject,
              placeholder: t('editor.subject'), 'aria-label': t('editor.subject'),
              onChange: function (e) { setEditor(Object.assign({}, editor, { subject: e.target.value })) }
            }),
            h('input', {
              key: 'title', className: 'za-input', value: editor.title,
              placeholder: t('editor.title'), 'aria-label': t('editor.title'),
              onChange: function (e) { setEditor(Object.assign({}, editor, { title: e.target.value })) }
            }),
            h('textarea', {
              key: 'content', className: 'za-input', value: editor.content,
              placeholder: t('editor.content'), 'aria-label': t('editor.content'),
              onChange: function (e) { setEditor(Object.assign({}, editor, { content: e.target.value })) }
            }),
            h('input', {
              key: 'tags', className: 'za-input', value: editor.tagsText,
              placeholder: t('editor.tags'), 'aria-label': t('editor.tags'),
              onChange: function (e) { setEditor(Object.assign({}, editor, { tagsText: e.target.value })) }
            }),
            h('div', { key: 'actions', className: 'za-editor-actions' }, [
              h('button', { key: 'cancel', type: 'button', className: 'za-btn', onClick: function () { setEditor(null) } }, t('action.cancel')),
              h('button', { key: 'save', type: 'button', className: 'za-btn za-btn-primary', disabled: busy === 'save', onClick: saveEditor }, t('action.save'))
            ])
          ]) : null,
          h('div', { key: 'bar', className: 'za-card' }, [
            h('div', { className: 'za-toolbar' }, [
              h('input', {
                type: 'search', className: 'za-input za-search', value: kQuery,
                placeholder: t('knowledge.search'), 'aria-label': t('knowledge.search'),
                onChange: function (e) { setKQuery(e.target.value) }
              }),
              h('button', { type: 'button', className: 'za-btn za-btn-primary', onClick: function () { openEditor(null) } }, t('action.add')),
              h('button', { key: 'expmd', type: 'button', className: 'za-btn', disabled: !!busy || !knowledge.length, onClick: function () { exportKnowledgeFile('md') } }, t('action.exportMd')),
              h('button', { key: 'expdocx', type: 'button', className: 'za-btn', disabled: !!busy || !knowledge.length, onClick: function () { exportKnowledgeFile('docx') } }, t('action.exportDocx')),
              h('span', { className: 'za-count' }, knowledge.length)
            ])
          ]),
          h('div', { key: 'list', className: 'za-card' }, !kGroups.length
            ? h('div', { key: 'empty', className: 'za-empty' }, knowledge.length ? t('bank.noMatch') : t('knowledge.empty'))
            : kGroups.map(function (g) {
              var closed = !!kClosed[g.subject]
              var total = 0
              g.chapters.forEach(function (c) { total += c.items.length })
              return h('div', { key: 'kg-' + g.subject, className: 'za-group' }, [
                h('button', {
                  key: 'h', type: 'button', className: 'za-group-head za-group-toggle',
                  onClick: function () { toggleKGroup(g.subject) }
                }, [
                  h('span', { key: 't', className: 'za-group-title' }, (closed ? '▸ ' : '▾ ') + g.subject),
                  h('span', { key: 'n', className: 'za-count' }, total + ' ' + t('stat.knowledge'))
                ]),
                closed ? null : g.chapters.map(function (c) {
                  return h('div', { key: 'kc-' + c.chapter, className: 'za-chapter' }, [
                    c.chapter ? h('div', { key: 'ch', className: 'za-chapter-head' }, c.chapter) : null,
                    c.items.map(renderKnowledgeCard)
                  ])
                })
              ])
            })),
          busy === 'generate' ? h('div', { key: 'gen', className: 'za-toast' }, t('generating')) : null
        ])
      } else {
        body = h(React.Fragment, { key: 'answer' }, [
          h('div', { key: 'bar', className: 'za-card' }, [
            h('div', { className: 'za-toolbar' }, [
              h('button', { key: 'status', type: 'button', className: 'za-btn', title: t('hint.status'), disabled: !!busy || !objectiveAllowed, onClick: function () { runAnswer('status') } }, t('action.status')),
              h('button', { key: 'scan', type: 'button', className: 'za-btn', disabled: !!busy, onClick: function () { runAnswer('scan') } }, t('action.scan')),
              h('button', { key: 'dry', type: 'button', className: 'za-btn', title: t('hint.dry'), disabled: !!busy || !objectiveAllowed, onClick: function () { runAnswer('dry') } }, t('action.dryRun')),
              h('button', { key: 'fill', type: 'button', className: 'za-btn za-btn-primary', disabled: !!busy || !objectiveAllowed, onClick: function () { runAnswer('fill') } }, t('action.fill')),
              h('button', { key: 'edge', type: 'button', className: 'za-btn', disabled: !!busy, onClick: openEdge }, t('action.openEdge'))
            ]),
            h('div', { key: 'hint1', className: 'za-hint' }, t('answer.note')),
            h('div', { key: 'hint2', className: 'za-hint' }, t('answer.edgeHint')),
            h('div', { key: 'hint3', className: 'za-hint' }, t('answer.typeHint'))
          ]),
          (busy === 'scan' || busy === 'dry' || busy === 'fill' || busy === 'status' || busy === 'textread' || busy === 'textfill' || busy === 'imageread' || busy === 'imageclick') ? h('div', { key: 'running', className: 'za-callout' }, [
            h('div', { key: 't', className: 'za-callout-title' }, t('answer.running')),
            progressText ? h('pre', { key: 'p', className: 'za-progress-pre' }, progressText) : null
          ]) : null,
          h('div', { key: 'out', className: 'za-card' }, h('pre', { className: 'za-pre' }, answerOut || t('answer.idle'))),
          h('div', { key: 'subj', className: 'za-card' + (pageKind === 'subjective' || pageKind === 'mixed' ? ' za-card-focus' : '') }, [
            h('div', { key: 'title', className: 'za-hint', style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', paddingTop: 12 } }, t('text.title')),
            h('div', { key: 'note', className: 'za-hint' }, t('text.note')),
            h('div', { key: 'bar', className: 'za-toolbar' }, [
              h('button', { key: 'read', type: 'button', className: 'za-btn', disabled: !!busy, onClick: runTextRead }, t('action.textRead')),
              h('button', { key: 'answer', type: 'button', className: 'za-btn', disabled: !!busy, onClick: runTextAnswer }, t('action.textAnswer')),
              h('button', { key: 'fill', type: 'button', className: 'za-btn za-btn-primary', disabled: !!busy || !String(textAnswer || '').trim(), onClick: runTextFill }, t('action.textFill'))
            ]),
            h('textarea', {
              key: 'ta', className: 'za-input', value: textAnswer, disabled: !!busy,
              placeholder: t('text.answerPlaceholder'), 'aria-label': t('text.answerPlaceholder'),
              style: { minHeight: 150, margin: '0 12px 12px', width: 'calc(100% - 24px)' },
              onChange: function (e) { setTextAnswer(e.target.value) }
            })
          ]),
          (pageKind === 'image' || imageText) ? h('div', { key: 'image', className: 'za-card za-card-focus' }, [
            h('div', { key: 'title', className: 'za-hint', style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', paddingTop: 12 } }, t('text.imageTitle')),
            h('div', { key: 'note', className: 'za-hint' }, t('text.imageNote')),
            h('div', { key: 'bar', className: 'za-toolbar' }, [
              h('button', { key: 'read', type: 'button', className: 'za-btn', disabled: !!busy, onClick: runImageRead }, t('action.imageRead')),
              h('input', {
                key: 'x', type: 'number', className: 'za-input', value: imageX, placeholder: 'x', 'aria-label': 'x',
                style: { width: 90 }, onChange: function (e) { setImageX(e.target.value) }
              }),
              h('input', {
                key: 'y', type: 'number', className: 'za-input', value: imageY, placeholder: 'y', 'aria-label': 'y',
                style: { width: 90 }, onChange: function (e) { setImageY(e.target.value) }
              }),
              h('button', { key: 'click', type: 'button', className: 'za-btn za-btn-primary', disabled: !!busy, onClick: runImageClick }, t('action.imageClick'))
            ]),
            imageText ? h('pre', { key: 'ocr', className: 'za-pre', style: { margin: '0 12px 12px' } }, imageText) : null
          ]) : null
        ])
      }

      return h('div', { className: 'za-root', ref: rootRef }, h('div', { className: 'za-inner' }, [
        h('div', { key: 'head', className: 'za-head' }, [
          h('div', { key: 'l' }, [
            h('h1', { key: 'title', className: 'za-title' }, t('title')),
            h('p', { key: 'sub', className: 'za-subtitle' }, t('subtitle'))
          ]),
          h('div', { key: 'stats', className: 'za-stats' }, [
            h('span', { key: 'q', className: 'za-stat' }, stats.questions + ' ' + t('stat.questions')),
            h('span', { key: 'k', className: 'za-stat' }, stats.knowledge + ' ' + t('stat.knowledge'))
          ])
        ]),
        h('div', { key: 'tabs', className: 'za-tabs', role: 'tablist' }, [
          tabButton('bank', t('tab.bank')),
          tabButton('knowledge', t('tab.knowledge')),
          tabButton('answer', t('tab.answer'))
        ]),
        error && data ? h('div', { key: 'err', className: 'za-error' }, error) : null,
        body,
        toast ? h('div', { key: 'toast', className: 'za-toast' + (toast.err ? ' za-toast-err' : ''), role: 'status' }, toast.text) : null
      ]))
    }

    function apply(ctx) {
      ctx.effect(function () {
        var id = NS + '-styles'
        var el = document.getElementById(id)
        if (el === null) {
          el = document.createElement('style')
          el.id = id
          el.setAttribute('data-plugin', NS)
          document.head.appendChild(el)
        }
        el.textContent = CSS
        return function () { var x = document.getElementById(id); if (x && x.parentNode) x.parentNode.removeChild(x) }
      }, NS + ': styles')

      ctx.effect(function () {
        if (!ctx.locale) return
        var disposers = []
        try { disposers.push(ctx.locale.register(NS, 'en', EN)) } catch (e) { }
        try { disposers.push(ctx.locale.register(NS, 'zh', ZH)) } catch (e) { }
        return function () { disposers.forEach(function (d) { try { d() } catch (e) { } }) }
      }, NS + ': locale')

      var bound = ctx.locale && typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null
      function label() {
        if (bound) {
          try { var v = bound('sidebar.title'); if (v && v !== 'sidebar.title') return v } catch (e) { }
        }
        return ZH['sidebar.title']
      }

      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: NS, locale: NS }, Panel)
      })
      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({ name: 'sidebar.panellist', id: NS, order: 30, label: label, locale: NS }, SidebarIcon)
      })
    }

    module.exports = {
      name: 'auto-answer',
      inject: ['slots', 'locale'],
      apply: apply,
      __test: { Panel: Panel, SidebarIcon: SidebarIcon }
    }
    return module.exports
  }
})
