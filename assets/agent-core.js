/* agent-core.js — Agent 的纯逻辑层：自然语言解析 / 取数装配 / 证据链 / 规则异常 / 数字校验 / Markdown
   不依赖 DOM，浏览器里由 view-agent.js 调 AG.boot(S)，Node 测试里直接 AG.mount(env)。 */
(function (root) {
  'use strict';

  var AG = {};

  /* ================= 格式化 ================= */
  function pct(v, d) {
    if (v == null || isNaN(v)) return '—';
    return (v * 100).toFixed(d == null ? 2 : d) + '%';
  }
  function pp(v, d) {
    if (v == null || isNaN(v)) return '—';
    var s = (v * 100).toFixed(d == null ? 2 : d);
    return (v > 0 ? '+' : '') + s + 'pp';
  }
  function fix(v, d) { return v == null || isNaN(v) ? '—' : Number(v).toFixed(d == null ? 2 : d); }
  /* 排名：接近整数就显示整数，避免「第 1.0 位」 */
  function rankTxt(v) {
    if (v == null || isNaN(v)) return '—';
    var r = Math.round(v);
    return Math.abs(v - r) < 0.05 ? String(r) : Number(v).toFixed(1);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function mean(a) {
    return a && a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null;
  }

  /* ================= 时间与统计（自行实现，避免与页面层耦合） ================= */
  /* 一律按 UTC 零点解析，避免本地时区把 toISOString 推到前一天 */
  function dt(s) {
    var p = String(s == null ? '' : s).slice(0, 10).split('-');
    if (p.length !== 3) return null;
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(s, n) {
    var d = dt(s);
    if (!d) return '';
    return new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
  }
  function daysBetween(f, t) {
    var a = dt(f), b = dt(t);
    if (!a || !b) return null;
    var n = Math.round((b - a) / 86400000) + 1;
    return n > 0 ? n : null;
  }
  function dataDate(tasks) {
    var mx = '';
    (tasks || []).forEach(function (t) { if (t.e && String(t.e) > mx) mx = String(t.e); });
    return mx;
  }
  function sliceTrend(points, win) {
    if (!win || !points) return points || [];
    return points.filter(function (p) { return p && p.d >= win.f && p.d <= win.t; });
  }
  function slopeOf(points) {
    var pts = (points || []).filter(function (p) { return p && p.v != null; }).map(function (p, i) {
      return { x: dt(p.d) ? dt(p.d).getTime() / 86400000 : i, y: p.v };
    });
    if (pts.length < 2) return null;
    var n = pts.length, sx = 0, sy = 0, sxy = 0, sxx = 0;
    pts.forEach(function (p) { sx += p.x; sy += p.y; sxy += p.x * p.y; sxx += p.x * p.x; });
    var den = n * sxx - sx * sx;
    if (!den) return null;
    return (n * sxy - sx * sy) / den;
  }
  function pstdev(points) {
    var v = (points || []).filter(function (p) { return p && p.v != null; }).map(function (p) { return p.v; });
    if (v.length < 3) return null;
    var m = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    var s = v.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / v.length;
    return Math.sqrt(s);
  }
  function trendDirOf(slope) {
    if (slope == null) return { txt: '数据不足' };
    if (slope > 0.0008) return { txt: '上升' };
    if (slope < -0.0008) return { txt: '下滑' };
    return { txt: '平稳' };
  }

  /* ================= 环境注入 ================= */
  AG.env = null;
  AG.mount = function (env) { AG.env = env; return AG; };
  AG.boot = function (S) {
    AG.mount({
      tasks: S.tasks,
      task: function (id) { return S.task(id); },
      detail: function (id) { return S.detail(id); },
      qa: function (id) { return S.qa(id); },
      cite: function (id) { return S.cite(id); },
      ai: function (brand) { return S.aiBrand(brand); },
      load: function () {
        return Promise.all([
          S.loadDetail(),
          S.loadQA().catch(function () { return null; }),
          S.loadCite().catch(function () { return null; }),
          S.loadAI().catch(function () { return null; })
        ]);
      },
      meta: S.meta
    });
    return AG;
  };
  AG.stats = { addDays: addDays, daysBetween: daysBetween, dataDate: dataDate, sliceTrend: sliceTrend, slopeOf: slopeOf, pstdev: pstdev };

  /* ================= 1. 自然语言解析 ================= */
  var PLAT_CANON = ['DeepSeek', '豆包', '通义千问', '元宝', '文心一言', 'Kimi'];
  var PLAT_ALIAS = {
    'deepseek': 'DeepSeek', 'deep seek': 'DeepSeek', '深度求索': 'DeepSeek', 'ds': 'DeepSeek',
    '豆包': '豆包', 'doubao': '豆包',
    '通义千问': '通义千问', '通义': '通义千问', '千问': '通义千问', 'qwen': '通义千问',
    '元宝': '元宝', '腾讯元宝': '元宝', 'hunyuan': '元宝',
    '文心一言': '文心一言', '文心': '文心一言', 'ernie': '文心一言',
    'kimi': 'Kimi'
  };
  var CN = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
  function cnNum(s2) {
    s2 = String(s2 || '').trim();
    if (/^\d+$/.test(s2)) return parseInt(s2, 10);
    if (CN[s2] != null) return CN[s2];
    var m = s2.match(/^([一两二三四五六七八九])?十([一二三四五六七八九])?$/);
    if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0);
    return NaN;
  }
  var NUM = '([0-9]{1,3}|[一两二三四五六七八九十]{1,3})';
  var TIME_WORDS = [
    { re: new RegExp('(?:最近|近|过去)\\s*' + NUM + '\\s*(?:个)?(?:天|日)'), d: function (m) { return cnNum(m[1]); } },
    { re: new RegExp('(?:最近|近|过去)\\s*' + NUM + '\\s*(?:个)?(?:周|星期)'), d: function (m) { return cnNum(m[1]) * 7; } },
    { re: new RegExp('(?:最近|近|过去)\\s*' + NUM + '\\s*(?:个)?月'), d: function (m) { return cnNum(m[1]) * 30; } },
    { re: /(\d{1,3})\s*天(?:内|以内)?/, d: function (m) { return +m[1]; } },
    { re: /半个月|半月/, d: function () { return 15; } },
    { re: /(?:一|1)\s*个?月/, d: function () { return 30; } },
    { re: /(?:三|3)\s*个?月/, d: function () { return 90; } },
    { re: /(?:一|1)\s*周/, d: function () { return 7; } },
    { re: /(?:最近|近)\s*一?周|上周|本周|这周/, d: function () { return 7; } },
    { re: /(?:本月|这个月|当月)/, d: function () { return 30; } },
    { re: /(?:本季度|这季度|近一?季度)/, d: function () { return 90; } },
    { re: /(?:全年|所有时间|全部时间|不限时间)/, d: function () { return 0; } }
  ];
  var DIM_WORDS = {
    '趋势': 'trend', '走势': 'trend', '变化': 'trend',
    '竞品': 'comp', '对比': 'comp', '对手': 'comp', '竞争': 'comp',
    '引用': 'cite', '信源': 'cite', '媒体': 'cite',
    '风险': 'risk', '问题': 'risk', '异常': 'risk',
    '建议': 'action', '优化': 'action', '改进': 'action'
  };

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[\s\u3000]+/g, '').replace(/[，。！？、,.!?;；:"'“”‘’()（）]/g, '');
  }

  /* 单字品牌等极短名称不做包含匹配，避免「海」这种误命中 */
  function brandIndex() {
    var env = AG.env || {};
    var out = [];
    (env.tasks || []).forEach(function (t) {
      out.push({ id: t.id, brand: t.brand || '', name: t.name || '', cat: t.cat || '', vis: t.vis, hasDetail: !!t.hasDetail });
    });
    return out;
  }

  AG.parse = function (text) {
    var raw = String(text || '').trim();
    var low = raw.toLowerCase();
    var compact = norm(raw);
    var notes = [];

    /* --- 平台 --- */
    var plats = [];
    PLAT_CANON.forEach(function (p) { if (compact.indexOf(norm(p)) >= 0) plats.push(p); });
    Object.keys(PLAT_ALIAS).forEach(function (k) {
      if (compact.length && compact.indexOf(norm(k)) >= 0) {
        var c = PLAT_ALIAS[k];
        if (plats.indexOf(c) < 0) plats.push(c);
      }
    });
    if (plats.length) notes.push('识别到 AI 平台：' + plats.join('、'));

    /* --- 时间 --- */
    var days = null, timeTxt = '';
    TIME_WORDS.some(function (w) {
      var m = low.match(w.re);
      if (m) { days = w.d(m) || 0; timeTxt = m[0]; return true; }
      return false;
    });
    /* 显式日期 2026-11-01 ~ 2026-12-10 */
    var dr = low.match(/(\d{4}-\d{1,2}-\d{1,2})\s*(?:~|到|至|-{1,2})\s*(\d{4}-\d{1,2}-\d{1,2})/);
    var range = null;
    if (dr) {
      var f = dr[1].replace(/(\d{4})-(\d{1,2})-(\d{1,2})/, function (_, a, b, c) {
        return a + '-' + ('0' + b).slice(-2) + '-' + ('0' + c).slice(-2);
      });
      var t2 = dr[2].replace(/(\d{4})-(\d{1,2})-(\d{1,2})/, function (_, a, b, c) {
        return a + '-' + ('0' + b).slice(-2) + '-' + ('0' + c).slice(-2);
      });
      if (t2 < f) { var tmp = f; f = t2; t2 = tmp; }
      range = { f: f, t: t2 };
      days = null;
      notes.push('识别到时间区间：' + f + ' ~ ' + t2);
    } else if (days != null) {
      notes.push(days === 0 ? '识别到时间范围：全部时间' : '识别到时间长度：近 ' + days + ' 天（基准日 ' + (dataDate((AG.env && AG.env.tasks) || []) || '—') + '）');
    }

    /* --- 意图维度 --- */
    var dims = [];
    Object.keys(DIM_WORDS).forEach(function (k) {
      if (compact.indexOf(k) >= 0 && dims.indexOf(DIM_WORDS[k]) < 0) dims.push(DIM_WORDS[k]);
    });

    /* --- 品牌匹配 --- */
    var idx = brandIndex();
    var hits = {};
    function consider(t, score) {
      var b = t.brand;
      if (!b || !score) return;
      var cur = hits[b];
      var better = !cur || score > cur.score ||
        (score === cur.score && (t.vis != null && cur.vis == null)) ||
        (score === cur.score && t.vis != null && cur.vis != null && String(t.id) > String(cur.id));
      if (better) hits[b] = { id: t.id, brand: b, name: t.name, cat: t.cat, score: score, vis: t.vis };
    }

    idx.forEach(function (t) {
      var b = t.brand, n = t.name;
      if (!b) return;
      var score = 0;
      if (norm(b).length >= 2 && compact.indexOf(norm(b)) >= 0) score = 60 + b.length * 6;
      if (n && compact.indexOf(norm(n)) >= 0) score = Math.max(score, 50);
      consider(t, score);
    });

    /* 简称兜底：没有任何完整品牌命中时，用品牌名前缀（≥2 字）再匹配一次，
       命中多个品牌就交给用户在候选里选，避免直接猜错 */
    if (!Object.keys(hits).length) {
      idx.forEach(function (t) {
        var b = t.brand;
        if (!b) return;
        var nb = norm(b);
        if (nb.length < 3) return;
        var k = 0;
        for (var i = nb.length - 1; i >= 2; i--) {
          if (compact.indexOf(nb.slice(0, i)) >= 0) { k = i; break; }
        }
        if (k) consider(t, 40 + k * 4);
      });
    }

    var cands = Object.keys(hits).map(function (k) { return hits[k]; })
      .sort(function (a, b) { return b.score - a.score || (b.vis || -1) - (a.vis || -1); });

    /* 品牌层面的歧义：前两名是不同品牌且分数接近，才让用户选；同品牌的其它项目只作「项目备选」 */
    var ambiguous = cands.length > 1 && cands[0].brand !== cands[1].brand && (cands[0].score - cands[1].score) < 12;

    if (cands.length) {
      var top = cands[0];
      var others = cands.slice(1);
      var sameBrand = idx.filter(function (x) { return x.brand === top.brand && String(x.id) !== String(top.id); })
        .sort(function (a, b) { return (b.vis == null ? -1 : b.vis) - (a.vis == null ? -1 : a.vis) || b.id - a.id; })
        .slice(0, 3)
        .map(function (x) { return { id: x.id, brand: x.brand, name: x.name, cat: x.cat, score: top.score - 1, alt: true }; });
      /* 歧义时先保证「不同品牌」的竞争者都能被选到；同品牌的其它项目只在非歧义时补充 */
      var shown = [top];
      if (ambiguous) shown = shown.concat(others.slice(0, 3));
      else shown = shown.concat(others.slice(0, 1), sameBrand);
      cands = shown.slice(0, 4);
    }

    return {
      raw: raw,
      compact: compact,
      brand: cands.length ? cands[0].brand : '',
      brandId: cands.length ? cands[0].id : null,
      candidates: cands.slice(0, 4),
      ambiguous: ambiguous,
      filters: {
        days: days,
        range: range,
        platforms: plats,
        dims: dims,
        label: (days === 0 ? '全部时间' : days ? '近 ' + days + ' 天' : range ? range.f + ' ~ ' + range.t : '全部时间') +
          (plats.length ? ' · ' + plats.join('/') : ' · 全平台')
      },
      notes: notes,
      matched: cands.length > 0
    };
  };

  /* ================= 2. 取数 → 归一化 N ================= */
  /* N = { task, questions, platStats, comp, compTrends, trends, cite, qa, ai, sourceTag } */
  AG.snapshot = function (taskId) {
    var env = AG.env || {};
    var t = env.task ? env.task(taskId) : null;
    if (!t) return Promise.reject(new Error('未找到项目 ' + taskId));
    return env.load().then(function () {
      var d = env.detail(taskId);
      var qa = env.qa(taskId);
      var cite = env.cite(taskId);
      var ai = env.ai(t.brand);
      return {
        mode: 'snapshot',
        task: t,
        detail: d,
        questions: (d && d.questions) || [],
        platStats: (d && d.platStats) || [],
        comp: (d && d.comp) || [],
        compTrends: (d && d.compTrends) || null,
        trends: (d && d.trends) || {},
        cite: (d && d.cite) || {},
        citeRaw: cite || null,
        qa: qa || null,
        ai: ai || null,
        sourceTag: '站内快照 data/*.js（采集于 2026-12-11）'
      };
    });
  };

  /* 服务端实时返回的 payload 归一化为同一结构 */
  AG.fromLive = function (p) {
    var t = p.task || {};
    return {
      mode: 'live',
      task: {
        id: t.taskId || t.id || p.taskId, brand: t.brandName || t.brand || '', name: t.projectName || t.name || '',
        cat: t.categoryName || t.cat || '', status: t.status || '', statusLabel: t.statusLabel || '',
        platforms: t.platforms || [], created: t.createdAt || t.created || '',
        s: t.s || (t.monitorStartAt ? String(t.monitorStartAt).slice(0, 10) : ''),
        e: t.e || (t.monitorEndAt ? String(t.monitorEndAt).slice(0, 10) : ''),
        /* 服务端已按原站 core 口径算好的聚合值，缺省时证据层会自动跳过 */
        vis: t.vis, visPop: t.visPop, rank: t.rank, top1: t.top1, top3: t.top3,
        qn: t.qn, hit: t.hit, blank: t.blank, cons: t.cons,
        selfRank: t.selfRank, gap: t.gap, ncomp: t.ncomp
      },
      detail: p.detail || null,
      questions: p.questions || t.questions || [],
      platStats: p.platStats || [],
      comp: p.comp || [],
      compTrends: p.compTrends || null,
      trends: p.trends || {},
      cite: p.cite || {},
      citeRaw: null,
      qa: p.qa || null,
      ai: p.ai || null,
      sourceTag: '原站接口实时（' + (p.collectedAt || '') + '）'
    };
  };

  /* ================= 3. 证据链 ================= */
  function FactBook() {
    this.list = [];
    this.n = 0;
  }
  FactBook.prototype.add = function (o) {
    this.n += 1;
    var id = 'E' + ('0' + this.n).slice(-2);
    var f = {
      id: id, label: o.label, value: o.value, num: o.num, nums: o.nums || [],
      src: o.src, scope: o.scope || '', kind: o.kind || 'metric', note: o.note || ''
    };
    if (f.num != null && !f.nums.length) {
      var u = o.unit;
      if (u === '%') f.nums = [{ v: f.num * 100, k: 'pct' }];
      else if (u === 'pp') f.nums = [{ v: f.num, k: 'pp' }];
      else if (u === 'rank') f.nums = [{ v: f.num, k: 'rank' }];
      else f.nums = [{ v: f.num, k: 'num' }];
    }
    this.list.push(f);
    return f;
  };

  /* 时间切片：按 days/range 截取趋势 */
  AG.window = function (N, f) {
    var env = AG.env;
    var base = dataDate((env && env.tasks) || []) || (N.task.e || '');
    var ts = N.task.s || '', te = N.task.e || '';
    function clip(w) {
      if (!w) return null;
      var f2 = w.f, t2 = w.t;
      if (ts && f2 < ts) f2 = ts;
      if (te && t2 > te) t2 = te;
      if (f2 > t2) return null;
      return { f: f2, t: t2, d: daysBetween(f2, t2), clipped: (f2 !== w.f || t2 !== w.t) };
    }
    if (f && f.range && f.range.f && f.range.t) return clip({ f: f.range.f, t: f.range.t });
    if (f && f.days) {
      if (f.days === 0) return null;
      var from = addDays(base, -(Math.max(1, f.days) - 1));
      return clip({ f: from, t: base });
    }
    return null;
  };

  /* 平台切片：用户说了「只看豆包」时，能从问答格子里算出来的指标就在选中平台上重算。
     趋势 / 平均排名 / 竞品没有分平台数据，仍按全平台口径，并在证据 scope 里写明。 */
  function platSlice(N, sel) {
    var qs = (N.questions || []).filter(function (q) { return (q.p || []).length; });
    if (!qs.length || !sel.length) return null;
    var cells = [], perPlat = {}, hitQ = 0, blankQ = 0;
    qs.forEach(function (q) {
      var vs = [];
      (q.p || []).forEach(function (c) {
        if (sel.indexOf(c.c) < 0) return;
        var v = c.vis == null ? 0 : c.vis;
        cells.push(c); vs.push(v);
        (perPlat[c.c] = perPlat[c.c] || []).push(v);
      });
      if (!vs.length) return;
      if (vs.some(function (v) { return v > 0; })) hitQ++; else blankQ++;
    });
    if (!cells.length) return null;
    var num = function (k) {
      var v = cells.map(function (c) { return c[k]; }).filter(function (x) { return typeof x === 'number'; });
      return v.length ? mean(v) : null;
    };
    var avgs = Object.keys(perPlat).map(function (k) { return mean(perPlat[k]); }).filter(function (v) { return v != null; });
    var cons = null;
    if (avgs.length > 1) {
      var m = mean(avgs);
      var sd = Math.sqrt(avgs.reduce(function (a, v) { return a + (v - m) * (v - m); }, 0) / avgs.length);
      cons = Math.max(0, Math.min(100, 100 - 2.2 * sd * 100));
    }
    var qnAll = (N.questions || []).length || qs.length;
    return {
      vis: mean(cells.map(function (c) { return c.vis == null ? 0 : c.vis; })),
      top1: num('top1'), top3: num('top3'),
      hit: qnAll ? hitQ / qnAll : null, blank: blankQ, qn: qnAll,
      cons: cons, cells: cells.length, avgs: avgs
    };
  }

  AG.evidence = function (N, filters) {
    var env = AG.env || {};
    var t = N.task || {};
    var win = AG.window(N, filters);
    var b = new FactBook();
    var srcCore = N.mode === 'live' ? '原站 tasks 接口' : 'data/core.js';
    var srcDet = N.mode === 'live' ? '原站 question-details / aiVisibility' : 'data/detail.js';
    var srcCite = N.mode === 'live' ? '原站 citationRate / citationPlatformLevel' : 'data/cite.js';
    var srcQA = N.mode === 'live' ? '原站 question-details' : 'data/qa.js';
    var srcAI = N.mode === 'live' ? '原站 AI 洞察章节' : 'data/ai.js';
    var scope = (t.s || '') && (t.e || '') ? t.s + ' ~ ' + t.e : '';

    /* 平台切片：选中部分平台时，可见度类指标在这些平台上重算（有分平台数据的才切） */
    var platsAll = t.platforms || [];
    var platSel = ((filters && filters.platforms) || []).filter(function (p) { return platsAll.indexOf(p) >= 0; });
    var isSub = platSel.length > 0 && platSel.length < platsAll.length;
    var sub = isSub ? platSlice(N, platSel) : null;
    var scopePlat = isSub ? (scope ? scope + '｜平台：' + platSel.join('、') : '平台：' + platSel.join('、')) : scope;

    /* --- 概况 --- */
    b.add({ label: '项目名称', value: t.name || '—', src: srcCore, scope: scope, kind: 'meta' });
    b.add({ label: '品牌 / 品类', value: (t.brand || '—') + ' / ' + (t.cat || '—'), src: srcCore, scope: scope, kind: 'meta' });
    b.add({ label: '监测状态', value: t.statusLabel || t.status || '—', src: srcCore, scope: scope, kind: 'meta' });
    b.add({ label: '监测 AI 平台', value: (t.platforms || []).join('、') || '—', src: srcCore, scope: scope, kind: 'meta' });
    b.add({ label: '监测窗口', value: scope || '原站未返回', src: srcCore, scope: scope, kind: 'meta' });
    if (N.detail && N.detail.website) b.add({ label: '官网', value: N.detail.website, src: srcDet, scope: scope, kind: 'meta' });
    if (N.detail && (N.detail.products || []).length) b.add({ label: '主推产品', value: N.detail.products.join('、'), src: srcDet, scope: scope, kind: 'meta' });

    /* --- 核心指标（默认取 core 的聚合值，和全站口径一致；选中平台时按格子重算） --- */
    var vis = t.vis, rank = t.rank, top1 = t.top1, top3 = t.top3, hit = t.hit, qn = t.qn, blank = t.blank, cons = t.cons;
    if (sub) {
      if (sub.vis != null) vis = sub.vis;
      if (sub.top1 != null) top1 = sub.top1;
      if (sub.top3 != null) top3 = sub.top3;
      if (sub.hit != null) hit = sub.hit;
      if (sub.blank != null) blank = sub.blank;
      /* 只选 1 个平台时「跨平台一致性」没有意义，不能沿用全平台的 76 分 */
      cons = platSel.length > 1 ? sub.cons : null;
      b.add({
        label: '分析口径', value: '平台切片：' + platSel.join('、') + '（' + sub.cells + ' 个问答格子）',
        src: '用户筛选条件 + ' + srcDet, scope: scopePlat, kind: 'meta',
        note: '可见度 / 提及率 / 命中率 / 一致性按选中平台重算；趋势、平均排名、竞品得分没有分平台数据，仍为全平台口径'
      });
      /* 切片口径下也保留全平台值：模型做对比时要引用得到，不能算编数 */
      if (t.vis != null) b.add({
        label: '全平台可见度（对照）', value: pct(t.vis), num: t.vis, unit: '%',
        src: srcCore, scope: scope, note: '未切片口径，用于和选中平台对比'
      });
    }
    if (vis != null) {
      b.add({
        label: 'AI 可见度', value: pct(vis), num: vis, unit: '%',
        src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat, kind: 'metric',
        note: isSub ? '在「' + platSel.join('、') + '」上，' + sub.qn + ' 个提问被 AI 提及的平均比例' : '品牌在全部提问与平台组合中被 AI 提及的比例'
      });
    }
    if (top1 != null) b.add({ label: '首位提及率', value: pct(top1), num: top1, unit: '%', src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat });
    if (top3 != null) b.add({ label: 'Top3 提及率', value: pct(top3), num: top3, unit: '%', src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat });
    /* rank=0 是原站「未进榜」的表示，不能说成「第 0 位」 */
    if (rank != null && rank > 0) b.add({ label: '平均排名', value: '第 ' + rankTxt(rank) + ' 位', num: rank, unit: 'rank', src: srcCore, scope: scope });
    else if (rank === 0) b.add({ label: '平均排名', value: '未进榜（区间内没有被提及的排名）', src: srcCore, scope: scope, kind: 'meta' });
    if (hit != null) b.add({ label: '问题命中率', value: pct(hit, 1), num: hit, unit: '%', src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat });
    if (qn != null) b.add({ label: '监控问题数', value: qn + ' 个', num: qn, unit: 'num', src: srcCore, scope: scope });
    if (blank != null) b.add({ label: isSub ? '零可见问题（选中平台）' : '全平台零可见问题', value: blank + ' 个', num: blank, unit: 'num', src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat });
    /* 规则引擎会报「零可见占比」，这里同步落一条，保证报告里的百分数可回溯 */
    if (blank != null && qn) {
      b.add({
        label: '零可见问题占比', value: pct(blank / qn, 1) + '（' + blank + ' / ' + qn + '）', num: blank / qn, unit: '%',
        src: '由「' + (isSub ? '零可见问题（选中平台）' : '全平台零可见问题') + '」÷「监控问题数」得出', scope: scopePlat
      });
    }
    if (t.health != null) b.add({ label: '健康分（全平台）', value: fix(t.health, 0) + '/100', num: t.health, unit: 'num', src: srcCore, scope: scope });
    /* 命中率为 0 时各平台都是 0，一致性算出来是 100 分，容易被误读成「表现稳定」 */
    if (cons != null && hit !== 0) b.add({ label: '跨平台一致性', value: fix(cons, 0) + '/100', num: cons, unit: 'num', src: isSub ? srcDet + '（按选中平台重算）' : srcCore, scope: scopePlat });
    else if (isSub && platSel.length === 1) b.add({ label: '跨平台一致性', value: '不适用（只选了 1 个平台，无可比对象）', src: srcDet, scope: scopePlat, kind: 'meta' });
    else if (cons != null) b.add({ label: '跨平台一致性', value: '不适用（区间内没有任何可见度样本）', src: srcCore, scope: scope, kind: 'meta' });

    /* --- 品类基准（同品类有数据的项目） --- */
    var tasks = (AG.env && AG.env.tasks) || [];
    var peers = tasks.filter(function (x) { return x.id !== t.id && x.cat === t.cat && x.vis != null; });
    var peerAvg = mean(peers.map(function (x) { return x.vis; }));
    if (peers.length === 0) {
      b.add({
        label: '同品类可比项目',
        value: '站内 288 个项目中该品类无可比样本，不做品类均值比较',
        src: 'data/core.js（站内快照 288 个项目聚合）', scope: scope, kind: 'meta'
      });
    }
    /* 品类均值是全平台口径（站内其它项目没有分平台数据），切片模式下拿它跟单平台值比是错的，
       所以只保留数值供参考，不做「高/低于均值」的判定，规则引擎也不会因此报异常 */
    if (isSub && peerAvg != null) {
      peerAvg = null;
      b.add({
        label: '同品类均值（全平台口径，未切片）', value: '本次为平台切片，品类均值按全平台统计，不做直接对比',
        src: 'data/core.js（站内快照 288 个项目聚合）', scope: scope, kind: 'meta'
      });
    }
    if (peerAvg != null) {
      b.add({
        label: '同品类均值（' + (peers.length) + ' 个项目）', value: pct(peerAvg), num: peerAvg, unit: '%',
        src: 'data/core.js（站内快照 288 个项目聚合）', scope: scope
      });
      if (vis != null) {
        var diff = vis - peerAvg;
        b.add({
          label: vis >= peerAvg ? '高于品类均值' : '低于品类均值',
          value: Math.abs(diff * 100).toFixed(2) + 'pp', num: Math.abs(diff) * 100, unit: 'pp',
          src: '由 E' + ('0' + (b.n - 1)).slice(-2) + ' 与可见度相减得出', scope: scope
        });
      }
    }

    /* --- 平台分解 --- */
    var ps = (N.platStats || []).filter(function (x) { return x.avg != null && (!isSub || platSel.indexOf(x.p) >= 0); });
    ps.forEach(function (p) {
      b.add({ label: '平台可见度 · ' + p.p, value: pct(p.avg) + '（' + (p.n || 0) + ' 条）', num: p.avg, unit: '%', src: srcDet, scope: scope });
    });
    var psVals = ps.map(function (x) { return x.avg; });
    if (psVals.length > 1) {
      var mx = Math.max.apply(null, psVals), mn = Math.min.apply(null, psVals);
      b.add({
        label: '平台极差（最高−最低）',
        value: ((mx - mn) * 100).toFixed(2) + 'pp（最高 ' + (mx * 100).toFixed(2) + '% / 最低 ' + (mn * 100).toFixed(2) + '%）',
        num: (mx - mn) * 100, unit: 'pp', src: srcDet, scope: scope
      });
    }

    /* --- 趋势（按所选时间长度截取后重算） --- */
    var trAll = N.trends || {};
    var visPts = trAll.vis || [];
    var winApplied = null;
    if (win) {
      visPts = sliceTrend(visPts, win);
      winApplied = win;
    }
    var valid = visPts.filter(function (p) { return p.v != null; });
    var slope = slopeOf(valid);
    var vol = pstdev(valid);
    if (valid.length) {
      var first = valid[0], last = valid[valid.length - 1];
      b.add({ label: '趋势区间首值', value: pct(first.v) + '（' + first.d + '）', num: first.v, unit: '%', src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope });
      b.add({ label: '趋势区间末值', value: pct(last.v) + '（' + last.d + '）', num: last.v, unit: '%', src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope });
      b.add({ label: '区间变化', value: pp(last.v - first.v) + '（' + (valid.length) + ' 个采样日）', num: Math.abs(last.v - first.v) * 100, unit: 'pp', src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope });
      var mx2 = Math.max.apply(null, valid.map(function (p) { return p.v; }));
      var mn2 = Math.min.apply(null, valid.map(function (p) { return p.v; }));
      b.add({
        label: '区间最高 / 最低', value: pct(mx2) + ' / ' + pct(mn2), num: (mx2 - mn2) * 100, unit: 'pp',
        /* 三个数都登记：报告里引用「最高 70.00%」「最低 59.33%」时不能被当成编数 */
        nums: [{ v: mx2 * 100, k: 'pct' }, { v: mn2 * 100, k: 'pct' }, { v: (mx2 - mn2) * 100, k: 'pp' }],
        src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope
      });
    }
    if (slope != null) {
      var dir = trendDirOf(slope);
      b.add({
        label: '可见度趋势', value: dir.txt + '（斜率 ' + (slope * 100).toFixed(2) + 'pp/日）', num: Math.abs(slope * 100), unit: 'pp',
        src: srcDet + '（最小二乘，' + valid.length + ' 个有效点）', scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope
      });
    }
    if (vol != null) {
      b.add({ label: '波动率（总体标准差）', value: (vol * 100).toFixed(2) + 'pp', num: vol * 100, unit: 'pp', src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope });
    }
    /* 采样缺口 */
    var gapDays = visPts.filter(function (p) { return p.v == null; }).length;
    if (visPts.length) {
      b.add({
        label: '采样覆盖', value: valid.length + ' / ' + visPts.length + ' 天有样本' + (gapDays ? '，' + gapDays + ' 天为 0 回答' : ''),
        num: gapDays, unit: 'num', src: srcDet, scope: winApplied ? winApplied.f + ' ~ ' + winApplied.t : scope,
        note: 'answerCnt=0 的日期按「无数据」处理，不参与斜率与波动率'
      });
    }

    /* --- 竞品 --- */
    var comp = (N.comp || []).slice();
    if (comp.length) {
      var self = comp.filter(function (c) { return c.self; })[0];
      var others = comp.filter(function (c) { return !c.self; }).sort(function (a, b2) { return (b2.score || 0) - (a.score || 0); });
      if (self) b.add({
        label: '本品竞品得分', value: fix(self.score * 100, 2) + '（第 ' + (self.rank || '—') + ' 位）',
        num: self.score * 100, unit: 'num',
        nums: self.rank ? [{ v: self.score * 100, k: 'num' }, { v: self.rank, k: 'rank' }] : null,
        src: srcDet, scope: scope
      });
      others.slice(0, 3).forEach(function (c, i) {
        var dl = self ? (c.score - self.score) * 100 : null;
        /* 竞品名次也登记成 rank 类型，报告写「第 2 位」时不会被判成编数 */
        var ns = [{ v: c.score * 100, k: 'num' }];
        if (c.rank) ns.push({ v: c.rank, k: 'rank' });
        if (dl != null && dl > 0) ns.push({ v: dl, k: 'num' });
        b.add({
          label: '竞品 ' + (i + 1) + ' · ' + c.brand,
          value: fix(c.score * 100, 2) + '（第 ' + (c.rank || '—') + ' 位）' + (dl != null && dl > 0 ? '，领先本品 ' + fix(dl, 2) : ''),
          num: c.score * 100, unit: 'num',
          nums: ns,
          src: srcDet, scope: scope
        });
      });
      /* 规则引擎会报「领先/落后头名竞品 N 分」，同样落一条可回溯的差值 */
      if (self && others[0]) {
        var lead0 = others[0];
        var gsc = (self.score - lead0.score) * 100;
        b.add({
          label: (gsc >= 0 ? '领先' : '落后') + '头名竞品',
          value: Math.abs(gsc).toFixed(2) + ' 分（本品 ' + fix(self.score * 100, 2) + ' / ' + lead0.brand + ' ' + fix(lead0.score * 100, 2) + '）',
          num: Math.abs(gsc), unit: 'num', src: '由「本品竞品得分」与「竞品 1 · ' + lead0.brand + '」相减得出', scope: scope
        });
      }
    }

    /* --- 引用 --- */
    var cite = N.cite || {};
    if ((cite.rate || []).length) {
      var r0 = cite.rate[0];
      b.add({ label: '第一信源', value: r0.name + ' ' + pct(r0.pct, 1), num: r0.pct, unit: '%', src: srcCite, scope: scope });
    }
    (cite.level || []).slice(0, 2).forEach(function (l) {
      b.add({ label: '信源分层 · ' + l.name, value: pct(l.pct, 1), num: l.pct, unit: '%', src: srcCite, scope: scope });
    });
    var topC = (cite.top || [])[0];
    if (topC) b.add({ label: '被引最多内容', value: topC.title.slice(0, 40) + '（' + topC.n + ' 次）', num: topC.n, unit: 'num', src: srcCite, scope: scope });
    if (N.citeRaw && N.citeRaw.t1) {
      b.add({ label: '引用条数 / 文章数', value: (N.citeRaw.t1.cs || 0) + ' 条 / ' + (N.citeRaw.t1.n || 0) + ' 篇', num: N.citeRaw.t1.cs || 0, unit: 'num', src: srcCite, scope: scope });
    }

    /* --- 问答 --- */
    if (N.qa && N.qa.cells != null) {
      /* 快照里 cells 是「[问题序号, 平台, 可见度, top1, top3]」的行数组，实时链路给的是条数 */
      var cellN = isSub && sub ? sub.cells : (Array.isArray(N.qa.cells) ? N.qa.cells.length : N.qa.cells);
      b.add({ label: isSub ? '问答格子（问题×选中平台）' : '问答格子（问题×平台）', value: cellN + ' 个', num: cellN, unit: 'num', src: srcQA, scope: scopePlat });
    } else if (isSub && sub) {
      b.add({ label: '问答格子（问题×选中平台）', value: sub.cells + ' 个', num: sub.cells, unit: 'num', src: srcDet, scope: scopePlat });
    }
    if (N.qa && (N.qa.ans || []).length) {
      b.add({ label: '已留存回答原文', value: N.qa.ans.length + ' 条', num: N.qa.ans.length, unit: 'num', src: srcQA, scope: scope });
    }

    /* --- AI 画像 --- */
    if (N.ai && (N.ai.p || []).length) {
      b.add({ label: 'AI 认知画像', value: '覆盖 ' + N.ai.p.length + ' 个平台，采集于 ' + (N.ai.d || '—'), num: N.ai.p.length, unit: 'num', src: srcAI, scope: scope });
    }

    /* --- 问题级极值（用于定位原因） --- */
    var qs = (N.questions || []).filter(function (q) { return (q.p || []).length; });
    if (qs.length) {
      var scored = qs.map(function (q) {
        var arr = q.p.filter(function (x) { return !isSub || platSel.indexOf(x.c) >= 0; })
          .map(function (x) { return x.vis == null ? 0 : x.vis; });
        return { q: q.q, dim: q.dim, v: arr.length ? arr.reduce(function (a, c) { return a + c; }, 0) / arr.length : 0 };
      }).sort(function (a, c) { return a.v - c.v; });
      b.add({ label: '最弱问题', value: scored[0].q.slice(0, 36) + '（可见度 ' + pct(scored[0].v, 1) + '）', num: scored[0].v, unit: '%', src: srcDet, scope: scopePlat });
      b.add({ label: '最强问题', value: scored[scored.length - 1].q.slice(0, 36) + '（可见度 ' + pct(scored[scored.length - 1].v, 1) + '）', num: scored[scored.length - 1].v, unit: '%', src: srcDet, scope: scopePlat });
    }

    var byLabel = {};
    b.list.forEach(function (f) { byLabel[f.label] = f.id; });
    var idOf = function (re) {
      var ks = Object.keys(byLabel);
      for (var i = 0; i < ks.length; i++) if (re.test(ks[i])) return byLabel[ks[i]];
      return '';
    };

    return {
      N: N,
      facts: b.list,
      byLabel: byLabel,
      idOf: idOf,
      win: winApplied,
      meta: {
        taskId: t.id, brand: t.brand, name: t.name, cat: t.cat,
        window: scope, mode: N.mode, sourceTag: N.sourceTag,
        platforms: t.platforms || [], filters: filters || {},
        generatedAt: new Date().toISOString()
      },
      derived: {
        vis: vis, rank: rank, top1: top1, top3: top3, hit: hit, qn: qn, blank: blank,
        slope: slope, vol: vol, peerAvg: peerAvg, psVals: psVals, comp: comp,
        platSel: platSel, platCells: sub ? sub.cells : null
      }
    };
  };

  /* ================= 4. 规则异常（不经过模型，确定性） ================= */
  AG.anomalies = function (E) {
    var d = E.derived, out = [];
    var vis = d.vis, peer = d.peerAvg;
    var id = function (re) { return E.idOf ? E.idOf(re) : ''; };
    var ID_VIS = id(/^AI 可见度$/), ID_PEER = id(/同品类均值/), ID_TREND = id(/可见度趋势$/),
      ID_VOL = id(/波动率/), ID_GAP = id(/平台极差/), ID_BLANK = id(/零可见问题(（选中平台）)?$/),
      ID_SELF = id(/本品竞品得分/), ID_C1 = id(/竞品 1/), ID_C2 = id(/竞品 2/);
    var PLAT = (E.derived.platSel || []).join('、');

    if (vis != null && peer != null) {
      var diff = (peer - vis) * 100;
      if (diff >= 5) {
        out.push({ level: diff >= 12 ? 'high' : 'mid', key: 'visibility',
          text: 'AI 可见度 ' + pct(vis) + '，低于同品类均值 ' + pct(peer) + ' 约 ' + diff.toFixed(2) + 'pp',
          ev: [ID_VIS, ID_PEER].filter(Boolean) });
      } else if (diff <= -5) {
        out.push({ level: 'info', key: 'visibility',
          text: 'AI 可见度 ' + pct(vis) + '，高于同品类均值 ' + pct(peer) + ' 约 ' + (-diff).toFixed(2) + 'pp',
          ev: [ID_VIS, ID_PEER].filter(Boolean) });
      }
    }
    if (d.slope != null) {
      var sp = d.slope * 100;
      if (sp <= -0.15) out.push({ level: sp <= -0.4 ? 'high' : 'mid', key: 'trend',
        text: '可见度趋势下滑：斜率 ' + sp.toFixed(2) + 'pp/日', ev: [ID_TREND].filter(Boolean) });
      else if (sp >= 0.15) out.push({ level: 'info', key: 'trend',
        text: '可见度趋势上升：斜率 ' + sp.toFixed(2) + 'pp/日', ev: [ID_TREND].filter(Boolean) });
    }
    if (d.psVals && d.psVals.length > 1) {
      var gap = (Math.max.apply(null, d.psVals) - Math.min.apply(null, d.psVals)) * 100;
      if (gap >= 25) out.push({ level: gap >= 40 ? 'high' : 'mid', key: 'platform',
        text: '跨平台表现分化：最高与最低相差 ' + gap.toFixed(2) + 'pp', ev: [ID_GAP].filter(Boolean) });
    }
    if (d.blank != null && d.qn) {
      var rate = d.blank / d.qn;
      if (rate >= 0.4) out.push({ level: rate >= 0.7 ? 'high' : 'mid', key: 'blank',
        text: (PLAT ? '选中平台（' + PLAT + '）零可见问题 ' : '全平台零可见问题 ') + d.blank + ' / ' + d.qn + ' 个（' + pct(rate, 1) + '），存在系统性失声',
        ev: [ID_BLANK].filter(Boolean) });
    }
    if (d.comp && d.comp.length) {
      var self = d.comp.filter(function (c) { return c.self; })[0];
      var others = d.comp.filter(function (c) { return !c.self; }).sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
      var lead = others[0];
      if (self && lead && lead.score > self.score + 0.1) {
        out.push({ level: (lead.score - self.score) >= 0.2 ? 'high' : 'mid', key: 'comp',
          text: '竞品「' + lead.brand + '」领先本品 ' + ((lead.score - self.score) * 100).toFixed(2) + ' 分',
          ev: [ID_SELF, ID_C1].filter(Boolean) });
      }
      if (self && lead && self.score > lead.score + 0.2) {
        out.push({ level: 'info', key: 'comp',
          text: '本品领先头名竞品「' + lead.brand + '」' + ((self.score - lead.score) * 100).toFixed(2) + ' 分',
          ev: [ID_SELF, ID_C1].filter(Boolean) });
      }
    }
    if (!out.length) out.push({ level: 'info', key: 'none',
      text: '未触发规则阈值：可见度、趋势、平台分化、零可见占比均未越过告警线', ev: [] });
    return out;
  };

  /* ================= 5. 数字校验 ================= */
  function tokens(text) {
    var out = [], m;
    var rePct = /(-?\d+(?:\.\d+)?)\s*%/g;
    while ((m = rePct.exec(text))) out.push({ raw: m[0], v: +m[1], k: 'pct' });
    var rePP = /(-?\d+(?:\.\d+)?)\s*pp/gi;
    while ((m = rePP.exec(text))) out.push({ raw: m[0], v: Math.abs(+m[1]), k: 'pp' });
    var reRank = /第\s*(\d+(?:\.\d+)?)\s*(?:位|名)/g;
    while ((m = reRank.exec(text))) out.push({ raw: m[0], v: +m[1], k: 'rank' });
    /* 带小数但不带单位的数字（得分、差值等），年份/日期不参与 */
    var reDec = /(?<![\d.-])(\d+\.\d{1,2})(?![\d%])/g;
    while ((m = reDec.exec(text))) out.push({ raw: m[0], v: +m[1], k: 'num' });
    return out;
  }

  AG.validate = function (report, E) {
    var allowed = { pct: [], pp: [], rank: [], num: [] };
    E.facts.forEach(function (f) {
      (f.nums || []).forEach(function (n) {
        var k = n.k === '%' ? 'pct' : n.k;
        if (!allowed[k]) allowed[k] = [];
        allowed[k].push(n.v);
      });
      if (f.num != null) allowed.num.push(f.num);
    });

    var text = AG.reportText(report);
    var issues = [];
    tokens(text).forEach(function (tk) {
      var pool = allowed[tk.k] || [];
      var ok = pool.some(function (v) { return Math.abs(v - tk.v) <= 0.06; });
      if (!ok) issues.push({ type: 'number', token: tk.raw, kind: tk.k, msg: '「' + tk.raw + '」在证据表中找不到对应数值' });
    });

    /* 证据编号引用校验 */
    var ids = {};
    E.facts.forEach(function (f) { ids[f.id] = f; });
    var cited = AG.citations(report);
    var badIds = cited.filter(function (id) { return !ids[id]; });
    if (badIds.length) issues.push({ type: 'evidence', token: badIds.join('、'), msg: '引用了不存在的证据编号：' + badIds.join('、') });

    var noCite = [];
    (report.risks || []).forEach(function (r, i) {
      if (!(r.evidence || []).length) noCite.push('风险点 ' + (i + 1) + '「' + String(r.title || '').slice(0, 16) + '」');
    });
    (report.causes || []).forEach(function (r, i) {
      if (!(r.evidence || []).length) noCite.push('原因研判 ' + (i + 1));
    });
    if (noCite.length) issues.push({ type: 'nocite', token: noCite.join('；'), msg: '以下结论没有标注依据：' + noCite.join('；') });

    return {
      ok: !issues.some(function (x) { return x.type !== 'number' || true; }),
      issues: issues,
      cited: cited,
      count: { facts: E.facts.length, cited: cited.length, badNumbers: issues.filter(function (x) { return x.type === 'number'; }).length }
    };
  };

  AG.citations = function (report) {
    var text = AG.reportText(report);
    var m = text.match(/E\d{2}/g) || [];
    var explicit = [];
    (function walk(x) {
      if (x == null) return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (typeof x !== 'object') return;
      Object.keys(x).forEach(function (k) {
        if (k === 'evidence' || k === 'ev') {
          (x[k] || []).forEach(function (v) { if (typeof v === 'string') explicit.push(v); });
        } else walk(x[k]);
      });
    })(report);
    var all = m.concat(explicit);
    return all.filter(function (v, i) { return all.indexOf(v) === i; });
  };

  AG.reportText = function (r) {
    if (!r) return '';
    var buf = [];
    function walk(x) {
      if (x == null) return;
      if (typeof x === 'string') { buf.push(x); return; }
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (typeof x === 'object') {
        Object.keys(x).forEach(function (k) {
          if (k === 'evidence' || k === 'ev') return;
          walk(x[k]);
        });
      }
    }
    walk({ overview: r.overview, metrics: r.metrics, trend: r.trend, risks: r.risks, causes: r.causes, actions: r.actions });
    return buf.join(' ');
  };

  /* ================= 6. Markdown ================= */
  AG.markdown = function (r, E, digest, vres) {
    var m = E.meta || {};
    var L = [];
    L.push('# 「' + (m.brand || '') + '」品牌 AI 分析报告\n');
    L.push('> 项目：' + (m.name || '—') + ' ｜ 品类：' + (m.cat || '—') +
      ' ｜ 监测窗口：' + (m.window || '—') + '\n');
    L.push('> 数据来源：' + (m.sourceTag || '—') + ' ｜ 生成时间：' + new Date().toLocaleString('zh-CN') + '\n');

    L.push('\n## 一、品牌概况\n');
    L.push(r.overview || '—');

    L.push('\n## 二、关键指标\n');
    L.push('| 指标 | 数值 | 依据 |');
    L.push('| --- | --- | --- |');
    (r.metrics || []).forEach(function (x) {
      L.push('| ' + (x.label || '') + ' | ' + (x.value || '') + ' | ' + ((x.evidence || []).join(' ') || '未标注') + ' |');
    });

    L.push('\n## 三、趋势变化\n');
    L.push((r.trend && r.trend.summary) || '—');
    if (r.trend && (r.trend.evidence || []).length) L.push('\n依据：' + r.trend.evidence.join(' '));

    L.push('\n## 四、异常与风险点\n');
    (r.risks || []).forEach(function (x, i) {
      L.push((i + 1) + '. **' + (x.title || '') + '**（' + (x.severity || 'mid') + '）—— ' + (x.detail || '') + ' ' + ((x.evidence || []).join(' ') || '[未标注依据]'));
    });

    L.push('\n## 五、原因研判\n');
    (r.causes || []).forEach(function (x, i) {
      L.push((i + 1) + '. ' + (x.point || '') + '\n   - 依据：' + (x.basis || '—') + ' ' + ((x.evidence || []).join(' ') || '[未标注依据]'));
    });

    L.push('\n## 六、改进建议\n');
    (r.actions || []).forEach(function (x, i) {
      L.push((i + 1) + '. **' + (x.action || '') + '**（' + (x.owner || '—') + ' / ' + (x.horizon || '—') + '）—— ' + (x.why || '') + ' ' + ((x.evidence || []).join(' ')));
    });

    L.push('\n## 附：数据来源与证据表\n');
    L.push('| 编号 | 事实 | 数值 | 来源 | 口径 |');
    L.push('| --- | --- | --- | --- | --- |');
    E.facts.forEach(function (f) {
      L.push('| ' + f.id + ' | ' + f.label + ' | ' + String(f.value).replace(/\|/g, '/') + ' | ' + f.src + ' | ' + (f.scope || '—') + ' |');
    });

    if (digest) {
      L.push('\n### 摘要阶段记录\n');
      L.push('> ' + String(digest.digest || '').replace(/\n/g, ' '));
    }
    if (vres) {
      L.push('\n### 校验结果\n');
      L.push(vres.issues.length ? vres.issues.map(function (x) { return '- ' + x.msg; }).join('\n') : '- 全部数字与依据通过校验');
    }
    return L.join('\n');
  };

  root.AG = AG;
  if (typeof module !== 'undefined' && module.exports) module.exports = AG;
})(typeof window !== 'undefined' ? window : global);
