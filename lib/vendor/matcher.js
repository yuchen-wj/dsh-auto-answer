/* 自应答 · 匹配与答案解析 */
(function () {
  var root = typeof window !== 'undefined' ? window : globalThis;
  var XZT = (root.XZT = root.XZT || {});
  var util = XZT.util;

  var CHOICE = { single: 1, multi: 1, judge: 1 };

  function compatible(a, b) {
    if (a === b) return true;
    return !!(CHOICE[a] && CHOICE[b]);
  }

  /** 建立索引 */
  function build(items) {
    var byKey = Object.create(null);
    var list = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.stemKey) continue;
      var k = it.type + '::' + it.stemKey;
      if (!byKey[k]) byKey[k] = it;
      list.push(it);
    }
    // 锚词倒排，题干里带英文/数字时缩小范围
    var byAnchor = Object.create(null);
    for (var j = 0; j < list.length; j++) {
      var a = util.anchor(list[j].stemKey);
      if (a) (byAnchor[a] = byAnchor[a] || []).push(list[j]);
    }
    return { byKey: byKey, list: list, byAnchor: byAnchor };
  }

  function score(it, q) {
    var s = util.similarity(q.stemKey, it.stemKey);
    if (it.type !== q.type && !compatible(it.type, q.type)) s *= 0.9;
    return s;
  }

  /**
   * @param q {type, stemKey, anchor}
   * @returns {status:'hit'|'ambiguous'|'miss'|'empty', item, score, candidates:[]}
   */
  function find(q, index, settings) {
    var threshold = (settings && settings.threshold) || 0.86;
    var floor = (settings && settings.ambiguousFloor) || 0.70;

    if (!q.stemKey) return { status: 'miss', score: 0, candidates: [] };
    if (!index || !index.list.length) return { status: 'empty', score: 0, candidates: [] };

    // 1) 精确
    var direct = index.byKey[q.type + '::' + q.stemKey];
    if (direct) return { status: 'hit', item: direct, score: 1, candidates: [] };

    // 2) 同题干不同类型（判断题/单选题互通）
    for (var t in CHOICE) {
      if (!CHOICE[t]) continue;
      var alt = index.byKey[t + '::' + q.stemKey];
      if (alt && compatible(alt.type, q.type)) {
        return { status: 'hit', item: alt, score: 0.99, candidates: [] };
      }
    }

    // 3) 模糊：先用锚词缩小范围，不够准再全量扫一遍
    function scan(pool) {
      var best = null, bestScore = 0, top = [];
      for (var i = 0; i < pool.length; i++) {
        var it = pool[i];
        var s = score(it, q);
        if (s > bestScore) { bestScore = s; best = it; }
        if (s >= floor) top.push({ item: it, score: s });
      }
      top.sort(function (a, b) { return b.score - a.score; });
      return { best: best, bestScore: bestScore, top: top };
    }

    var r = scan(index.list);
    if (q.anchor && index.byAnchor[q.anchor] && index.byAnchor[q.anchor].length < index.list.length) {
      var narrow = scan(index.byAnchor[q.anchor]);
      if (narrow.bestScore >= threshold && narrow.bestScore >= r.bestScore) r = narrow;
    }

    var cands = r.top.slice(0, 5).filter(function (c) {
      return c.score >= Math.max(floor, r.bestScore - 0.08);
    });

    if (r.bestScore >= threshold) return { status: 'hit', item: r.best, score: r.bestScore, candidates: cands };
    if (r.bestScore >= floor) return { status: 'ambiguous', item: r.best, score: r.bestScore, candidates: cands };
    return { status: 'miss', score: r.bestScore, candidates: cands };
  }

  // ---------- 答案 → 页面动作 ----------

  var LETTER_RE = /^[a-h](?:[\s,，、;；/]*[a-h])*$/i;

  function letters(answer) {
    var s = String(answer || '').trim().replace(/\s+/g, '');
    if (!s || !LETTER_RE.test(s)) return null;
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i).toLowerCase();
      if (c >= 'a' && c <= 'h' && !seen[c]) { seen[c] = 1; out.push(c.charCodeAt(0) - 97); }
    }
    return out.length ? out : null;
  }

  var TRUE_WORDS = ['对', '正确', '是', '√', 't', 'true', 'yes', 'y', 'a', '1'];
  var FALSE_WORDS = ['错', '错误', '否', '×', 'x', 'f', 'false', 'no', 'n', 'b', '0'];

  function judgeIndex(options, truth) {
    var words = truth ? TRUE_WORDS : FALSE_WORDS;
    for (var i = 0; i < options.length; i++) {
      var t = util.normalize(options[i].text);
      if (!t) continue;
      for (var w = 0; w < words.length; w++) {
        if (t === words[w] || t.indexOf(words[w]) === 0) return i;
      }
    }
    // 兜底：第一个选项=对，第二个=错
    return truth ? 0 : 1;
  }

  /** 把选项正文拆成 2~3 个候选片段，逐个去比 */
  function optionCandidates(options, answer) {
    var a = util.normalize(answer);
    var scored = options.map(function (o, i) {
      var ot = util.normalize(o.text);
      var s = 0;
      if (ot) {
        s = util.similarity(a, ot);
        if (ot.indexOf(a) >= 0 || a.indexOf(ot) >= 0) s = Math.max(s, Math.min(a.length, ot.length) / Math.max(a.length, ot.length) + 0.25);
      }
      return { i: i, score: s };
    });
    scored.sort(function (x, y) { return y.score - x.score; });
    return scored;
  }

  /**
   * @returns {ok, clicks:[idx], fills:[text], note, error}
   */
  function resolve(item, q) {
    var opts = q.options || [];
    var ans = String(item.answer || '').trim();

    if (q.type === 'fill' || q.type === 'short') {
      var blanks = q.blankCount || 1;
      var parts = ans.split(/\s*\|\s*|\s*\|\|\s*/).filter(function (x) { return x !== ''; });
      if (parts.length < blanks) {
        var alt = ans.split(/\s*[;；]\s*/).filter(Boolean);
        if (alt.length === blanks) parts = alt;
      }
      if (parts.length < blanks && blanks > 1) {
        return { ok: false, error: '空数(' + blanks + ')与答案段数(' + parts.length + ')不符', fills: [] };
      }
      if (parts.length > blanks) parts = parts.slice(0, blanks);
      return { ok: true, clicks: [], fills: parts, note: parts.length + ' 空' };
    }

    if (!opts.length) return { ok: false, error: '页面未解析到选项' };

    if (q.type === 'judge') {
      var t = util.normalize(ans);
      var truth = null;
      for (var i = 0; i < TRUE_WORDS.length; i++) if (t === TRUE_WORDS[i]) { truth = true; break; }
      if (truth === null) for (var j = 0; j < FALSE_WORDS.length; j++) if (t === FALSE_WORDS[j]) { truth = false; break; }
      if (truth === null) {
        // 答案写的是选项正文
        var sc = optionCandidates(opts, ans);
        if (sc[0] && sc[0].score >= 0.6) return { ok: true, clicks: [sc[0].i], fills: [], note: '按选项文字' };
        return { ok: false, error: '判断题答案无法判定: ' + ans };
      }
      return { ok: true, clicks: [judgeIndex(opts, truth)], fills: [], note: truth ? '对' : '错' };
    }

    // 选择题：先试字母
    var idx = letters(ans);
    if (idx && q.type !== 'multi' && idx.length > 1) {
      // 单选题答案出现多个字母，说明这个"答案"其实是选项正文（比如 cd / pwd）
      idx = null;
    }
    if (idx) {
      var bad = idx.filter(function (n) { return n >= opts.length; });
      if (bad.length) return { ok: false, error: '答案字母超出选项数: ' + ans };
      return { ok: true, clicks: idx, fills: [], note: idx.length + ' 项' };
    }

    // 再试选项正文（多选：用分隔符拆）
    var pieces = ans.split(/\s*[|、;；,，]\s*|\s{2,}/).filter(Boolean);
    if (pieces.length > 1) {
      var picks = [];
      var failed = [];
      for (var p = 0; p < pieces.length; p++) {
        var r = optionCandidates(opts, pieces[p]);
        if (r[0] && r[0].score >= 0.55) picks.push(r[0].i);
        else failed.push(pieces[p]);
      }
      if (failed.length) return { ok: false, error: '选项文字未匹配: ' + failed.join(' / '), clicks: picks };
      return { ok: true, clicks: picks, fills: [], note: '按选项文字' };
    }

    var one = optionCandidates(opts, ans);
    if (one[0] && one[0].score >= 0.55) {
      return { ok: true, clicks: [one[0].i], fills: [], note: '按选项文字(' + one[0].score.toFixed(2) + ')' };
    }
    return { ok: false, error: '答案既不是字母也匹配不到选项: ' + ans };
  }

  XZT.matcher = {
    build: build,
    find: find,
    resolve: resolve,
    letters: letters,
    compatible: compatible
  };
})();
