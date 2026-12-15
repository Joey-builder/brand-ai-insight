/* store.js — 数据访问 / 派生指标 / 格式化 / 通用 UI 片段 */
(function () {
  'use strict';

  var CORE = window.__CORE__ || { meta: {}, tasks: [], cats: [] };
  var DETAIL = window.__DETAIL__ || null;
  var CITE = window.__CITE__ || null;
  var QA = window.__QA__ || null;
  var AIR = window.__AI__ || null;
  var OPT = window.__OPT__ || null;
  var loading = null;
  var loadingCite = null;
  var loadingQA = null;
  var loadingAI = null;
  var loadingOpt = null;

  var S = {
    core: CORE,
    meta: CORE.meta,
    tasks: CORE.tasks,
    cats: CORE.cats,
    detailReady: !!DETAIL
  };

  /* ---------------- detail 懒加载 ---------------- */
  S.loadDetail = function () {
    if (DETAIL) { S.detailReady = true; return Promise.resolve(DETAIL); }
    if (loading) return loading;
    loading = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'data/detail.js?v=' + VER;
      s.onload = function () {
        DETAIL = window.__DETAIL__ || {};
        S.detailReady = true;
        res(DETAIL);
      };
      s.onerror = function () { rej(new Error('detail load failed')); };
      document.head.appendChild(s);
    });
    return loading;
  };

  S.detail = function (id) {
    return (DETAIL && DETAIL[id]) || null;
  };

  /* ---------------- 引用 / 问答 懒加载 ---------------- */
  var VER = '152';

  function lazy(getter, file, key) {
    return function () {
      var cur = getter();
      if (cur) return Promise.resolve(cur);
      var p = key === 'cite' ? loadingCite : loadingQA;
      if (p) return p;
      p = new Promise(function (res, rej) {
        var s = document.createElement('script');
        s.src = file + (file.indexOf('?') < 0 ? '?v=' + VER : '');
        s.onload = function () {
          if (key === 'cite') { CITE = window.__CITE__ || {}; loadingCite = null; }
          else { QA = window.__QA__ || {}; loadingQA = null; }
          res(key === 'cite' ? CITE : QA);
        };
        s.onerror = function () {
          if (key === 'cite') loadingCite = null; else loadingQA = null;
          rej(new Error(file + ' load failed'));
        };
        document.head.appendChild(s);
      });
      if (key === 'cite') loadingCite = p; else loadingQA = p;
      return p;
    };
  }

  S.loadCite = lazy(function () { return CITE; }, 'data/cite.js', 'cite');
  S.loadQA = lazy(function () { return QA; }, 'data/qa.js', 'qa');

  S.cite = function (id) { return (CITE && CITE.tasks && CITE.tasks[id]) || null; };
  S.citeAll = function () { return CITE || { meta: {}, tasks: {}, media: [], arts: [], cats: [] }; };
  S.qa = function (id) { return (QA && QA.tasks && QA.tasks[id]) || null; };
  S.qaAll = function () { return QA || { meta: {}, tasks: {}, plat: [], hardest: [], easiest: [], brands: [], citeMedia: [] }; };

  S.loadAI = function () {
    if (AIR) return Promise.resolve(AIR);
    if (loadingAI) return loadingAI;
    loadingAI = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'data/ai.js?v=' + VER;
      s.onload = function () { AIR = window.__AI__ || { brands: {} }; loadingAI = null; res(AIR); };
      s.onerror = function () { loadingAI = null; rej(new Error('ai.js load failed')); };
      document.head.appendChild(s);
    });
    return loadingAI;
  };
  S.ai = function (brand) { return (AIR && AIR.brands && AIR.brands[brand]) || null; };

  /* 优化内容追踪（原站任务级 opt-contents） */
  S.loadOpt = function () {
    if (OPT) return Promise.resolve(OPT);
    if (loadingOpt) return loadingOpt;
    loadingOpt = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'data/opt.js?v=' + VER;
      s.onload = function () { OPT = window.__OPT__ || { meta: {}, tasks: {} }; loadingOpt = null; res(OPT); };
      s.onerror = function () { loadingOpt = null; rej(new Error('opt.js load failed')); };
      document.head.appendChild(s);
    });
    return loadingOpt;
  };
  S.opt = function (id) { return (OPT && OPT.tasks && OPT.tasks[id]) || null; };
  S.optAll = function () { return OPT || { meta: {}, tasks: {} }; };

  /* 品牌名可能带后缀（如「海尔洗衣机」），做一次包含匹配 */
  S.aiBrand = function (name) {
    if (!AIR || !AIR.brands) return null;
    var b = AIR.brands;
    if (b[name]) return b[name];
    var best = null, bestLen = 0;
    for (var k in b) {
      if (k === name) return b[k];
      if (name && (name.indexOf(k) >= 0 || k.indexOf(name) >= 0)) {
        if (k.length > bestLen) { best = b[k]; bestLen = k.length; }
      }
    }
    return best;
  };
  S.aiCount = function () { return (AIR && AIR.meta && AIR.meta.n) || 0; };
  S.aiReady = function () { return !!AIR; };

  /* ---------------- 查找 ---------------- */
  S.task = function (id) {
    id = +id;
    for (var i = 0; i < S.tasks.length; i++) if (S.tasks[i].id === id) return S.tasks[i];
    return null;
  };

  S.withData = function () {
    return S.tasks.filter(function (t) { return t.vis != null; });
  };

  /* ---------------- 格式化 ---------------- */
  function pct(v, d) {
    if (v == null) return '—';
    return (v * 100).toFixed(d == null ? 2 : d) + '%';
  }
  function pct1(v) {
    if (v == null) return '—';
    return (v * 100).toFixed(1) + '%';
  }
  function num(v, d) {
    if (v == null) return '—';
    return (+v).toFixed(d == null ? 0 : d);
  }
  function pop(v) {
    if (v == null) return { cls: 'flat', txt: '—', arrow: '' };
    if (Math.abs(v) < 0.00005) return { cls: 'flat', txt: '持平', arrow: '' };
    var up = v > 0;
    return {
      cls: up ? 'up' : 'down',
      arrow: up ? '▲' : '▼',
      txt: (up ? '+' : '') + (Math.abs(v) < 1 ? (v * 100).toFixed(2) + 'pp' : v.toFixed(2))
    };
  }
  function ts(v) {
    if (!v) return '—';
    var d = new Date(typeof v === 'string' && /^\d+$/.test(v) ? +v : v);
    if (isNaN(d.getTime())) return String(v);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function day(s) {
    if (!s) return '—';
    return String(s).slice(5).replace('-', '/');
  }

  S.fmt = { pct: pct, pct1: pct1, num: num, pop: pop, ts: ts, day: day };

  /* ---------------- 分级 ---------------- */
  S.level = function (v) {
    if (v == null) return { k: 'na', label: '无数据', cls: 'grey' };
    if (v >= 0.5) return { k: 'a', label: '领先', cls: 'green' };
    if (v >= 0.3) return { k: 'b', label: '达标', cls: 'blue' };
    if (v >= 0.1) return { k: 'c', label: '偏弱', cls: 'amber' };
    return { k: 'd', label: '失声', cls: 'red' };
  };

  S.healthColor = function (v) {
    if (v == null) return '#c8d1e0';
    if (v >= 70) return '#0f9d58';
    if (v >= 50) return '#2b6cf0';
    if (v >= 30) return '#e8901a';
    return '#d93b3b';
  };

  S.trendDir = function (slope) {
    if (slope == null) return { txt: '数据不足', cls: 'flat', arrow: '' };
    if (slope > 0.0008) return { txt: '上升', cls: 'up', arrow: '▲' };
    if (slope < -0.0008) return { txt: '下滑', cls: 'down', arrow: '▼' };
    return { txt: '平稳', cls: 'flat', arrow: '' };
  };

  /* ---------------- 图标 ---------------- */
  var ICON = {
    grid: 'M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z',
    target: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
    eye: 'M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8zm7-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    doc: 'M4 1.5h5l3 3v10H4zM9 1.5v3h3M6 8h4M6 10.5h4',
    out: 'M6 2H3.5A1.5 1.5 0 0 0 2 3.5v9A1.5 1.5 0 0 0 3.5 14h9A1.5 1.5 0 0 0 14 12.5V10M9 2h5v5M14 2 7 9',
    radar: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 3.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM8 8l4-4',
    module: 'M2 6.5h12M2 9.5h12M6.5 2v12M9.5 2v12',
    scale: 'M8 2v12M3 8h10M3 8 1 12h4zM13 8l-2 4h4z',
    dot: 'M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    cal: 'M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2.2v3M10.5 2.2v3M5.5 9.5h1.2M9.3 9.5h1.2',
    arrow: 'M3 8h10M9 4l4 4-4 4',
    info: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 3v.01M8 7v4',
    spark: 'M8 1.4l1.7 4.9 4.9 1.7-4.9 1.7L8 14.6l-1.7-4.9L1.4 8l4.9-1.7z'
  };

  S.icon = function (name, size, color) {
    var d = ICON[name] || ICON.dot;
    return '<svg width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="0 0 16 16" fill="none" ' +
      'stroke="' + (color || 'currentColor') + '" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="' + d + '"/></svg>';
  };

  /* ---------------- UI 片段 ---------------- */
  S.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };

  S.kpi = function (o) {
    var p = o.pop;
    var popHtml = '';
    if (p !== undefined) {
      var pp = pop(p);
      popHtml = '<div class="k-pop ' + pp.cls + '">环比 ' + pp.arrow + ' ' + pp.txt + '</div>';
    } else if (o.sub2) {
      popHtml = '<div class="k-pop flat">' + o.sub2 + '</div>';
    }
    return '<div class="kpi">' +
      '<div class="k-label">' + (o.label || '') + (o.info ? '<span title="' + S.esc(o.info) + '">' + S.icon('info', 12) + '</span>' : '') + '</div>' +
      '<div class="k-value" style="' + (o.color ? 'color:' + o.color : '') + '">' + o.value +
      (o.unit ? '<small>' + o.unit + '</small>' : '') + '</div>' +
      (o.sub ? '<div class="k-sub">' + o.sub + '</div>' : '') +
      popHtml +
      '</div>';
  };

  S.tag = function (text, cls) {
    return '<span class="tag ' + (cls || 'grey') + '">' + text + '</span>';
  };

  S.statusTag = function (t) {
    if (t.status === 'MONITORING') return S.tag('监控中', 'green');
    if (t.status === 'STOPPED') return S.tag('已停止', 'grey');
    return S.tag(t.statusLabel || '—', 'grey');
  };

  S.empty = function (title, sub) {
    return '<div class="empty"><b>' + title + '</b>' + (sub || '') + '</div>';
  };

  /* 分页器 */
  S.pager = function (total, page, size, onGo) {
    var pages = Math.max(1, Math.ceil(total / size));
    var btns = [];
    var from = Math.max(1, page - 2), to = Math.min(pages, from + 4);
    from = Math.max(1, to - 4);
    for (var i = from; i <= to; i++) {
      btns.push('<button class="pg' + (i === page ? ' on' : '') + '" data-p="' + i + '">' + i + '</button>');
    }
    var html = '<div class="pager"><span>共 ' + total + ' 条内容</span><div class="pages">' +
      '<button class="pg" data-p="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>‹</button>' +
      btns.join('') +
      '<button class="pg" data-p="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>›</button>' +
      '</div></div>';
    return {
      html: html,
      bind: function (root) {
        root.querySelectorAll('.pg').forEach(function (b) {
          b.onclick = function () {
            var p = +b.dataset.p;
            if (p >= 1 && p <= pages && p !== page) onGo(p);
          };
        });
      }
    };
  };

  /* 品牌选择器选项 */
  S.brandOptions = function () {
    var seen = {}, out = [];
    S.tasks.forEach(function (t) {
      var k = t.brand;
      if (!k) return;
      var cur = seen[k];
      if (!cur || (t.vis != null && cur.vis == null) ||
        (t.vis != null && cur.vis != null && t.created > cur.created)) {
        seen[k] = t;
      }
    });
    for (var k in seen) out.push(seen[k]);
    out.sort(function (a, b) { return (b.vis || -1) - (a.vis || -1); });
    return out;
  };

  /* 品牌选择器选项（若当前任务不在品牌索引里，补进去，避免下拉框错位） */
  S.brandList = function (tid) {
    var arr = S.brandOptions();
    if (tid) {
      var t = S.task(tid);
      if (t && !arr.some(function (b) { return b.id === t.id; })) arr = [t].concat(arr);
    }
    return arr;
  };

  /* 品类选项 */
  S.catOptions = function () {
    return S.cats.map(function (c) { return c.name; });
  };

  /* 所有平台的并集 (按固定顺序) */
  S.allPlatforms = function () {
    var order = ['DeepSeek', '豆包', '通义千问', '元宝', '文心一言', 'Kimi'];
    return order;
  };

  /* 品牌在某品类下的对比集合 */
  S.peers = function (t) {
    return S.withData().filter(function (x) {
      return x.cat === t.cat && x.id !== t.id;
    }).sort(function (a, b) { return (b.vis || 0) - (a.vis || 0); });
  };

  /* 生成一段基于数据的诊断结论 */
  S.diagnose = function (t, d, trend) {
    var out = [];
    var lv = S.level(t.vis);
    var catAvg = t.catAvg != null ? t.catAvg : 0;
    var diff = (t.vis || 0) - catAvg;

    out.push('「' + t.brand + '」当前 AI 可见度 <b>' + pct(t.vis) + '</b>，在「' + t.cat + '」品类 ' +
      (t.catN || 1) + ' 个监控项目中位列第 <b>' + (t.catRank || '—') + '</b>，' +
      ((t.catN || 1) <= 1
        ? '该品类目前仅此 1 个项目，暂无同品类均值可比，属'
        : (diff >= 0 ? '高于' : '低于') + '品类均值 ' + Math.abs(diff * 100).toFixed(1) + 'pp，属') +
      ({ a: '领先梯队', b: '达标区间', c: '偏弱区间', d: '失声区间', na: '无数据状态' }[lv.k]) + '。');

    if (t.selfRank) {
      out.push(t.selfRank === 1
        ? '在竞品集合中位列第 <b>1</b> 位，即当前竞品范围内的头名' +
          (t.gap != null && t.gap >= 0.05 ? '，领先第二名 <b>' + (t.gap * 100).toFixed(1) + 'pp</b>，重点在于守住位置。' : '，但与追赶者差距不足 5pp，优势并不稳固。')
        : '在竞品集合中排名第 <b>' + t.selfRank + '</b> 位' +
          (t.gap != null ? '，与头名相差 <b>' + (t.gap * 100).toFixed(1) + 'pp</b>' : '') +
          (t.gap != null && t.gap < 0.05 ? '，竞争位置接近头部，重点在于守住并扩大首位提及。' :
            (t.gap != null && t.gap > 0.25 ? '，与头部差距明显，需优先解决内容供给。' : '。')));
    } else {
      out.push('该任务未采集到竞品排名数据，竞争位置无法判断。');
    }

    if (t.hit != null) {
      out.push('意图命中率 <b>' + pct(t.hit) + '</b>，' +
        (t.hit >= 0.7 ? '多数意图已被 AI 记住，下一步是提升排名而非补内容。' :
          t.hit >= 0.4 ? '约一半意图仍为空白，存在可补的内容缺口。' :
            '超过六成意图完全没有露出，属于内容真空状态。') +
        (t.blank ? '（其中 ' + t.blank + ' 条意图在全部平台均为 0）' : ''));
    }

    if (t.cons != null) {
      out.push('跨平台认知一致性指数 <b>' + num(t.cons, 0) + '</b>，' +
        (t.cons >= 75 ? '各平台对品牌的判断基本一致，认知稳定。' :
          t.cons >= 50 ? '平台间存在一定分歧，需检查不同模型的信息源差异。' :
            '平台间分歧显著，品牌在不同模型中被描述成不同的样子。'));
    }

    /* 趋势句：传了 trend 覆盖值（报告按时间长度截取）时改写口径 */
    var useSlope = (trend && trend.slope != null) ? trend.slope : t.slope;
    var useVol = (trend && trend.slope != null) ? trend.vol : t.vol;
    var td = S.trendDir(useSlope);
    if (useSlope != null) {
      out.push((trend ? '所选时间长度（' + trend.days + ' 天）内' : '监测区间内') + '可见度趋势' + td.txt +
        '（斜率 ' + (useSlope >= 0 ? '+' : '') + (useSlope * 100).toFixed(2) + 'pp/期，波动率 ' +
        (useVol != null ? (useVol * 100).toFixed(2) : '—') + '）。');
    } else if (trend) {
      out.push('所选时间长度（' + trend.days + ' 天）内有效样本不足，无法判定趋势；' +
        '可见度等其余指标仍为该任务完整监测窗口口径。');
    }
    return out;
  };

  /* ================= 时间窗口 ================= */
  /* 项目的监测窗口来自 core.js 的 s/e；反向或缺失视为「无窗口」 */
  S.windowOf = function (t) {
    if (!t || !t.s || !t.e) return null;
    if (String(t.e) < String(t.s)) return null;
    return { s: t.s, e: t.e };
  };

  /* from/to 任一为空即视为该侧不限；无窗口的项目只在「全部时间」下纳入 */
  S.inRange = function (t, from, to) {
    if (!from && !to) return true;
    var w = S.windowOf(t);
    if (!w) return false;
    if (from && w.e < from) return false;
    if (to && w.s > to) return false;
    return true;
  };

  S.rangeText = function (s, e) {
    if (!s && !e) return '尚未产生数据';
    if (s && e && String(e) < String(s)) return s + '（尚未产生数据）';
    if (!e) return s + ' 起';
    return s + ' ~ ' + e;
  };

  /* 数据集里的最新日期：作为「近 N 天」的基准，避免用打开页面的当天导致窗口落空 */
  S.dataDate = function () {
    var mx = '';
    S.tasks.forEach(function (t) {
      if (t.e && String(t.e) > mx) mx = t.e;
      if (t.s && String(t.s) > mx) mx = t.s;
    });
    return mx || (S.meta && S.meta.updated) || '';
  };

  /* 数据集里最早的日期：时长超出可用范围时用于收敛 */
  S.minDate = function () {
    var mn = '';
    S.tasks.forEach(function (t) {
      if (t.s && (!mn || String(t.s) < mn)) mn = t.s;
      if (t.e && (!mn || String(t.e) < mn)) mn = t.e;
    });
    return mn;
  };

  S.addDays = function (iso, n) {
    if (!iso) return '';
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + n);
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  /* 两个日期间的天数（含首尾）；日期非法返回 null */
  S.daysBetween = function (f, t) {
    if (!f || !t) return null;
    var a = new Date(String(f).slice(0, 10) + 'T00:00:00');
    var b = new Date(String(t).slice(0, 10) + 'T00:00:00');
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
    var n = Math.round((b - a) / 86400000) + 1;
    return n > 0 ? n : null;
  };

  /* ================= 时间长度 ================= */
  S.DURS = [7, 14, 30, 60, 90, 180];
  S.DUR_MIN = 1;
  S.DUR_MAX = 3650;

  /* 天数校验：返回 {ok, n} 或 {ok:false, msg}。空 / 0 / 负数 / 小数 / 超限都算无效 */
  S.parseDays = function (raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return { ok: false, msg: '请先填写天数' };
    if (!/^\d+$/.test(s)) return { ok: false, msg: '只能填 1–3650 之间的整数天' };
    var n = parseInt(s, 10);
    if (!n || n < S.DUR_MIN) return { ok: false, msg: '天数至少为 1' };
    if (n > S.DUR_MAX) return { ok: false, msg: '最多 ' + S.DUR_MAX + ' 天' };
    return { ok: true, n: n };
  };

  /* 以数据基准日为终点，往前推 n 天；超出数据覆盖范围时收敛到最早日期并标记 clamped */
  S.rangeByDays = function (n) {
    var base = S.dataDate();
    if (!base) return { p: 'all', f: '', t: '', d: null };
    var want = Math.max(S.DUR_MIN, Math.min(S.DUR_MAX, parseInt(n, 10) || 0));
    var f = S.addDays(base, -(want - 1));
    var mn = S.minDate();
    var clamped = false;
    if (mn && f && f < mn) { f = mn; clamped = true; }
    var real = S.daysBetween(f, base) || want;
    return { p: String(real), f: f, t: base, d: real, clamped: clamped, want: want };
  };

  /* 把任意来源的时间状态收敛成 {p,f,t,d}：非法值一律回到「全部时间」 */
  S.normalizeDate = function (v) {
    if (!v || typeof v !== 'object') return { p: 'all', f: '', t: '', d: null };
    var ok = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : ''; };
    var f = ok(v.f), t = ok(v.t);
    if (f && t && t < f) { var tmp = f; f = t; t = tmp; }
    if (!f && !t) return { p: 'all', f: '', t: '', d: null };
    var d = (f && t) ? S.daysBetween(f, t) : null;
    return { p: d ? String(d) : 'range', f: f, t: t, d: d };
  };

  /* 从 URL 参数读时长：?len=7 → 近 7 天；非法/缺省一律回落「不限」 */
  S.dateFromParams = function (params) {
    var raw = params && params.get ? params.get('len') : '';
    var q = S.parseDays(raw || '');
    if (!q.ok) return { p: 'all', f: '', t: '', d: null };
    return S.rangeByDays(q.n);
  };

  S.presetRange = function (k) {
    var base = S.dataDate();
    if (k === 'all') return { p: 'all', f: '', t: '', d: null };
    if (k === 'month') {
      var m = base ? base.slice(0, 7) : '';
      var f = m ? m + '-01' : '';
      return { p: 'month', f: f, t: base, d: S.daysBetween(f, base) };
    }
    return S.rangeByDays(parseInt(k, 10) || 30);
  };

  S.dateLabel = function (v) {
    v = S.normalizeDate(v);
    if (v.p === 'all') return '全部时间';
    var base = S.dataDate();
    if (v.d && v.t === base && v.f === S.addDays(base, -(v.d - 1))) return '近 ' + v.d + ' 天';
    if (v.f && v.t && v.f.slice(0, 7) === v.t.slice(0, 7) && v.f.slice(8) === '01' && v.t === base) return '本月';
    if (v.f && v.t && v.f === v.t) return v.f.slice(5) + ' 当天';
    if (v.f && v.t) return v.f.slice(5) + ' ~ ' + v.t.slice(5);
    if (v.f) return v.f.slice(5) + ' 起';
    return '至 ' + (v.t || '').slice(5);
  };

  /* 筛选器触发按钮上的文案：明确写出这是「时长」还是「区间」 */
  S.dateTriggerText = function (v) {
    v = S.normalizeDate(v);
    if (v.p === 'all') return '时长：不限';
    var base = S.dataDate();
    if (v.d && v.t === base && v.f === S.addDays(base, -(v.d - 1))) return '时长：近 ' + v.d + ' 天';
    if (v.f && v.t && v.f.slice(0, 7) === v.t.slice(0, 7) && v.f.slice(8) === '01' && v.t === base) return '时长：本月';
    return '区间：' + S.dateLabel(v);
  };

  S.dateActive = function (v) { return !!(v && (v.f || v.t)); };

  /* 用于正文/说明的短标签：区分「时间长度」与「自定义区间」 */
  S.rangeMeta = function (v) {
    v = S.normalizeDate(v);
    if (v.p === 'all') return '时间长度 不限';
    var base = S.dataDate();
    if (v.d && v.t === base && v.f === S.addDays(base, -(v.d - 1))) return '时间长度 近 ' + v.d + ' 天';
    return '区间 ' + S.dateLabel(v);
  };

  /* ================= 趋势序列（供报告按时间长度截取） ================= */
  /* points: [{d,v,n}]；win: {f,t} 或 null。返回截取后的序列（日期升序） */
  S.sliceTrend = function (points, win) {
    var arr = (points || []).slice();
    if (!win || (!win.f && !win.t)) return arr;
    return arr.filter(function (p) {
      if (win.f && p.d < win.f) return false;
      if (win.t && p.d > win.t) return false;
      return true;
    });
  };

  /* 单品牌场景：把所选时间长度收敛到该项目自身的监测窗口内；无交集返回 null */
  S.clipWin = function (win, t) {
    if (!win || (!win.f && !win.t)) return null;
    var w = S.windowOf(t);
    var f = win.f || (w ? w.s : '');
    var e = win.t || (w ? w.e : '');
    if (w) {
      if (w.e < f || w.s > e) return null;
      if (f < w.s) f = w.s;
      if (e > w.e) e = w.e;
    }
    var d = S.daysBetween(f, e);
    if (!d) return null;
    return { p: String(d), f: f, t: e, d: d, clipped: (f !== win.f || e !== win.t) };
  };

  /* 最小二乘斜率，单位 指标/天；与构建期 Python 的 slope_of 同口径 */
  S.slopeOf = function (points) {
    var pts = [];
    (points || []).forEach(function (p, i) { if (p.v != null) pts.push([i, p.v]); });
    if (pts.length < 2) return null;
    var mx = 0, my = 0;
    pts.forEach(function (q) { mx += q[0]; my += q[1]; });
    mx /= pts.length; my /= pts.length;
    var den = 0, num = 0;
    pts.forEach(function (q) { den += (q[0] - mx) * (q[0] - mx); num += (q[0] - mx) * (q[1] - my); });
    return den ? num / den : null;
  };

  /* 总体标准差；有效点 < 3 返回 null（与构建期一致） */
  S.pstdev = function (points) {
    var vs = (points || []).filter(function (p) { return p.v != null; }).map(function (p) { return p.v; });
    if (vs.length < 3) return null;
    var m = vs.reduce(function (a, b) { return a + b; }, 0) / vs.length;
    var s = vs.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / vs.length;
    return Math.sqrt(s);
  };

  /* ================= 可搜索筛选器 =================
     items: [{k, t:'select'|'multi'|'date', icon, value, options:[{v,l,s}], all, ph, width}]
     用法: var f = S.filters(items); box.innerHTML = f.html; f.bind(root, cb);
     选择/关闭时回调 cb(key, value, item) */
  var OPEN = null;

  function cloneVal(v) { return Array.isArray(v) ? v.slice() : v; }

  function sameV(a, b) { return String(a) === String(b); }

  function labelOf(it, val) {
    var opts = it.options || [];
    if (it.t === 'multi') {
      if (!val || !val.length) return it.all || '全部';
      if (val.length === 1) {
        var one = opts.filter(function (o) { return sameV(o.v, val[0]); })[0];
        return one ? one.l : String(val[0]);
      }
      return val.length + ' 项已选';
    }
    if (val === '' || val == null) return it.all || '全部';
    var hit = opts.filter(function (o) { return sameV(o.v, val); })[0];
    return hit ? hit.l : String(val);
  }

  function pickHtml(it) {
    var multi = it.t === 'multi';
    var val = it.value;
    var opts = (it.options || []).map(function (o) {
      var on = multi
        ? (val || []).some(function (x) { return sameV(x, o.v); })
        : sameV(val, o.v);
      return '<button type="button" class="pk-opt' + (on ? ' on' : '') + '" data-v="' + S.esc(o.v) + '">' +
        (multi ? '<i class="pk-chk"></i>' : '') +
        '<span class="pk-ol">' + S.esc(o.l) + '</span>' +
        (o.s ? '<em>' + S.esc(o.s) + '</em>' : '') + '</button>';
    }).join('');
    return '<div class="field pk" data-k="' + it.k + '">' +
      (it.icon ? '<span class="ico">' + S.icon(it.icon, 14) + '</span>' : '') +
      '<button type="button" class="pk-trig"' + (it.width ? ' style="min-width:' + it.width + 'px"' : '') + '>' +
      '<span class="pk-lbl">' + S.esc(labelOf(it, val)) + '</span><span class="pk-caret">▾</span></button>' +
      '<div class="pk-pop" hidden>' +
      '<div class="pk-head"><input class="pk-q" type="search" autocomplete="off" placeholder="' +
      S.esc(it.ph || '搜索…') + '"></div>' +
      '<div class="pk-list">' + opts + '</div>' +
      '</div></div>';
  }

  function dateHtml(it) {
    var v = S.normalizeDate(it.value);
    var base = S.dataDate();
    var isDur = v.d && v.t === base && v.f === S.addDays(base, -(v.d - 1));
    var span = S.daysBetween(S.minDate(), base);
    return '<div class="field datef" data-k="' + it.k + '">' +
      '<span class="ico">' + S.icon('cal', 14) + '</span>' +
      '<button type="button" class="pk-trig" title="时间长度"><span class="pk-lbl">' +
      S.esc(S.dateTriggerText(v)) + '</span><span class="pk-caret">▾</span></button>' +
      '<div class="pk-pop pk-pop-date" hidden>' +
      '<div class="pk-sec">时间长度</div>' +
      '<div class="pk-durs">' +
      S.DURS.map(function (n) {
        return '<button type="button" class="pk-dur' + (isDur && v.d === n ? ' on' : '') +
          '" data-d="' + n + '">' + n + ' 天</button>';
      }).join('') +
      '<button type="button" class="pk-dur pk-dur-all' + (v.p === 'all' ? ' on' : '') +
      '" data-d="all">全部</button>' +
      '</div>' +
      '<div class="pk-drow"><span>自定义</span>' +
      '<input class="pk-dn" type="number" min="' + S.DUR_MIN + '" max="' + S.DUR_MAX + '" step="1" value="' +
      (v.d || '') + '" placeholder="30"><span>天</span>' +
      '<button type="button" class="btn sm primary pk-dgo">应用</button></div>' +
      '<div class="pk-dmsg" hidden></div>' +
      '<div class="pk-sec">或指定起止日期</div>' +
      '<div class="pk-dates"><input type="date" class="pk-f" value="' + (v.f || '') + '" max="' + base + '">' +
      '<span>~</span><input type="date" class="pk-t" value="' + (v.t || '') + '" max="' + base + '"></div>' +
      '<div class="pk-tip">时间长度以数据基准日 ' + base + ' 为终点往前推；数据覆盖 ' +
      (span || '—') + ' 天，超出会收敛到最早日期。按项目监测窗口与所选区间是否有交集筛选。</div>' +
      '<div class="pk-foot"><button type="button" class="btn sm ghost pk-all">全部时间</button>' +
      '<button type="button" class="btn sm primary pk-apply">应用区间</button></div>' +
      '</div></div>';
  }

  document.addEventListener('click', function () {
    if (OPEN && OPEN.close) OPEN.close(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && OPEN && OPEN.close) OPEN.close(false);
  });

  S.filters = function (items, opts) {
    opts = opts || {};
    var html = items.map(function (it) {
      return it.t === 'date' ? dateHtml(it) : pickHtml(it);
    }).join('');

    return {
      html: opts.bare ? html
        : '<div class="filterbar"' + (opts.id ? ' id="' + opts.id + '"' : '') + '>' +
          (opts.pre || '') + html + (opts.post || '') + '</div>',
      bind: function (root, cb) {
        items.forEach(function (it) {
          var node = root.querySelector('.pk[data-k="' + it.k + '"], .datef[data-k="' + it.k + '"]');
          if (!node) return;
          var trig = node.querySelector('.pk-trig');
          var pop = node.querySelector('.pk-pop');
          var lbl = node.querySelector('.pk-lbl');
          var opened = false;
          var val = cloneVal(it.value);
          var api = { close: close };

          function close(apply) {
            if (!opened) return;
            opened = false;
            pop.hidden = true;
            pop.style.transform = '';
            if (OPEN === api) OPEN = null;
            if (apply) {
              cb(it.k, val, it);
            } else {
              val = cloneVal(it.value);
              lbl.innerHTML = S.esc(it.t === 'date' ? S.dateTriggerText(it.value) : labelOf(it, it.value));
            }
          }

          trig.onclick = function (e) {
            e.stopPropagation();
            if (opened) { close(true); return; }
            if (OPEN) OPEN.close(false);
            OPEN = api;
            opened = true;
            pop.hidden = false;
            pop.style.transform = '';
            /* 浮层超出视口时整体左移，避免被右边裁掉 */
            var pr = pop.getBoundingClientRect();
            var over = pr.right - (window.innerWidth - 10);
            if (over > 0) pop.style.transform = 'translateX(-' + Math.ceil(over) + 'px)';
            else if (pr.left < 10) pop.style.transform = 'translateX(' + Math.ceil(10 - pr.left) + 'px)';
            var q = pop.querySelector('.pk-q');
            if (q) { q.value = ''; flt(''); q.focus(); }
          };
          pop.onclick = function (e) { e.stopPropagation(); };

          /* --- 选择型 --- */
          var qEl = pop.querySelector('.pk-q');
          function flt(q) {
            q = (q || '').toLowerCase();
            var n = 0;
            pop.querySelectorAll('.pk-opt').forEach(function (b) {
              var ok = !q || (b.textContent || '').toLowerCase().indexOf(q) >= 0;
              b.hidden = !ok;
              if (ok) n++;
            });
            var emp = pop.querySelector('.pk-empty');
            if (!n && !emp) pop.querySelector('.pk-list').insertAdjacentHTML('beforeend',
              '<div class="pk-empty">没有匹配项</div>');
            if (n && emp) emp.remove();
          }
          if (qEl) qEl.oninput = function () { flt(qEl.value); };

          if (it.t === 'select' || it.t === 'multi') {
            pop.querySelectorAll('.pk-opt').forEach(function (b) {
              b.onclick = function () {
                var o = (it.options || []).filter(function (x) { return sameV(x.v, b.dataset.v); })[0] ||
                  { v: b.dataset.v, l: b.dataset.v };
                if (it.t === 'multi') {
                  var arr = (val || []).slice();
                  var i = -1;
                  for (var j = 0; j < arr.length; j++) if (sameV(arr[j], o.v)) i = j;
                  if (i >= 0) arr.splice(i, 1); else arr.push(o.v);
                  val = arr;
                  b.classList.toggle('on');
                  lbl.innerHTML = S.esc(labelOf(it, val));
                } else {
                  val = o.v;
                  lbl.innerHTML = S.esc(labelOf(it, val));
                  close(true);
                }
              };
            });
            if (it.t === 'multi') {
              var foot = document.createElement('div');
              foot.className = 'pk-foot';
              foot.innerHTML = '<button type="button" class="btn sm ghost pk-clr">清空</button>' +
                '<button type="button" class="btn sm primary pk-done">完成</button>';
              pop.appendChild(foot);
              foot.querySelector('.pk-clr').onclick = function () {
                val = [];
                pop.querySelectorAll('.pk-opt').forEach(function (b) { b.classList.remove('on'); });
                lbl.innerHTML = S.esc(labelOf(it, val));
              };
              foot.querySelector('.pk-done').onclick = function () { close(true); };
            }
            return;
          }

          /* --- 日期 / 时间长度型 --- */
          var fEl = pop.querySelector('.pk-f');
          var tEl = pop.querySelector('.pk-t');
          var dEl = pop.querySelector('.pk-dn');
          var msg = pop.querySelector('.pk-dmsg');

          function say(text, bad) {
            if (!msg) return;
            if (!text) { msg.hidden = true; msg.textContent = ''; msg.className = 'pk-dmsg'; return; }
            msg.hidden = false;
            msg.textContent = text;
            msg.className = 'pk-dmsg' + (bad ? ' bad' : '');
          }

          /* 把 val 同步到输入框、chips、触发按钮文案（skipInputs=true 时不回写日期框，避免改一半就被纠正） */
          function paint(skipInputs) {
            var v2 = S.normalizeDate(val);
            var base = S.dataDate();
            var isDur = v2.d && v2.t === base && v2.f === S.addDays(base, -(v2.d - 1));
            if (fEl && !skipInputs) fEl.value = v2.f || '';
            if (tEl && !skipInputs) tEl.value = v2.t || '';
            pop.querySelectorAll('.pk-dur').forEach(function (b) {
              b.classList.toggle('on', b.dataset.d === 'all'
                ? v2.p === 'all'
                : (!!isDur && String(v2.d) === b.dataset.d));
            });
            if (dEl) { dEl.value = v2.d || ''; dEl.classList.remove('bad'); }
            lbl.innerHTML = S.esc(S.dateTriggerText(v2));
          }

          /* 应用一个时间长度（天数） */
          function applyDays(n) {
            if (!opened) return;
            var base = S.dataDate();
            if (!base) { say('缺少数据基准日，无法按时长筛选', true); return; }
            var r = S.rangeByDays(n);
            val = r;
            paint();
            if (r.clamped) {
              say('数据覆盖不足 ' + r.want + ' 天，已按实际 ' + r.d + ' 天（' + r.f + ' ~ ' + r.t + '）计算', false);
              if (window.App && App.toast) App.toast('数据仅覆盖 ' + r.d + ' 天，已按实际区间计算');
            } else {
              say('');
            }
            close(true);
          }

          pop.querySelectorAll('.pk-dur').forEach(function (b) {
            b.onclick = function () {
              if (b.dataset.d === 'all') {
                val = { p: 'all', f: '', t: '', d: null };
                paint(); say('');
                close(true);
                return;
              }
              applyDays(parseInt(b.dataset.d, 10));
            };
          });

          var dGo = pop.querySelector('.pk-dgo');
          function applyCustom() {
            var p = S.parseDays(dEl ? dEl.value : '');
            if (!p.ok) {
              if (dEl) dEl.classList.add('bad');
              say(p.msg, true);
              return;
            }
            applyDays(p.n);
          }
          if (dGo) dGo.onclick = applyCustom;
          if (dEl) {
            dEl.oninput = function () { dEl.classList.remove('bad'); say(''); };
            dEl.onkeydown = function (e) {
              if (e.key === 'Enter') { e.preventDefault(); applyCustom(); }
            };
          }

          function readInputs() {
            var f = fEl ? fEl.value : '';
            var t = tEl ? tEl.value : '';
            if (f && t && t < f) { var tmp = f; f = t; t = tmp; }
            val = S.normalizeDate({ f: f, t: t });
            paint(true);
            say('');
          }
          if (fEl) fEl.onchange = readInputs;
          if (tEl) tEl.onchange = readInputs;
          pop.querySelector('.pk-apply').onclick = function () { readInputs(); close(true); };
          pop.querySelector('.pk-all').onclick = function () {
            val = { p: 'all', f: '', t: '', d: null };
            paint(); say('');
            close(true);
          };
        });
      }
    };
  };

  /* 单品牌/项目选择器：把长下拉换成可搜索浮层 */
  S.oneFilter = function (o, onChange) {
    var f = S.filters([{
      k: 'task', t: 'select', icon: o.icon || 'eye', value: o.value || '',
      all: o.all || '全部', ph: o.ph || '搜索…', options: o.options || [], width: o.width || 190
    }], { bare: true });
    return {
      html: f.html,
      bind: function (root) { f.bind(root, function (k, v) { onChange(v); }); }
    };
  };

  window.S = S;
})();
