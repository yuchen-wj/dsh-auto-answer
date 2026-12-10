/* 自应答 · 通用文本处理
 * 无构建，挂在全局 XZT 上。
 */
(function () {
  var root = typeof window !== 'undefined' ? window : globalThis;
  var XZT = (root.XZT = root.XZT || {});

  // 待剔除的标点与空白（中文标点 + 英文标点 + 各种空格）
  var PUNCT = /[\s\u00a0\u3000\u200b-\u200f\ufeff!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~\u3001\u3002\uff0c\uff1a\uff1b\uff1f\uff01\u201c\u201d\u2018\u2019\uff08\uff09\u3010\u3011\u300a\u300b\u3008\u3009\u300c\u300d\u300e\u300f\u2026\u2014\u00b7\u3007\u309b\u309c]/g;

  // 题干前导编号：1. / 1、 / (1) / 第1题 / 1）
  var LEAD_NO = /^(?:第\s*\d+\s*题[.、．:：]?|[(（]\s*\d+\s*[)）]|\d+\s*[.、．)）:：])\s*/;

  function normalize(s) {
    if (s === null || s === undefined) return '';
    s = String(s);
    try { s = s.normalize('NFKC'); } catch (e) { /* 老浏览器忽略 */ }
    s = s.toLowerCase();
    s = s.replace(LEAD_NO, '');
    s = s.replace(PUNCT, '');
    return s.trim();
  }

  // 题干规范化：剥掉题型标签、题号，再做通用归一化。
  // 页面上的形态五花八门："【单选题】xxx"、"1. xxx"、"2 （单选题） xxx"、OCR 还会把括号吃掉一半。
  var TYPE_WORD = '单选|多选|判断|填空|简答|问答|论述|名词解释|单项选择|多项选择';

  function normalizeStem(s) {
    if (!s) return '';
    s = String(s);
    s = s.replace(/【[^】]{0,10}】/g, ' ');
    // "2 （单选题） xxx"
    s = s.replace(new RegExp('^\\s*\\d+\\s*[（(][^）)]{0,12}[)）]\\s*'), '');
    // 残留的题型括号
    s = s.replace(new RegExp('[（(]\\s*(?:' + TYPE_WORD + ')[^）)]{0,6}[)）]', 'g'), ' ');
    // 纯题型词：OCR 常读成 "2 单选题 1921年…"
    s = s.replace(new RegExp('^\\s*\\d+\\s*(?:' + TYPE_WORD + ')[题]?\\s*'), '');
    // "1. " "1、" "1）"
    s = s.replace(/^\s*\d+\s*[.、．:：)）]\s*/, '');
    s = s.replace(new RegExp('^\\s*(?:' + TYPE_WORD + ')[题]?[：:，,]?\\s*'), '');
    return normalize(s);
  }

  function bigrams(s) {
    var out = Object.create(null);
    var n = 0;
    if (!s) return { set: out, n: 0 };
    if (s.length === 1) { out[s] = 1; return { set: out, n: 1 }; }
    for (var i = 0; i < s.length - 1; i++) {
      var g = s.substr(i, 2);
      if (!out[g]) { out[g] = 1; n++; }
    }
    return { set: out, n: n };
  }

  function dice(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    var A = bigrams(a), B = bigrams(b);
    if (!A.n || !B.n) return 0;
    var small = A.n <= B.n ? A : B;
    var big = A.n <= B.n ? B : A;
    var inter = 0;
    for (var k in small.set) if (big.set[k]) inter++;
    return (2 * inter) / (A.n + B.n);
  }

  function lev(a, b) {
    if (a === b) return 0;
    var la = a.length, lb = b.length;
    if (!la) return lb;
    if (!lb) return la;
    if (la > lb) { var t = a; a = b; b = t; t = la; la = lb; lb = t; }
    var prev = new Array(la + 1), cur = new Array(la + 1);
    for (var i = 0; i <= la; i++) prev[i] = i;
    for (var j = 1; j <= lb; j++) {
      cur[0] = j;
      var bc = b.charCodeAt(j - 1);
      for (var i2 = 1; i2 <= la; i2++) {
        var cost = a.charCodeAt(i2 - 1) === bc ? 0 : 1;
        cur[i2] = Math.min(cur[i2 - 1] + 1, prev[i2] + 1, prev[i2 - 1] + cost);
      }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return prev[la];
  }

  function ratio(a, b) {
    if (!a && !b) return 1;
    var m = Math.max(a.length, b.length);
    return m ? 1 - lev(a, b) / m : 0;
  }

  /** 综合相似度：二元组 Dice 与编辑距离比取大 */
  function similarity(a, b) {
    if (a === b) return 1;
    if (!a || !b) return 0;
    return Math.max(dice(a, b), ratio(a, b));
  }

  /** 最长连续数字/英文锚词，用于缩小候选集 */
  function anchor(s) {
    var m = String(s || '').match(/[a-z0-9]{2,}/g);
    if (!m) return '';
    return m.sort(function (x, y) { return y.length - x.length; })[0];
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid(p) {
    return (p || 'x') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  XZT.util = {
    normalize: normalize,
    normalizeStem: normalizeStem,
    similarity: similarity,
    dice: dice,
    anchor: anchor,
    escapeHtml: escapeHtml,
    uid: uid,
    sleep: sleep
  };
})();
