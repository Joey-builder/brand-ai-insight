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
      opt: p.opt || null,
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
      /* 快照来自 data/qa.js；实时链路来自原站 answers 接口（含每条回答的 citationContents 引用明细） */
      var srcAns = N.mode === 'live' ? '原站 answers 接口' : 'data/qa.js';
      var ansRows = N.qa.ans;
      var ansCiN = 0, ansCited = 0;
      ansRows.forEach(function (a) { var c = (a.ci || []).length; ansCiN += c; if (c) ansCited += 1; });
      b.add({ label: '已留存回答原文', value: ansRows.length + ' 条', num: ansRows.length, unit: 'num', src: srcAns, scope: scope });
      if (ansCiN) b.add({ label: '逐条引用明细', value: ansCited + ' 条回答 / ' + ansCiN + ' 处引用', num: ansCiN, unit: 'num', src: srcAns, scope: scope });
      if (N.qa.ansMeta && N.qa.ansMeta.total > ansRows.length) {
        b.add({ label: '回答原文取数上限', value: '窗口内共 ' + N.qa.ansMeta.total + ' 条，已取 ' + ansRows.length + ' 条（' + (N.qa.ansMeta.pagesFetched || 0) + '/' + (N.qa.ansMeta.totalPages || 0) + ' 页）', num: ansRows.length, unit: 'num', src: srcAns, scope: scope, kind: 'meta' });
      }
    }

    /* --- 优化内容追踪（原站任务级 opt-contents） --- */
    if (N.opt && N.opt.overview) {
      var oo = N.opt.overview;
      var srcOpt = '原站 opt-contents 接口';
      b.add({ label: '已导入追踪内容', value: (oo.contentCount || 0) + ' 条', num: oo.contentCount || 0, unit: 'num', src: srcOpt, scope: scope, note: '原站「优化内容追踪」页签：该任务导入内容的引用统计' });
      if (oo.totalCiteCnt != null) b.add({ label: '追踪内容总引用', value: oo.totalCiteCnt + ' 次', num: oo.totalCiteCnt, unit: 'num', src: srcOpt, scope: scope });
      if (oo.todayCiteCnt != null) b.add({ label: '追踪内容昨日引用', value: oo.todayCiteCnt + ' 次', num: oo.todayCiteCnt, unit: 'num', src: srcOpt, scope: scope });
      if (N.opt.metrics && (N.opt.metrics.dailyTrend || []).length) {
        var oSum = N.opt.metrics.dailyTrend.reduce(function (a, x) { return a + (x.citeCnt || 0); }, 0);
        b.add({ label: '追踪内容窗口内引用', value: oSum + ' 次', num: oSum, unit: 'num', src: srcOpt, scope: scope });
      }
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

  /* ================= 4.5 分析过程：确定性演算 → 诊断 D / 归因 A / 假设 H / 建议 P / 缺失 =================
     把「周度加权、达标缺口、连续达标、星期效应、条件概率、信源集中度、平台分化、强弱题、交叉验证」
     逐步算出来；派生数字同时登记进证据表（E 编号续排），模型引用这些数字时校验才能放行。
     纯逻辑、不依赖 DOM：浏览器里由 view-agent 渲染，Node 测试里直接调用。 */
  function n2(v, d) { return v == null || isNaN(v) ? '—' : Number(v).toFixed(d == null ? 2 : d); }
  function sgnP(v) { return v == null || isNaN(v) ? '—' : (v > 0 ? '+' : (v < 0 ? '−' : '')) + Math.abs(v * 100).toFixed(2) + 'pp'; }
  function rDesc(r) {
    if (r == null || isNaN(r)) return '样本不足';
    var a = Math.abs(r);
    var lv = a >= 0.8 ? '强' : a >= 0.5 ? '中等' : a >= 0.3 ? '弱' : '几乎无';
    return lv + (r > 0 ? '正相关' : (r < 0 ? '负相关' : '相关'));
  }
  function pearson(x, y) {
    var xs = [], ys = [], i;
    for (i = 0; i < x.length; i++) {
      if (x[i] != null && y[i] != null && !isNaN(x[i]) && !isNaN(y[i])) { xs.push(x[i]); ys.push(y[i]); }
    }
    var n = xs.length;
    if (n < 3) return null;
    var mx = mean(xs), my = mean(ys), sxy = 0, sx = 0, sy = 0;
    for (i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sx += (xs[i] - mx) * (xs[i] - mx);
      sy += (ys[i] - my) * (ys[i] - my);
    }
    if (!sx || !sy) return null;
    var r = sxy / Math.sqrt(sx * sy);
    return { r: r, n: n, txt: rDesc(r) };
  }
  function rAbsTxt(o) { return !o ? '—' : (o.r < 0 ? '−' : '') + Math.abs(o.r).toFixed(2); }
  var WD_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  AG.process = function (N, E, opt) {
    opt = opt || {};
    var target = opt.target == null ? 0.65 : +opt.target;
    if (!(target > 0 && target < 1)) target = 0.65;
    N = N || {};
    var t = N.task || {};
    var tr = N.trends || {};
    var cite = N.cite || {};
    var win = E && E.win ? E.win : null;
    var platSel = (E && E.derived && E.derived.platSel) || [];
    var isSub = platSel.length > 0;
    var scope = win ? (win.f + ' ~ ' + win.t) : ((t.s || '') && (t.e || '') ? t.s + ' ~ ' + t.e : '');
    var scopeTag = scope + (isSub ? '｜平台切片：趋势 / 竞品 / 信源仍为全平台口径' : '');
    var srcProc = '规则引擎演算（分析过程）';
    var tgtTxt = (target * 100).toFixed(0) + '%';

    var steps = [], gaps = [], dx = [], causes = [], hyps = [], acts = [];
    var derived = { target: target, scope: scope };

    /* ---- 派生事实登记：续排在现有证据之后，id 如 E41 ---- */
    function reg(o) {
      if (!E || !E.facts) return '';
      var n = E.facts.length + 1;
      var id = n >= 100 ? 'E' + n : 'E' + ('0' + n).slice(-2);
      var f = { id: id, label: o.label, value: o.value, num: o.num, nums: o.nums || [], src: o.src || srcProc, scope: o.scope || scopeTag, kind: o.kind || 'derived', note: o.note || '' };
      if (f.num != null && !f.nums.length) {
        if (o.unit === '%') f.nums = [{ v: f.num * 100, k: 'pct' }];
        else if (o.unit === 'pp') f.nums = [{ v: f.num, k: 'pp' }];
        else if (o.unit === 'rank') f.nums = [{ v: f.num, k: 'rank' }];
        else f.nums = [{ v: f.num, k: 'num' }];
      }
      E.facts.push(f);
      if (E.byLabel) E.byLabel[f.label] = id;
      return id;
    }
    function P(v) { return { v: Math.round(v * 10000) / 100, k: 'pct' }; }
    function Nv(v) { return { v: v, k: 'num' }; }
    function regP(label, value, num, extra) {
      var o = { label: label, value: value, num: num, unit: '%' };
      if (extra) for (var k in extra) o[k] = extra[k];
      return reg(o);
    }

    reg({ label: '达标目标线', value: tgtTxt, num: target, unit: '%', note: '分析过程的达标判定线，可在设置里调整（默认 65%）' });

    /* ---- 日序列：Hits 用条数还原（answerCnt=0 的点在上游已置 null） ---- */
    function byD(arr) { var m = {}; (arr || []).forEach(function (p) { if (p && p.d) m[String(p.d).slice(0, 10)] = p; }); return m; }
    var mT3 = byD(tr.top3), mT1 = byD(tr.top1), mPos = byD(tr.pos), mRk = byD(tr.rank);
    var rawVis = (tr.vis || []).slice().sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
    if (win) rawVis = rawVis.filter(function (p) { return p.d >= win.f && p.d <= win.t; });
    var nullDays = rawVis.filter(function (p) { return p.v == null; }).length;
    var daily = [];
    rawVis.forEach(function (p) {
      if (p.v == null || p.v < 0) return;
      var n = p.n != null && p.n > 0 ? Math.round(p.n) : null;
      var hits = n ? Math.max(0, Math.min(n, Math.round(p.v * n))) : null;
      var v = n ? hits / n : p.v;
      var dd = dt(p.d);
      daily.push({
        d: p.d, n: n, hits: hits, v: v, ok: v >= target - 1e-9,
        t3: mT3[p.d] && mT3[p.d].v != null ? mT3[p.d].v : null,
        t1: mT1[p.d] && mT1[p.d].v != null ? mT1[p.d].v : null,
        pos: mPos[p.d] && mPos[p.d].v > 0 ? mPos[p.d].v : null,
        rk: mRk[p.d] && mRk[p.d].v > 0 ? mRk[p.d].v : null,
        wd: dd ? dd.getUTCDay() : null, wk: ''
      });
    });
    var dated = daily;
    var hasN = dated.some(function (x) { return x.n != null; });
    var allN = dated.length > 0 && dated.every(function (x) { return x.n != null; });
    var firstD = dated.length ? dated[0].d : '', lastD = dated.length ? dated[dated.length - 1].d : '';
    var calDays = dated.length ? (daysBetween(firstD, lastD) || dated.length) : 0;
    var sampled = dated.length > 0 && dated.length < calDays;
    derived.days = dated.length; derived.calDays = calDays; derived.sampled = sampled;

    function aggPts(pts) {
      var o = { days: pts.length, n: 0, hits: 0, ok: 0, vis: null, t3: null, t1: null, pos: null, rk: null, hi: null, lo: null };
      var ns = 0, hn = 0, t3s = 0, t3n = 0, t1s = 0, t1n = 0, ps = 0, pn = 0, rs = 0, rn = 0;
      pts.forEach(function (x) {
        if (x.n) { ns += x.n; hn += x.hits; }
        if (x.ok) o.ok += 1;
        if (o.hi == null || x.v > o.hi) o.hi = x.v;
        if (o.lo == null || x.v < o.lo) o.lo = x.v;
        if (x.t3 != null && x.n) { t3s += x.t3 * x.n; t3n += x.n; }
        if (x.t1 != null && x.n) { t1s += x.t1 * x.n; t1n += x.n; }
        if (x.pos != null) { ps += x.pos; pn += 1; }
        if (x.rk != null) { rs += x.rk; rn += 1; }
      });
      o.n = ns; o.hits = hn;
      o.vis = ns ? hn / ns : (pts.length ? mean(pts.map(function (x) { return x.v; })) : null);
      o.t3 = t3n ? t3s / t3n : null;
      o.t1 = t1n ? t1s / t1n : null;
      o.pos = pn ? ps / pn : null;
      o.rk = rn ? rs / rn : null;
      return o;
    }
    var total = aggPts(dated);
    derived.total = total;

    /* ================= 步骤 1：周度加权可见度 ================= */
    function mondayOf(d) {
      var x = dt(d);
      if (!x) return d;
      return addDays(d, -((x.getUTCDay() + 6) % 7));
    }
    var groups = [], gmap = {};
    dated.forEach(function (x) {
      var mon = mondayOf(x.d);
      var g = gmap[mon];
      if (!g) { g = gmap[mon] = { mon: mon, pts: [] }; groups.push(g); }
      g.pts.push(x);
    });
    var wi = 0;
    groups.forEach(function (g, gi) {
      g.s = g.pts[0].d; g.e = g.pts[g.pts.length - 1].d;
      g.span = daysBetween(g.s, g.e) || 1;
      g.fullCal = g.s === g.mon && g.span === 7;
      g.sub = g.pts.length > 1 ? g.s.slice(5) + '~' + g.e.slice(5) : g.s.slice(5);
      if (sampled) { g.kind = g.fullCal ? 'week' : 'part'; g.label = 'W' + (++wi) + (g.fullCal ? '' : '*'); }
      else if (gi === 0 && !g.fullCal) { g.kind = 'pre'; g.label = '前期'; }
      else if (g.fullCal) { g.kind = 'week'; g.label = 'W' + (++wi); }
      else if (g.pts.length === 1 && g.e === g.mon) { g.kind = 'tail'; g.label = 'W' + (wi + 1) + '首日'; }
      else { g.kind = 'tail'; g.label = 'W' + (wi + 1) + '段'; }
      g.agg = aggPts(g.pts);
      g.pts.forEach(function (x) { x.wk = g.label; });
    });
    var wkFacts = {};
    groups.forEach(function (g) {
      var a = g.agg;
      wkFacts[g.label] = regP('周度加权可见度 ' + g.label + '（' + g.sub + '）',
        pct(a.vis) + '，达标 ' + a.ok + '/' + a.days + ' 天', a.vis,
        { nums: [P(a.vis), Nv(a.ok), Nv(a.days)] });
    });
    var idTotal = regP('全期加权可见度', pct(total.vis) + '（' + total.days + ' 天）', total.vis);
    derived.weeks = groups.map(function (g) {
      var a = g.agg;
      return { label: g.label, sub: g.sub, s: g.s, e: g.e, kind: g.kind, days: a.days, n: a.n, hits: a.hits, vis: a.vis, ok: a.ok, t3: a.t3, t1: a.t1, pos: a.pos, rk: a.rk };
    });
    derived.totalId = idTotal;

    if (dated.length) {
      var wrows = groups.map(function (g, i) {
        var a = g.agg, prev = i > 0 ? groups[i - 1].agg : null;
        return {
          cls: g.kind === 'week' ? (a.vis >= target ? 'ok' : 'bad') : 'part',
          c: [g.label, g.sub, String(a.days),
            hasN ? (a.n ? a.hits + '/' + a.n : '—') : '—',
            pct(a.vis), a.ok + '/' + a.days,
            prev ? sgnP(a.vis - prev.vis) : '—',
            a.t3 != null ? pct(a.t3) : '—', a.t1 != null ? pct(a.t1) : '—']
        };
      });
      wrows.push({
        cls: 'sum',
        c: ['全期', (firstD.slice(5) + '~' + lastD.slice(5)), String(total.days),
          hasN ? (total.n ? total.hits + '/' + total.n : '—') : '—',
          pct(total.vis), total.ok + '/' + total.days, '—',
          total.t3 != null ? pct(total.t3) : '—', total.t1 != null ? pct(total.t1) : '—']
      });
      var fullWks = groups.filter(function (g) { return g.kind === 'week'; });
      var j1;
      if (fullWks.length) {
        var best = fullWks.reduce(function (a, b) { return b.agg.vis > a.agg.vis ? b : a; });
        var worst = fullWks.reduce(function (a, b) { return b.agg.vis < a.agg.vis ? b : a; });
        var okWk = fullWks.filter(function (g) { return g.agg.vis >= target; }).length;
        var up = null, dn = null;
        for (var gi2 = 1; gi2 < groups.length; gi2++) {
          var dv = groups[gi2].agg.vis - groups[gi2 - 1].agg.vis;
          if (!up || dv > up.dv) up = { dv: dv, a: groups[gi2 - 1].label, b: groups[gi2].label };
          if (!dn || dv < dn.dv) dn = { dv: dv, a: groups[gi2 - 1].label, b: groups[gi2].label };
        }
        j1 = (sampled ? '（趋势为抽样点，周值为该周可得采样点的加权值）' : '') +
          '全期 ' + total.days + ' 天加权可见度 ' + pct(total.vis) + '；' + fullWks.length + ' 个完整周中 ' + okWk + ' 周 ≥' + tgtTxt +
          '，最低 ' + worst.label + ' ' + pct(worst.agg.vis) + '、最高 ' + best.label + ' ' + pct(best.agg.vis) + '；' +
          (up && up.dv > 0 ? up.a + '→' + up.b + ' ' + sgnP(up.dv) + ' 为最大单周升幅' : '未出现单周上升') +
          (dn && dn.dv < 0 ? '，' + dn.a + '→' + dn.b + ' ' + sgnP(dn.dv) + ' 为最大回落' : '') + '。';
      } else {
        j1 = '区间内没有完整的周一~周日周（仅 ' + groups.length + ' 个不完整周），周度对比仅供参考；全期 ' + total.days + ' 天加权可见度 ' + pct(total.vis) + '。';
      }
      steps.push({
        k: 'weekly', no: 1, title: '周度加权可见度',
        how: '周度可见度 = Σ(当日提及条数) ÷ Σ(当日回答条数) = Σ(v×n) ÷ Σn，按自然周（周一~周日）切分；达标天数 = 当周可见度 ≥ ' + tgtTxt + ' 的天数；首尾不足 7 天的周单列为「前期 / 尾段」。' +
          (sampled ? '当前趋势为抽样点，周值仅代表该周内可得的采样日。' : ''),
        cols: ['周次', '区间', '天数', '提及/回答', '加权可见度', '达标天数', '环比', 'TOP3', '首位'],
        rows: wrows,
        chart: 'weekly',
        note: '提及条数 = round(v×n)，加权口径与周报一致；「环比」为本周加权可见度 − 上周（pp）。',
        judge: j1,
        ev: groups.map(function (g) { return wkFacts[g.label]; }).concat([idTotal]).filter(Boolean)
      });
    } else {
      steps.push({
        k: 'weekly', no: 1, title: '周度加权可见度',
        how: '周度可见度 = Σ(当日提及条数) ÷ Σ(当日回答条数)，按自然周切分。',
        cols: null, rows: null,
        judge: '所选区间没有可用的分日趋势（v 为空或未返回趋势序列），无法做周度加权、达标缺口与连续达标演算；请换用实时取数或缩短/放宽筛选区间。',
        ev: [], miss: ['分日趋势缺失']
      });
      gaps.push({ item: '分日趋势', status: '缺失', text: '所选区间没有可用分日趋势点，周度加权 / 达标缺口 / 星期效应均无法演算' });
    }

    /* ================= 步骤 2：达标结构（缺口 / 连续 / 满分 / 样本量） ================= */
    var failDays = dated.filter(function (x) { return !x.ok; });
    var gapHist = {};
    failDays.forEach(function (x) {
      var g = x.n ? Math.ceil(target * x.n - 1e-9) - x.hits : null;
      x.gap = g;
      if (g != null) gapHist[g] = (gapHist[g] || 0) + 1;
    });
    var idFail = failDays.length ? reg({ label: '未达标天数', value: failDays.length + ' / ' + dated.length + ' 天（' + pct(failDays.length / dated.length, 1) + '）', nums: [Nv(failDays.length), Nv(dated.length), P(failDays.length / dated.length)] }) : '';
    var gapKeys = Object.keys(gapHist).map(Number).sort(function (a, b) { return a - b; });
    var gapNums = [];
    gapKeys.forEach(function (k) { gapNums.push(Nv(k)); gapNums.push(Nv(gapHist[k])); });
    var idGap = gapKeys.length ? reg({ label: '未达标日缺口分布', value: gapKeys.map(function (k) { return '缺 ' + k + ' 条：' + gapHist[k] + ' 天'; }).join('；'), nums: gapNums }) : '';
    var gap1 = gapHist[1] || 0, gap2 = gapHist[2] || 0, gap3 = 0;
    gapKeys.forEach(function (k) { if (k >= 3) gap3 += gapHist[k]; });
    var typical = null;
    if (failDays.length) {
      var vc = {};
      failDays.forEach(function (x) { var k = x.v.toFixed(4); vc[k] = (vc[k] || 0) + 1; });
      var tk = Object.keys(vc).sort(function (a, b) { return vc[b] - vc[a] || (+b) - (+a); })[0];
      typical = +tk;
    }
    /* 连续达标：最长 + 当前 + 次长 */
    var runs = [], curRun = null, maxRun = 0, maxRange = '', maxStart = '';
    dated.forEach(function (x) {
      if (x.ok) { if (!curRun) { curRun = { s: x.d, e: x.d, n: 0 }; runs.push(curRun); } curRun.e = x.d; curRun.n += 1; if (curRun.n > maxRun) { maxRun = curRun.n; maxRange = curRun.s + '~' + curRun.e; maxStart = curRun.s; } }
      else curRun = null;
    });
    var tail = 0;
    for (var ti = dated.length - 1; ti >= 0 && dated[ti].ok; ti--) tail++;
    var tailStart = tail ? dated[dated.length - tail].d : '';
    var runsDesc = runs.slice().sort(function (a, b) { return b.n - a.n; });
    var second = runsDesc.length > 1 ? runsDesc[1] : null;
    var fullDays = dated.filter(function (x) { return x.v >= 0.9999; });
    var idStreak = dated.length ? reg({ label: '最长连续达标', value: maxRun + ' 天' + (maxRun && maxRange ? '（' + maxRange.replace('~', ' ~ ') + '）' : ''), nums: [Nv(maxRun), Nv(tail)] }) : '';
    var idTail = dated.length ? reg({ label: '当前连续达标', value: tail + ' 天' + (tail ? '（截至 ' + lastD + '，自 ' + tailStart + '）' : ''), nums: [Nv(tail), Nv(maxRun)] }) : '';
    var idFull = dated.length ? reg({ label: '满分日天数（100%）', value: fullDays.length + ' 天' + (fullDays.length ? '（' + fullDays.slice(0, 10).map(function (x) { return x.d.slice(5); }).join('、') + '）' : ''), nums: [Nv(fullDays.length)] }) : '';
    /* 回答条数分布与样本量分组 */
    var nDist = {};
    dated.forEach(function (x) { if (x.n) { var k = String(x.n); nDist[k] = nDist[k] || { n: +k, days: 0, ok: 0 }; nDist[k].days += 1; if (x.ok) nDist[k].ok += 1; } });
    var nKeys = Object.keys(nDist).map(Number).sort(function (a, b) { return a - b; });
    var modeN = null, modeNc = 0;
    nKeys.forEach(function (k) { if (nDist[k].days > modeNc) { modeNc = nDist[k].days; modeN = k; } });
    var lowN = modeN ? dated.filter(function (x) { return x.n && x.n < modeN; }) : [];
    var hiN = modeN ? dated.filter(function (x) { return x.n && x.n >= modeN; }) : [];
    var lowOk = lowN.filter(function (x) { return x.ok; }).length, hiOk = hiN.filter(function (x) { return x.ok; }).length;
    var lowRate = lowN.length ? lowOk / lowN.length : null, hiRate = hiN.length ? hiOk / hiN.length : null;
    var minNDay = null;
    dated.forEach(function (x) { if (x.n && (!minNDay || x.n < minNDay.n)) minNDay = x; });
    var idModeN = modeN ? reg({ label: '当日回答数典型值', value: modeN + ' 条（' + modeNc + ' 天）', nums: [Nv(modeN)] }) : '';
    var idLowN = lowN.length ? regP('回答数不足日达标率', lowOk + '/' + lowN.length + '（' + pct(lowRate, 1) + '）', lowRate, { nums: [P(lowRate), Nv(lowOk), Nv(lowN.length), Nv(modeN)] }) : '';
    var idHiN = hiN.length ? regP('回答数充足日达标率', hiOk + '/' + hiN.length + '（' + pct(hiRate, 1) + '）', hiRate, { nums: [P(hiRate), Nv(hiOk), Nv(hiN.length), Nv(modeN)] }) : '';
    var fullNextN = 0, fullNextFail = 0;
    dated.forEach(function (x, i) {
      if (x.v >= 0.9999 && i + 1 < dated.length) { fullNextN += 1; if (!dated[i + 1].ok) fullNextFail += 1; }
    });
    var fullNextRate = fullNextN ? fullNextFail / fullNextN : null;
    var idNext = fullNextN ? regP('满分日次日回落率', fullNextFail + '/' + fullNextN + '（' + pct(fullNextRate, 1) + '）', fullNextRate, { nums: [P(fullNextRate), Nv(fullNextFail), Nv(fullNextN)] }) : '';

    derived.failDays = failDays.length; derived.gapHist = gapHist; derived.gap1 = gap1; derived.typical = typical;
    derived.streak = { max: maxRun, maxRange: maxRange, tail: tail, tailStart: tailStart };
    derived.fullDays = fullDays.map(function (x) { return x.d; });
    derived.nDist = nDist; derived.modeN = modeN; derived.lowN = { days: lowN.length, ok: lowOk, rate: lowRate }; derived.hiN = { days: hiN.length, ok: hiOk, rate: hiRate };
    derived.fullNext = { n: fullNextN, fail: fullNextFail, rate: fullNextRate };

    if (dated.length) {
      var rows2 = gapKeys.map(function (k) {
        var ds = failDays.filter(function (x) { return x.gap === k; }).map(function (x) { return x.d.slice(5); });
        return { cls: k === 1 ? 'bad' : '', c: ['缺 ' + k + ' 条', '再 +' + k + ' 条提及即达标', String(gapHist[k]), pct(gapHist[k] / failDays.length, 1), ds.slice(0, 6).join('、') + (ds.length > 6 ? ' 等' : '')] };
      });
      var rows2b = nKeys.map(function (k) {
        var o = nDist[k];
        var need = Math.ceil(target * k - 1e-9);
        return { cls: k < (modeN || 0) ? 'part' : '', c: [String(k) + ' 条', '≥ ' + need + ' 条（' + pct(need / k, 1) + '）', String(o.days), o.ok + ' / ' + o.days, pct(o.ok / o.days, 1)] };
      });
      var j2 = '';
      if (failDays.length) {
        j2 = '未达标 ' + failDays.length + ' 天中，缺口=1 有 ' + gap1 + ' 天（' + pct(gap1 / failDays.length, 1) + '）、缺口=2 有 ' + gap2 + ' 天、缺口≥3 有 ' + gap3 + ' 天；典型值 ' + pct(typical, 1) + '。' +
          '最长连续达标 ' + maxRun + ' 天' + (maxRun && maxRange ? '（' + maxRange.replace('~', ' ~ ') + '）' : '') + (second ? '，次长 ' + second.n + ' 天' : '') + '；当前连续 ' + tail + ' 天。满分日 ' + fullDays.length + ' 天。';
      } else {
        j2 = '区间内 ' + dated.length + ' 天全部达标，无缺口；满分日 ' + fullDays.length + ' 天，最长连续达标 ' + maxRun + ' 天。';
      }
      if (modeN && lowN.length) {
        j2 += '回答数 <' + modeN + ' 条的 ' + lowN.length + ' 天中达标 ' + lowOk + ' 天（' + pct(lowRate, 1) + '），≥' + modeN + ' 条的 ' + hiN.length + ' 天中达标 ' + hiOk + ' 天（' + pct(hiRate, 1) + '）。';
      }
      if (sampled) j2 += '（趋势为抽样点，缺口与连续达标按可得采样日计算，非严格自然日连续。）';
      steps.push({
        k: 'structure', no: 2, title: '达标结构：缺口条数、连续达标与样本量',
        how: '缺口 = ⌈目标线×回答数⌉ − 当日提及条数（距达标还差几条回答）；连续达标 = 相邻自然日 v ≥ ' + tgtTxt + ' 的最长连续段；满分日 = v = 100% 的日期；回答数分布用于检查「分母小 → 门槛高」的放大效应。',
        tables: [
          { title: '未达标日缺口分布', cols: ['缺口', '含义', '天数', '占未达标日', '日期'], rows: rows2, empty: '区间内没有未达标日' },
          { title: '回答条数分布与达标门槛', cols: ['当日回答数', '达标需提及', '天数', '达标天数', '达标率'], rows: rows2b }
        ],
        judge: j2,
        ev: [idFail, idGap, idStreak, idTail, idFull, idModeN, idLowN, idHiN, idNext].filter(Boolean)
      });
    } else {
      steps.push({
        k: 'structure', no: 2, title: '达标结构：缺口条数、连续达标与样本量',
        how: '缺口 = ⌈目标线×回答数⌉ − 当日提及条数；连续达标 = 相邻自然日 v ≥ ' + tgtTxt + ' 的最长连续段；满分日 = v = 100% 的日期。',
        cols: null, rows: null,
        judge: '无分日趋势，无法计算缺口分布、连续达标与样本量结构。',
        ev: [], miss: ['分日趋势缺失']
      });
    }

    /* ================= 步骤 3：星期效应 ================= */
    var wdRows = [], wdFacts = {}, idWd = '';
    var wdUse = [];
    if (dated.length && !sampled) {
      var fullSpan = groups.filter(function (g) { return g.kind === 'week' && g.span === 7 && g.pts.length === 7; });
      var wdPts = [];
      (fullSpan.length ? fullSpan : groups.filter(function (g) { return g.pts.length === 7; })).forEach(function (g) { wdPts = wdPts.concat(g.pts); });
      if (wdPts.length) {
        var wdMap = {};
        wdPts.forEach(function (x) {
          if (x.wd == null) return;
          var o = wdMap[x.wd] = wdMap[x.wd] || { wd: x.wd, days: 0, n: 0, hits: 0, ok: 0 };
          o.days += 1; if (x.n) { o.n += x.n; o.hits += x.hits; } if (x.ok) o.ok += 1;
        });
        wdUse = [1, 2, 3, 4, 5, 6, 0].map(function (i) { return wdMap[i]; }).filter(function (o) { return o && o.days; }).map(function (o) {
          return { wd: o.wd, name: WD_NAMES[o.wd], days: o.days, n: o.n, hits: o.hits, ok: o.ok, vis: o.n ? o.hits / o.n : null, rate: o.ok / o.days };
        });
        derived.weekday = wdUse;
        var wdNums = [], wdTxt = [];
        wdUse.forEach(function (o) {
          wdNums.push(P(o.vis)); wdNums.push(Nv(o.ok)); wdNums.push(Nv(o.days));
          wdTxt.push(o.name + ' ' + pct(o.vis) + '（' + o.ok + '/' + o.days + '）');
          wdFacts[o.name] = regP('星期效应 · ' + o.name, pct(o.vis) + '（达标 ' + o.ok + '/' + o.days + '）', o.vis, { nums: [P(o.vis), Nv(o.ok), Nv(o.days)] });
        });
        idWd = reg({ label: '星期效应全表', value: wdTxt.join('；'), nums: wdNums, note: '仅统计完整自然周（周一~周日）内每天都有采样的周' });
        var wdSorted = wdUse.slice().sort(function (a, b) { return b.vis - a.vis; });
        var weakWd = wdUse.filter(function (o) { return o.vis < target && o.days >= 2; });
        var strongWd = wdUse.filter(function (o) { return o.vis >= target; });
        var weakOk = 0, weakDays = 0, strongOk = 0, strongDays = 0;
        weakWd.forEach(function (o) { weakOk += o.ok; weakDays += o.days; });
        strongWd.forEach(function (o) { strongOk += o.ok; strongDays += o.days; });
        derived.weekdayWeak = weakWd.map(function (o) { return o.name; });
        derived.weekdayStrong = strongWd.map(function (o) { return o.name; });
        derived.weekdaySplit = { weakOk: weakOk, weakDays: weakDays, strongOk: strongOk, strongDays: strongDays };
        wdRows = wdSorted.map(function (o) {
          return { cls: o.vis >= target ? 'ok' : 'bad', c: [o.name, String(o.days), (o.hits + '/' + o.n), pct(o.vis), o.ok + '/' + o.days, pct(o.rate, 1)] };
        });
        var j3 = '完整周口径（' + wdPts.length + ' 天）：最强 ' + wdSorted[0].name + ' ' + pct(wdSorted[0].vis) + '，最弱 ' + wdSorted[wdSorted.length - 1].name + ' ' + pct(wdSorted[wdSorted.length - 1].vis) + '。';
        if (weakWd.length) {
          j3 += weakWd.map(function (o) { return o.name; }).join('、') + ' 低于 ' + tgtTxt + '（' + weakWd.map(function (o) { return o.name + ' ' + pct(o.vis) + '、' + o.ok + '/' + o.days + ' 达标'; }).join('；') + '），' +
            weakWd.length + ' 个薄弱星期合计达标 ' + weakOk + '/' + weakDays + '（' + pct(weakOk / weakDays, 1) + '）' +
            (strongWd.length ? '，其余 ' + strongWd.length + ' 个星期合计达标 ' + strongOk + '/' + strongDays + '（' + pct(strongOk / strongDays, 1) + '）' : '') + '。';
        } else {
          j3 += '各星期加权可见度均不低于 ' + tgtTxt + '，周内节奏较均衡。';
        }
        steps.push({
          k: 'weekday', no: 3, title: '星期效应',
          how: '把完整自然周（周一~周日）内的日期按星期分组，加权可见度 = Σ(当日提及条数) ÷ Σ(当日回答条数)；达标率 = 该星期达标天数 ÷ 天数。仅用完整周，避免首尾残缺周扭曲分布。',
          cols: ['星期', '天数', '提及/回答', '加权可见度', '达标天数', '达标率'],
          rows: wdRows, chart: 'weekday',
          judge: j3,
          ev: wdUse.map(function (o) { return wdFacts[o.name]; }).concat([idWd]).filter(Boolean)
        });
      } else {
        steps.push({ k: 'weekday', no: 3, title: '星期效应', how: '按星期分组加权。', cols: null, rows: null, judge: '缺少完整的周一~周日周，无法拆分星期效应。', ev: [], miss: ['完整周不足'] });
        gaps.push({ item: '星期效应', status: '缺失', text: '缺少完整自然周（周一~周日）的连续采样，星期效应不可算' });
      }
    } else if (dated.length) {
      steps.push({ k: 'weekday', no: 3, title: '星期效应', how: '按星期分组加权。', cols: null, rows: null, judge: '趋势为抽样点（非逐日连续），无法还原每个星期的完整样本，跳过星期效应。', ev: [], miss: ['趋势为抽样点'] });
    } else {
      steps.push({ k: 'weekday', no: 3, title: '星期效应', how: '按星期分组加权。', cols: null, rows: null, judge: '无分日趋势，无法计算星期效应。', ev: [], miss: ['分日趋势缺失'] });
    }

    /* ================= 步骤 4：位次与条件概率（竞品对标） ================= */
    var comp = (N.comp || []).slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    var compRows = comp.map(function (c) {
      var sc = c.score, t3 = c.top3, t1 = c.top1;
      var ok = sc != null && sc > 0 && t3 != null && t1 != null;
      return {
        brand: c.brand, self: !!c.self, rank: c.rank, score: sc, top3: t3, top1: t1,
        condT3: ok ? t3 / sc : null, condT1: ok ? t1 / sc : null,
        mid: ok ? (t3 - t1) / sc : null
      };
    });
    var compCond = compRows.filter(function (c) { return c.condT3 != null && c.condT1 != null && isFinite(c.condT3) && isFinite(c.condT1); });
    var selfC = compRows.filter(function (c) { return c.self; })[0] || null;
    var cond = null;
    if (compCond.length >= 2) {
      var meanScore = mean(compRows.filter(function (c) { return c.score != null; }).map(function (c) { return c.score; }));
      var meanT3 = mean(compRows.filter(function (c) { return c.top3 != null; }).map(function (c) { return c.top3; }));
      var meanT1 = mean(compRows.filter(function (c) { return c.top1 != null; }).map(function (c) { return c.top1; }));
      var meanC3 = mean(compCond.map(function (c) { return c.condT3; }));
      var meanC1 = mean(compCond.map(function (c) { return c.condT1; }));
      var meanMid = mean(compCond.map(function (c) { return c.mid; }));
      cond = { meanScore: meanScore, meanT3: meanT3, meanT1: meanT1, meanC3: meanC3, meanC1: meanC1, meanMid: meanMid, rows: compRows };
      derived.cond = cond;
      var cf = {};
      compCond.forEach(function (c) {
        cf[c.brand] = reg({ label: '条件概率 · ' + c.brand + (c.self ? '（本品）' : ''), value: '条件TOP3 ' + pct(c.condT3) + ' / 条件首位 ' + pct(c.condT1) + ' / 落 2–3 位 ' + n2(c.mid * 100) + 'pp', nums: [P(c.condT3), P(c.condT1), { v: Math.round(c.mid * 10000) / 100, k: 'pp' }, Nv(c.rank || 0)] });
      });
      var idMeanC3 = regP('竞品均值 · 条件TOP3', pct(meanC3), meanC3);
      var idMeanC1 = regP('竞品均值 · 条件首位', pct(meanC1), meanC1);
      var idMeanScore = regP('竞品均值 · 可见度', pct(meanScore), meanScore);
      var idMeanT3 = regP('竞品均值 · TOP3提及率', pct(meanT3), meanT3);
      var selfC3Ok = selfC && selfC.condT3 != null;
      var c3asc = compCond.slice().sort(function (a, b) { return a.condT3 - b.condT3; });
      var c1desc = compCond.slice().sort(function (a, b) { return b.condT1 - a.condT1; });
      if (selfC3Ok) {
        var posLow = c3asc.map(function (c) { return c.brand; }).indexOf(selfC.brand) + 1;
        var posC1 = c1desc.map(function (c) { return c.brand; }).indexOf(selfC.brand) + 1;
        var othersMid = compCond.filter(function (c) { return !c.self; }).map(function (c) { return c.mid; });
        var idDiffC3 = reg({ label: '本品条件TOP3 对比均值', value: sgnP(selfC.condT3 - meanC3) + '（本品 ' + pct(selfC.condT3) + ' / 均值 ' + pct(meanC3) + '）', nums: [{ v: Math.round(Math.abs(selfC.condT3 - meanC3) * 10000) / 100, k: 'pp' }, P(selfC.condT3), P(meanC3)] });
        var idDiffT3 = reg({ label: '本品TOP3 对比均值', value: sgnP((selfC.top3 || 0) - meanT3) + '（本品 ' + pct(selfC.top3) + ' / 均值 ' + pct(meanT3) + '）', nums: [{ v: Math.round(Math.abs((selfC.top3 || 0) - meanT3) * 10000) / 100, k: 'pp' }, P(selfC.top3), P(meanT3)] });
        cond.posLow = posLow; cond.posC1 = posC1; cond.othersMidMin = othersMid.length ? Math.min.apply(null, othersMid) : null; cond.othersMidMax = othersMid.length ? Math.max.apply(null, othersMid) : null;
        derived.condFacts = { meanC3: idMeanC3, meanC1: idMeanC1, meanScore: idMeanScore, meanT3: idMeanT3, diffC3: idDiffC3, diffT3: idDiffT3, of: cf };
        var rows4 = compRows.map(function (c) {
          return {
            cls: c.self ? 'ok' : '',
            c: [c.brand + (c.self ? ' ★' : ''), c.score != null ? pct(c.score) : '—', c.top3 != null ? pct(c.top3) : '—', c.top1 != null ? pct(c.top1) : '—',
              c.condT3 != null ? pct(c.condT3) : '—', c.condT1 != null ? pct(c.condT1) : '—', c.mid != null ? n2(c.mid * 100) + 'pp' : '—']
          };
        });
        var j4 = selfC.brand + ' 可见度 ' + pct(selfC.score) + '（第 ' + selfC.rank + ' 位，' + compCond.length + ' 品牌均值 ' + pct(meanScore) + '），TOP3 提及率 ' + pct(selfC.top3) + '（均值 ' + pct(meanT3) + '，' + sgnP(selfC.top3 - meanT3) + '）；' +
          '条件 TOP3 ' + pct(selfC.condT3) + (posLow === 1 ? '，为 ' + compCond.length + ' 个品牌最低' : '，在 ' + compCond.length + ' 个品牌中排第 ' + posLow + ' 低') + '（均值 ' + pct(meanC3) + '）；条件首位 ' + pct(selfC.condT1) + '，由高到低排第 ' + posC1 + '（均值 ' + pct(meanC1) + '）。' +
          '两者相减得「提及时落 2–3 位」' + n2(selfC.mid * 100) + 'pp' + (othersMid.length ? '，其余品牌 ' + n2(Math.min.apply(null, othersMid) * 100) + 'pp~' + n2(Math.max.apply(null, othersMid) * 100) + 'pp' : '');
        if (selfC.mid != null && meanMid != null) j4 += (selfC.mid < meanMid - 0.1 ? ' → 位次呈「两端分布」：要么首位，要么落到底 4 位之后，很少落在第 2–3 位。' : '。');
        else j4 += '。';
        steps.push({
          k: 'cond', no: 4, title: '位次与条件概率：竞品对标',
          how: '条件 TOP3 = TOP3 提及率 ÷ 可见度，即「被 AI 提及时进入前三」的概率；条件首位 = 首位提及率 ÷ 可见度；「提及时落 2–3 位」= 条件 TOP3 − 条件首位。全部品牌在同一区间内对比。',
          cols: ['品牌', '可见度', 'TOP3 提及率', '首位提及率', '条件 TOP3', '条件首位', '提及时落 2–3 位'],
          rows: rows4,
          judge: j4,
          ev: compCond.map(function (c) { return cf[c.brand]; }).concat([idMeanC3, idMeanC1, idMeanScore, idMeanT3, idDiffC3, idDiffT3]).filter(Boolean)
        });
      } else {
        steps.push({ k: 'cond', no: 4, title: '位次与条件概率：竞品对标', how: '条件 TOP3 = TOP3 提及率 ÷ 可见度。', cols: null, rows: null, judge: '竞品数据不足（未找到本品或竞品的首位 / Top3 提及率），条件概率不可算。', ev: [], miss: ['竞品位次缺失'] });
        gaps.push({ item: '竞品位次', status: '缺失', text: '竞品缺首位 / Top3 提及率，条件概率与位次结构不可算' });
      }
    } else {
      steps.push({ k: 'cond', no: 4, title: '位次与条件概率：竞品对标', how: '条件 TOP3 = TOP3 提及率 ÷ 可见度，即「被提及时进前三」的概率。', cols: null, rows: null, judge: comp.length ? '竞品数据不足（少于 2 个品牌含首位 / Top3 提及率），条件概率不可算。' : '未返回竞品排名数据，无法做位次与条件概率分析。', ev: [], miss: [comp.length ? '竞品位次缺失' : '无竞品数据'] });
      if (comp.length) gaps.push({ item: '竞品位次', status: '缺失', text: '竞品数量或首位 / Top3 提及率不足，条件概率不可算' });
      else gaps.push({ item: '竞品对标', status: '缺失', text: '未返回 brandRanking 竞品数据，无法做位次与条件概率分析' });
    }

    /* ================= 步骤 5：信源结构与集中度 ================= */
    /* ---- 回答级引用明细（回答原文 citationContents，实时与快照同构）：覆盖 + 「引用 × 提及」交叉 ---- */
    var ansAll = (N.qa && N.qa.ans) || [];
    var ansMetaG = (N.qa && N.qa.ansMeta) || null;
    var ansStat = null, ansTable = null, ansJudge = '', ansCovId = '', ansPickId = '';
    if (ansAll.length) {
      var aN = ansAll.length, aHit = 0, aWithCi = 0, aCi = 0, aUrl = {};
      var aPlat = {};
      ansAll.forEach(function (a) {
        var h = a.h ? 1 : 0;
        if (h) aHit += 1;
        var ci = a.ci || [];
        if (ci.length) aWithCi += 1;
        aCi += ci.length;
        var seen = {};
        ci.forEach(function (c) {
          var pn = String((c && c[0]) || '').trim() || '未标注平台';
          if (c && c[1]) aUrl[c[1]] = 1;
          var o = aPlat[pn] || (aPlat[pn] = { p: pn, src: 0, srcH: 0, ci: 0 });
          o.ci += 1;
          if (!seen[pn]) { seen[pn] = 1; o.src += 1; if (h) o.srcH += 1; }
        });
      });
      var aUrlN = Object.keys(aUrl).length;
      var aRows = Object.keys(aPlat).map(function (k) {
        var o = aPlat[k];
        var outN = aN - o.src, outH = aHit - o.srcH;
        var rIn = o.src ? o.srcH / o.src : null;
        var rOut = outN ? outH / outN : null;
        return { p: o.p, src: o.src, srcH: o.srcH, ci: o.ci, outN: outN, outH: outH, rIn: rIn, rOut: rOut, diff: (rIn != null && rOut != null) ? rIn - rOut : null };
      }).sort(function (x, y) { return (y.src - x.src) || (y.ci - x.ci) || (x.p < y.p ? -1 : x.p > y.p ? 1 : 0); });
      /* 两组提及率之差用两比例 z 检验衡量可信度：z = (p1 − p2) / √(p(1−p)(1/n1 + 1/n2))，p 为合并提及率。
         样本门槛：引用该平台的回答 ≥ max(10, 5% 已取回答) 且未引用 ≥10；解读取 |z| 最大且 |z|≥1.96、|差|≥3pp 的平台。 */
      var aMin = Math.max(10, Math.round(aN * 0.05));
      var aUse = aRows.filter(function (o) { return o.src >= 2 && o.outN >= 1; });
      aUse.forEach(function (o) {
        if (o.diff == null || !o.src || !o.outN) { o.z = null; return; }
        var p0 = (o.srcH + o.outH) / aN;
        var se = Math.sqrt(Math.max(1e-9, p0 * (1 - p0)) * (1 / o.src + 1 / o.outN));
        o.z = se ? o.diff / se : null;
      });
      var aPick = null;
      aUse.forEach(function (o) {
        if (o.src < aMin || o.outN < 10 || o.diff == null || o.z == null) return;
        if (Math.abs(o.z) < 1.96 || Math.abs(o.diff) < 0.03) return;
        if (!aPick || Math.abs(o.z) > Math.abs(aPick.z) + 1e-12) aPick = o;
      });
      ansStat = {
        n: aN, hit: aHit, hitRate: aN ? aHit / aN : null, withCi: aWithCi, ci: aCi, urls: aUrlN,
        platforms: aRows.length, rows: aUse, pick: aPick,
        partial: !!(ansMetaG && ansMetaG.total > aN)
      };
      derived.ansCite = {
        n: aN, hit: aHit, hitRate: ansStat.hitRate, withCi: aWithCi, ci: aCi, urls: aUrlN,
        pick: aPick ? { p: aPick.p, src: aPick.src, srcH: aPick.srcH, outN: aPick.outN, outH: aPick.outH, rIn: aPick.rIn, rOut: aPick.rOut, diff: aPick.diff, z: Math.round(aPick.z * 100) / 100 } : null
      };
      ansCovId = reg({
        label: '回答级引用覆盖',
        value: aN + ' 条回答中 ' + aWithCi + ' 条带引用明细（' + pct(aN ? aWithCi / aN : null, 1) + '），累计 ' + aCi + ' 处引用 / ' + aUrlN + ' 个去重 URL；品牌提及 ' + aHit + ' 条（' + pct(aN ? aHit / aN : null, 1) + '）',
        nums: [Nv(aN), Nv(aWithCi), P(aN ? aWithCi / aN : 0), Nv(aCi), Nv(aUrlN), Nv(aHit)]
      });
      var zTxt = function (z) { return z == null || isNaN(z) ? '—' : (z > 0 ? '+' : (z < 0 ? '−' : '')) + Math.abs(z).toFixed(2); };
      if (aPick) {
        var zPick = Math.round(aPick.z * 100) / 100;
        ansPickId = reg({
          label: '回答级引用 × 品牌提及（' + aPick.p + '）',
          value: '引用 ' + aPick.p + ' 的回答 ' + aPick.src + ' 条提及率 ' + pct(aPick.rIn, 1) + '，未引用 ' + aPick.outN + ' 条 ' + pct(aPick.rOut, 1) + '，差 ' + sgnP(aPick.diff) + '（z=' + zTxt(zPick) + '）',
          nums: [P(aPick.rIn), P(aPick.rOut), { v: Math.round(aPick.diff * 10000) / 100, k: 'pp' }, Nv(aPick.src), Nv(aPick.outN), Nv(Math.abs(zPick))]
        });
      }
      if (aUse.length) {
        ansTable = {
          title: '回答级引用：引用该平台 vs 未引用的品牌提及率（按差异显著性 |z| 取前 8）',
          cols: ['被引平台', '引用它的回答', '占已取回答', '引用时提及率', '未引用时提及率', '差（z 值）'],
          rows: aUse.slice().sort(function (x, y) { return (Math.abs(y.z || 0) - Math.abs(x.z || 0)) || (y.src - x.src); }).slice(0, 8).map(function (o) {
            var sig = o.z != null && Math.abs(o.z) >= 1.96 && o.diff != null && Math.abs(o.diff) >= 0.03;
            var cls = sig && o.diff > 0 ? 'ok' : (sig && o.diff < 0 ? 'bad' : '');
            return { cls: cls, c: [o.p, String(o.src), pct(o.src / aN, 1), pct(o.rIn, 1), pct(o.rOut, 1), o.diff == null ? '—' : (sgnP(o.diff) + '（' + zTxt(o.z) + '）')] };
          })
        };
      }
      ansJudge = '回答级：' + aN + ' 条回答原文中 ' + aWithCi + ' 条带引用明细（' + pct(aN ? aWithCi / aN : null, 1) + '），累计 ' + aCi + ' 处引用、' + aUrlN + ' 个去重 URL；引用最多的被引平台是 ' + (aRows[0] ? aRows[0].p + '（' + aRows[0].src + ' 条回答引用，占 ' + pct(aRows[0].src / aN, 1) + '）' : '—') + '。' +
        (aPick ? '引用 ' + aPick.p + ' 的回答品牌提及率 ' + pct(aPick.rIn, 1) + '（' + aPick.srcH + '/' + aPick.src + '），未引用 ' + pct(aPick.rOut, 1) + '（' + aPick.outH + '/' + aPick.outN + '），差 ' + sgnP(aPick.diff) + '（z=' + zTxt(aPick.z) + '）——两组差异在样本内最显著，只能说明该渠道与品牌被提及同向 / 反向，不能当因果。' : '各被引平台在样本量（引用 ≥' + aMin + ' 条且未引用 ≥10 条）或差异显著性（|z|≥1.96、|差|≥3pp）上均未过线，不做渠道归因。') +
        '口径：按回答是否至少引用 1 次该平台分两组，z 为两比例检验（合并提及率 p 算标准误），样本为已取回的 ' + aN + ' 条回答' + (ansStat.partial ? '（窗口内共 ' + ansMetaG.total + ' 条，受页数上限所限未取全）' : '') + '。';
    }

    var rateAll = (cite.rate || []).slice().sort(function (a, b) { return (b.pct || 0) - (a.pct || 0); });
    var isOther = function (nm) { return /^(其他|其它|其他渠道|other)$/i.test(String(nm || '').trim()); };
    var othersItem = rateAll.filter(function (r) { return isOther(r.name); })[0] || null;
    var rate = rateAll.filter(function (r) { return !isOther(r.name) && r.pct != null; });
    var level = (cite.level || []).filter(function (l) { return l && l.pct != null; });
    var lvDetail = cite.levelDetail || [];
    if (rate.length) {
      var cum = 0, cumPct = [];
      rate.forEach(function (r) { cum += r.pct; cumPct.push(cum); });
      var top1v = rate[0].pct;
      var sumN = function (k) { return rate.slice(0, k).reduce(function (a, r) { return a + r.pct; }, 0); };
      var top3v = sumN(3), top5v = sumN(5), top10v = sumN(10);
      var hhi = rate.reduce(function (a, r) { return a + Math.pow(r.pct * 100, 2); }, 0);
      var hhiTxt = hhi >= 2500 ? '高度集中' : hhi >= 1500 ? '中度集中' : hhi >= 1000 ? '集中度偏中低' : '较分散';
      var rows5 = rate.slice(0, 10).map(function (r, i) {
        return { cls: i === 0 ? 'bad' : '', c: [String(i + 1), r.name, pct(r.pct), pct(cumPct[i])] };
      });
      if (rate.length > 10) {
        var rest = 1 - sumN(10);
        rows5.push({ cls: 'sum', c: ['—', '其余 ' + (rate.length - 10) + ' 个信源合计', pct(rest > 0 ? rest : 0), pct(cumPct[rate.length - 1])] });
      }
      var rows5b = level.map(function (l) {
        var d = lvDetail.filter(function (x) { return x.name === l.name; })[0];
        var tops = (d && d.tops) || [];
        return { c: [l.name, pct(l.pct), tops.slice(0, 3).map(function (x) { return x.name + ' ' + pct(x.pct, 1); }).join('、') || '—'] };
      });
      var lvSorted = level.slice().sort(function (a, b) { return b.pct - a.pct; });
      var topLayer = lvSorted[0] || null;
      var topDetail = topLayer ? (lvDetail.filter(function (x) { return x.name === topLayer.name; })[0] || {}).tops || [] : [];
      var idConc = reg({ label: '信源集中度', value: 'Top1 ' + pct(top1v) + ' / Top3 ' + pct(top3v) + ' / Top5 ' + pct(top5v) + ' / Top10 ' + pct(top10v) + ' / HHI ' + Math.round(hhi), nums: [P(top1v), P(top3v), P(top5v), P(top10v), Nv(Math.round(hhi))] });
      var idLevel = topLayer ? reg({ label: '信源层级结构', value: lvSorted.map(function (l) { return l.name + ' ' + pct(l.pct); }).join('；') + (topDetail.length ? '；最高层内：' + topDetail.slice(0, 3).map(function (x) { return x.name + ' ' + pct(x.pct); }).join('、') : ''), nums: [].concat.apply([], lvSorted.map(function (l) { var arr = [P(l.pct)]; if (l === topLayer) topDetail.slice(0, 3).forEach(function (x) { arr.push(P(x.pct)); }); return arr; })) }) : '';
      derived.cite = { top1: top1v, top3: top3v, top5: top5v, top10: top10v, hhi: hhi, hhiTxt: hhiTxt, n: rate.length, top: rate.slice(0, 5).map(function (r) { return { name: r.name, pct: r.pct }; }), levels: lvSorted.map(function (l) { return { name: l.name, pct: l.pct }; }), topLayer: topLayer, topDetail: topDetail, others: othersItem ? othersItem.pct : null, ids: { conc: idConc, level: idLevel } };
      var j5 = 'Top1 ' + rate[0].name + ' ' + pct(top1v) + '（第 2 名 ' + (rate[1] ? rate[1].name + ' ' + pct(rate[1].pct) + '，为第 1 名的 ' + n2(top1v / rate[1].pct, 1) + ' 倍' : '—') + '）；Top3 ' + pct(top3v) + '、Top5 ' + pct(top5v) + '、Top10 ' + pct(top10v) + '；HHI = ' + Math.round(hhi) + '（' + hhiTxt + '）。';
      if (topLayer) j5 += topLayer.name + ' 层占 ' + pct(topLayer.pct) + (topDetail.length ? '，层内 ' + topDetail[0].name + ' 一家占 ' + pct(topDetail[0].pct) : '') + (lvSorted[1] ? '；' + lvSorted[1].name + ' 层 ' + pct(lvSorted[1].pct) : '') + '。';
      if (othersItem) j5 += '接口另返回合计项「其他」' + pct(othersItem.pct) + '，未计入排名与集中度。';
      var tables5 = [
        { title: '信源贡献率 Top10', cols: ['排名', '信源', '贡献率', '累计'], rows: rows5, chart: 'cite' },
        { title: '按层级（层内 TOP3）', cols: ['层级', '占比', '层内 TOP3 平台'], rows: rows5b, empty: '未返回信源层级数据' }
      ];
      if (ansTable) tables5.push(ansTable);
      steps.push({
        k: 'cite', no: 5, title: '信源结构与集中度',
        how: '贡献率按接口 citationRate 降序排列；TopN 集中度 = 前 N 名贡献率之和；HHI = Σ(份额%)²（0–10000，≥2500 高度集中、1500–2500 中度集中、<1500 偏分散）；层级下钻取 citationPlatformLevel.topPlatforms（层内占比）。合计项「其他」不计入集中度。' +
          (ansStat ? '回答级：按每条回答原文的 citationContents 统计被引平台，把回答分成「引用该平台」与「未引用该平台」两组，比较品牌提及率（提及率 = 被提及回答数 ÷ 组内回答数）。' : ''),
        tables: tables5,
        judge: j5 + (ansJudge ? ' ' + ansJudge : ''),
        ev: [idConc, idLevel].concat(level.slice(0, 2).map(function (l) { return E && E.byLabel ? E.byLabel['信源分层 · ' + l.name] || '' : ''; })).concat([ansCovId, ansPickId]).filter(Boolean)
      });
    } else {
      var step5e = { k: 'cite', no: 5, title: '信源结构与集中度', how: '贡献率按 citationRate 降序排列；HHI = Σ(份额%)²。', judge: '未返回信源贡献率数据（citationRate 为空），无法做信源集中度与层级分析。' + (ansJudge ? ' ' + ansJudge : ''), ev: [ansCovId, ansPickId].filter(Boolean) };
      if (ansTable) step5e.tables = [ansTable];
      else { step5e.cols = null; step5e.rows = null; step5e.miss = ['无信源数据']; }
      steps.push(step5e);
      gaps.push({ item: '信源贡献率', status: '缺失', text: '无 citationRate 数据，信源集中度与层级分析不可用' });
    }

    /* ================= 步骤 6：平台分化 ================= */
    var psAll = (N.platStats || []).filter(function (p) { return p && p.avg != null; });
    var ps = psAll.filter(function (p) { return !isSub || platSel.indexOf(p.p) >= 0; });
    if (ps.length) {
      var pavg = ps.map(function (p) { return p.avg; });
      var pMean = mean(pavg), pHi = Math.max.apply(null, pavg), pLo = Math.min.apply(null, pavg);
      var pGap = pHi - pLo;
      var pSd = Math.sqrt(pavg.reduce(function (a, v) { return a + (v - pMean) * (v - pMean); }, 0) / pavg.length);
      var pCons = pavg.length > 1 ? Math.max(0, Math.min(100, 100 - 2.2 * pSd * 100)) : null;
      var hiP = ps.filter(function (p) { return p.avg === pHi; })[0], loP = ps.filter(function (p) { return p.avg === pLo; })[0];
      derived.platform = { mean: pMean, hi: hiP.p, lo: loP.p, gap: pGap, cons: pCons, rows: ps.map(function (p) { return { p: p.p, avg: p.avg, n: p.n }; }) };
      var idPGap = ps.length > 1 ? reg({ label: '平台分化 · 极差与一致性', value: '极差 ' + n2(pGap * 100) + 'pp（最高 ' + hiP.p + ' ' + pct(pHi) + ' / 最低 ' + loP.p + ' ' + pct(pLo) + '），一致性 ' + n2(pCons, 0) + '/100', nums: [{ v: Math.round(pGap * 10000) / 100, k: 'pp' }, P(pHi), P(pLo), Nv(Math.round(pCons))] }) : '';
      var j6 = ps.length === 1
        ? '仅 ' + ps[0].p + ' 一个平台（' + pct(ps[0].avg) + '，' + ps[0].n + ' 条），无平台分化可算；跨平台差异需要多平台任务。'
        : '最高 ' + hiP.p + ' ' + pct(pHi) + '，最低 ' + loP.p + ' ' + pct(pLo) + '，极差 ' + n2(pGap * 100) + 'pp；平台一致性指数 ' + n2(pCons, 0) + '/100' + (pGap >= 0.25 ? '，跨平台表现明显分化。' : pGap >= 0.1 ? '，存在一定分化。' : '，各平台较均衡。');
      steps.push({
        k: 'platform', no: 6, title: '平台分化',
        how: '平台可见度 = 该平台上全部提问（问答格子）的平均可见度；极差 = 最高平台 − 最低平台；一致性指数 = 100 − 2.2×σ×100（σ 为各平台均值的总体标准差）。',
        cols: ['平台', '题数', '平均可见度', '距最高', '距均值'],
        rows: ps.slice().sort(function (a, b) { return b.avg - a.avg; }).map(function (p) {
          return { cls: ps.length > 1 && p.avg === pLo ? 'bad' : '', c: [p.p, String(p.n || '—'), pct(p.avg), ps.length > 1 ? ('−' + n2((pHi - p.avg) * 100) + 'pp') : '—', (p.avg - pMean >= 0 ? '+' : '−') + n2(Math.abs(p.avg - pMean) * 100) + 'pp'] };
        }),
        judge: j6,
        ev: [idPGap].concat(E && E.byLabel ? ps.map(function (p) { return E.byLabel['平台可见度 · ' + p.p] || ''; }) : []).filter(Boolean)
      });
    } else {
      steps.push({ k: 'platform', no: 6, title: '平台分化', how: '平台可见度 = 该平台全部问答格子的平均。', cols: null, rows: null, judge: '没有分平台统计，无法计算平台分化。', ev: [], miss: ['无平台统计'] });
      gaps.push({ item: '平台分解', status: '缺失', text: '无分平台统计（platStats 为空），平台分化不可算' });
    }
    if (ps.length === 1) gaps.push({ item: '平台分解', status: '口径提示', text: '仅 ' + ps[0].p + ' 一个平台，无平台间对比与一致性指数' });

    /* ================= 步骤 7：强弱题结构 ================= */
    var qsAll = (N.questions || []).filter(function (q) { return (q.p || []).length; });
    var qs = qsAll.map(function (q) {
      var cells = (q.p || []).filter(function (c) { return !isSub || platSel.indexOf(c.c) >= 0; });
      var vs = cells.map(function (c) { return c.vis == null ? 0 : c.vis; });
      return { q: q.q, dim: q.dim || '未分类', avg: vs.length ? mean(vs) : null, cells: vs.length, zeros: vs.filter(function (v) { return !(v > 0); }).length };
    }).filter(function (q) { return q.avg != null; }).sort(function (a, b) { return a.avg - b.avg; });
    if (qs.length) {
      var zeroQ = qs.filter(function (q) { return q.zeros === q.cells; }).length;
      derived.questions = { n: qs.length, zero: zeroQ, low: qs.slice(0, 3).map(function (q) { return { q: q.q, avg: q.avg, dim: q.dim }; }), high: qs.slice(-3).reverse().map(function (q) { return { q: q.q, avg: q.avg, dim: q.dim }; }) };
      var idZeroQ = reg({ label: '零可见题占比', value: zeroQ + ' / ' + qs.length + ' 个（' + pct(zeroQ / qs.length, 1) + '）', nums: [Nv(zeroQ), Nv(qs.length), P(zeroQ / qs.length)] });
      var dimMap = {};
      qs.forEach(function (q) { var o = dimMap[q.dim] = dimMap[q.dim] || { dim: q.dim, n: 0, sum: 0, zero: 0 }; o.n += 1; o.sum += q.avg; if (q.zeros === q.cells) o.zero += 1; });
      var dims = Object.keys(dimMap).map(function (k) { var o = dimMap[k]; return { dim: o.dim, n: o.n, avg: o.sum / o.n, zero: o.zero }; }).sort(function (a, b) { return a.avg - b.avg; });
      var j7, tables7 = [];
      if (qs.length === 1) {
        j7 = '仅 1 个监控问题「' + qs[0].q.slice(0, 40) + '」（均值 ' + pct(qs[0].avg, 1) + '），无强弱题分化；零可见题 ' + zeroQ + ' 个。';
        tables7.push({ title: '单题表现', cols: ['问题', '维度', '平台数', '平均可见度', '零可见平台'], rows: [{ cls: qs[0].avg >= target ? 'ok' : 'bad', c: [qs[0].q.slice(0, 40), qs[0].dim, String(qs[0].cells), pct(qs[0].avg, 1), qs[0].zeros + ' / ' + qs[0].cells] }] });
      } else {
        var lowAvg = mean(qs.slice(0, 3).map(function (q) { return q.avg; }));
        var highAvg = mean(qs.slice(-3).map(function (q) { return q.avg; }));
        j7 = qs.length + ' 个提问中零可见（所有平台均为 0）' + zeroQ + ' 个（' + pct(zeroQ / qs.length, 1) + '）；最弱 3 题均值 ' + pct(lowAvg, 1) + '，最强 3 题均值 ' + pct(highAvg, 1) + '，差 ' + n2((highAvg - lowAvg) * 100) + 'pp；最弱题「' + qs[0].q.slice(0, 36) + '」仅 ' + pct(qs[0].avg, 1) + '。';
        var picked = qs.slice(0, 5).map(function (q, i) { return { tag: i === 0 ? '最弱' : '弱', q: q }; }).concat(qs.slice(-3).reverse().map(function (q, i) { return { tag: i === 0 ? '最强' : '强', q: q }; }));
        tables7.push({
          title: '强弱题（最弱 5 题 + 最强 3 题）', cols: ['类型', '问题', '维度', '平台数', '平均可见度', '零可见平台'],
          rows: picked.map(function (x) {
            return { cls: x.tag === '最弱' ? 'bad' : (x.tag === '最强' ? 'ok' : ''), c: [x.tag, x.q.q.slice(0, 44), x.q.dim, String(x.q.cells), pct(x.q.avg, 1), x.q.zeros + ' / ' + x.q.cells] };
          })
        });
        if (dims.length > 1) {
          tables7.push({
            title: '按维度', cols: ['维度', '题数', '平均可见度', '零可见题'],
            rows: dims.map(function (d) { return { cls: d.avg < target ? 'bad' : 'ok', c: [d.dim, String(d.n), pct(d.avg, 1), String(d.zero)] }; })
          });
          derived.questions.dims = dims;
          var idQSpread = reg({ label: '单题可见度极差', value: n2((qs[qs.length - 1].avg - qs[0].avg) * 100) + 'pp（最强 ' + pct(qs[qs.length - 1].avg, 1) + ' / 最弱 ' + pct(qs[0].avg, 1) + '）', nums: [{ v: Math.round((qs[qs.length - 1].avg - qs[0].avg) * 10000) / 100, k: 'pp' }, P(qs[qs.length - 1].avg), P(qs[0].avg)] });
          derived.qSpreadId = idQSpread;
        }
      }
      steps.push({
        k: 'questions', no: 7, title: '强弱题结构',
        how: '单题可见度 = 该题在所有（选中）平台上的平均可见度；零可见题 = 所有平台可见度均为 0 的提问；按维度再聚合一层，定位是「个别题失声」还是「整个维度缺内容」。',
        tables: tables7,
        judge: j7,
        ev: [idZeroQ].filter(Boolean)
      });
    } else {
      steps.push({ k: 'questions', no: 7, title: '强弱题结构', how: '单题可见度 = 该题在所有平台上的平均。', cols: null, rows: null, judge: '没有问题级明细（question-details 为空），无法拆解强弱题。', ev: [], miss: ['无问题明细'] });
      gaps.push({ item: '问题级明细', status: '缺失', text: '无 question-details 明细，强弱题与零可见题结构不可算' });
    }
    if (qs.length === 1) gaps.push({ item: '问题级明细', status: '口径提示', text: '仅 1 个监控问题，无强弱题分化' });

    /* ================= 步骤 8：交叉验证（相关性） ================= */
    var corrRows = [], corr = {}, idCorr = [];
    if (dated.length >= 3) {
      var gUse = groups.filter(function (g) { return g.agg.days >= 3 && g.agg.vis != null; });
      var cWn = gUse.length >= 3 ? pearson(gUse.map(function (g) { return g.agg.vis; }), gUse.map(function (g) { return g.agg.n; })) : null;
      var gT3 = gUse.filter(function (g) { return g.agg.t3 != null && g.agg.n; });
      var cWt3 = gT3.length >= 3 ? pearson(gT3.map(function (g) { return g.agg.vis; }), gT3.map(function (g) { return g.agg.t3; })) : null;
      var dN = dated.filter(function (x) { return x.n; });
      var cDn = dN.length >= 3 ? pearson(dN.map(function (x) { return x.v; }), dN.map(function (x) { return x.n; })) : null;
      var dT3 = dated.filter(function (x) { return x.t3 != null; });
      var cDt3 = dT3.length >= 3 ? pearson(dT3.map(function (x) { return x.v; }), dT3.map(function (x) { return x.t3; })) : null;
      corr = { weeklyN: cWn, weeklyT3: cWt3, dailyN: cDn, dailyT3: cDt3 };
      derived.corr = corr;
      var addCorr = function (label, o, key) {
        if (!o) return;
        corrRows.push({ c: [label, String(o.n), rAbsTxt(o), o.txt + (o.n <= 8 ? '（样本少，仅作线索）' : '')] });
        idCorr.push(reg({ label: '交叉验证 · ' + label, value: 'r=' + rAbsTxt(o) + '（n=' + o.n + '，' + o.txt + '）', nums: [Nv(Math.round(Math.abs(o.r) * 100) / 100), Nv(o.n)] }));
      };
      addCorr('周度可见度 × 周回答条数', cWn, 'weeklyN');
      addCorr('周度可见度 × 周 TOP3 提及率', cWt3, 'weeklyT3');
      addCorr('日度可见度 × 当日回答条数', cDn, 'dailyN');
      addCorr('日度可见度 × 当日 TOP3 提及率', cDt3, 'dailyT3');
      if (corrRows.length) {
        var j8 = '周度可见度与周回答条数 r=' + rAbsTxt(cWn) + '（n=' + (cWn ? cWn.n : '—') + '），与周 TOP3 r=' + rAbsTxt(cWt3) + '；日度可见度与当日回答条数 r=' + rAbsTxt(cDn) + '、与当日 TOP3 r=' + rAbsTxt(cDt3) + '。' +
          '周度样本仅 ' + (cWn ? cWn.n : '—') + ' 个点，相关只说明同向变化，不能当因果；已列入待验证假设。';
        steps.push({
          k: 'cross', no: 8, title: '交叉验证：可见度 × 样本量 × 位次',
          how: 'Pearson 相关系数 r = Σ(x−x̄)(y−ȳ) ÷ √(Σ(x−x̄)²·Σ(y−ȳ)²)。周度序列取 ≥3 天的周分组；日度序列取有样本的日期。|r|≥0.8 强、≥0.5 中等、≥0.3 弱。',
          cols: ['检验', '样本数 n', 'r', '解读'], rows: corrRows,
          judge: j8,
          ev: idCorr.filter(Boolean)
        });
      } else {
        steps.push({ k: 'cross', no: 8, title: '交叉验证：可见度 × 样本量 × 位次', how: 'Pearson 相关系数。', cols: null, rows: null, judge: '序列没有波动或样本点不足（<3），相关系数不可算。', ev: [], miss: ['样本不足或无波动'] });
      }
    } else {
      steps.push({ k: 'cross', no: 8, title: '交叉验证：可见度 × 样本量 × 位次', how: 'Pearson 相关系数。', cols: null, rows: null, judge: '样本点不足 3 个，无法做相关性交叉验证。', ev: [], miss: ['样本不足 3 个'] });
    }

    /* ================= 缺失与口径清单 ================= */
    if (sampled) gaps.unshift({ item: '分日趋势粒度', status: '缺失', text: '窗口 ' + calDays + ' 天，可得分日趋势 ' + dated.length + ' 点（缺 ' + (calDays - dated.length) + ' 天）；周度、缺口、连续达标按可得采样日演算' });
    if (dated.length && !hasN) gaps.push({ item: '回答条数 n', status: '缺失', text: '趋势点缺 answerCnt，缺口条数与加权口径降级为简单日均' });
    if (nullDays) gaps.push({ item: '无样本日', status: '口径提示', text: nullDays + ' 天 answerCnt=0（可见度为空），不参与达标、缺口与加权计算' });
    if (dated.length && calDays < 14) gaps.push({ item: '时间跨度', status: '口径提示', text: '窗口仅 ' + calDays + ' 天（<14 天），周度与星期效应仅作参考' });
    if (rate.length && !level.length) gaps.push({ item: '信源层级', status: '缺失', text: '有贡献率但无 citationPlatformLevel，层级结构不可算' });
    else if (rate.length && !lvDetail.length) gaps.push({ item: '信源层级下钻', status: '缺失', text: '层级缺少 topPlatforms 明细，层内平台构成不可算' });
    var topList = cite.top || [];
    var topMeta = cite.topMeta || null;
    var topFull = topMeta ? (topMeta.full != null ? !!topMeta.full : (topMeta.total != null && topList.length >= topMeta.total)) : false;
    if (rate.length || topList.length) {
      if (!topList.length) gaps.push({ item: '高引用内容', status: '缺失', text: '未返回 citation-top-content，高引用内容结构不可算' });
      else if (!topFull) {
        /* 全量取回后不再列为缺口；未取全时如实写明已取页数 / 条数与榜内总量 */
        if (topMeta) gaps.push({ item: '高引用内容', status: '口径提示', text: '已取 ' + topList.length + ' 条（榜内合计 ' + topMeta.total + ' 条' + (topMeta.totalPages && topMeta.totalPages > 1 ? '，共 ' + topMeta.totalPages + ' 页，已取 ' + (topMeta.pagesFetched || topMeta.page || 1) + ' 页' : '') + '），非全量' });
        else gaps.push({ item: '高引用内容', status: '口径提示', text: '仅返回前 ' + topList.length + ' 条，榜单总量未知（接口未给分页信息）' });
      }
    }
    if (psAll.length === 0 && !ps.length) { /* 已在平台步骤写入 */ }
    if (comp.length) {
      var lackTop = comp.filter(function (c) { return c.top1 == null || c.top3 == null; });
      if (lackTop.length) gaps.push({ item: '竞品位次', status: '缺失', text: lackTop.length + ' / ' + comp.length + ' 个品牌缺首位 / Top3 提及率，条件概率只对有值品牌计算' });
    } else if (!gaps.some(function (g) { return g.item === '竞品对标'; })) {
      gaps.push({ item: '竞品对标', status: '缺失', text: '未返回 brandRanking 竞品数据，无法做位次与条件概率分析' });
    }
    if (isSub) gaps.push({ item: '平台切片口径', status: '口径提示', text: '已按「' + platSel.join('、') + '」重算问答类指标；趋势、竞品、信源、平台分解仍为全平台口径' });
    /* 逐条引用归属：取回回答原文（answers 接口）后不再是「缺失」，转为口径提示并写明已取范围与实际交叉结果 */
    var ansHave = (N.qa && N.qa.ans) ? N.qa.ans.length : 0;
    var ansM = (N.qa && N.qa.ansMeta) || null;
    if (ansHave) {
      var ansPart = !!(ansM && ansM.total > ansHave);
      gaps.push({
        item: '逐条引用归属', status: '口径提示',
        text: '已取回回答原文 ' + ansHave + ' 条' + (ansM && ansM.total ? '（窗口内共 ' + ansM.total + ' 条，' + (ansPart ? '受页数上限所限未取全' : '已取全') + '）' : '') +
          '，其中 ' + (ansStat ? ansStat.withCi : 0) + ' 条带 citationContents 引用明细、累计 ' + (ansStat ? ansStat.ci : 0) + ' 处引用，已在步骤 5 做「回答级引用 × 品牌提及」交叉' +
          (ansStat && ansStat.pick ? '（' + ansStat.pick.p + '：引用时提及率 ' + pct(ansStat.pick.rIn, 1) + ' vs 未引用 ' + pct(ansStat.pick.rOut, 1) + '）' : '') +
          '；接口仍不提供品牌内容在回答内的排序位次与引用先后，「哪条内容带来提及」只能作为相关线索，不能做渠道 / 内容级因果归因'
      });
    } else {
      gaps.push({ item: '逐条引用归属', status: '缺失', text: '接口只提供「信源 → 贡献率」与「内容 → 引用次数」汇总，不提供「某条回答引用了哪些内容、品牌排第几」，无法做渠道 / 内容级因果归因' });
    }
    gaps.push({ item: '投放 / 发文排期', status: '缺失', text: '无逐日发文与投放记录，周度与星期效应不能做因果分摊' });

    derived.gaps = gaps;

    /* ================= 诊断 D ================= */
    var lvTxt = { high: '高', mh: '中高', mid: '中', low: '低' };
    var lvOrder = { high: 0, mh: 1, mid: 2, low: 3 };
    function addD(o) { o.key = o.key || ''; o.tag = o.tag || ''; dx.push(o); return o; }
    if (dated.length) {
      if (failDays.length) {
        var g1r = gap1 / failDays.length;
        addD({
          key: 'stability', level: failDays.length / dated.length >= 0.25 ? (g1r >= 0.6 ? 'high' : 'mh') : (g1r >= 0.5 ? 'mid' : 'low'),
          title: g1r >= 0.5 ? '达标稳定性建立在「差 1 条」的边界上' : '未达标日缺口偏大，修复成本更高',
          evid: '全期 ' + dated.length + ' 天中未达标 ' + failDays.length + ' 天（' + pct(failDays.length / dated.length, 1) + '），缺口=1 有 ' + gap1 + ' 天（' + pct(g1r, 1) + '）、缺口=2 有 ' + gap2 + ' 天、缺口≥3 有 ' + gap3 + ' 天；典型值 ' + pct(typical, 1) + '；当前连续 ' + tail + ' 天、最长 ' + maxRun + ' 天。',
          impact: g1r >= 0.5 ? '周均/周报均值会掩盖日频脆弱性：一次连续 2–3 天未达成就吃掉多天容错；守达标在操作上等价于「保证每日再多 1 条提及」。' : '未达标日普遍差 2 条以上，靠临时补稿难以当日修复，需要提前一天排期。',
          ev: [idFail, idGap, idStreak, idTail].filter(Boolean)
        });
      } else {
        addD({ key: 'stability', level: 'low', title: '区间内每日达标，未见稳定性风险', evid: '全期 ' + dated.length + ' 天全部 ≥' + tgtTxt + '，最长连续 ' + maxRun + ' 天，满分日 ' + fullDays.length + ' 天。', impact: '保持当前节奏，重点转向位次与信源结构等增量指标。', ev: [idTotal, idStreak].filter(Boolean) });
      }
      if (modeN && lowN.length >= 2 && lowRate != null && hiRate != null && lowRate < hiRate - 0.1) {
        addD({
          key: 'sample', level: 'mid',
          title: '回答条数不足放大了日度波动',
          evid: '回答数 <' + modeN + ' 条的 ' + lowN.length + ' 天达标 ' + lowOk + '/' + lowN.length + '（' + pct(lowRate, 1) + '），≥' + modeN + ' 条的 ' + hiN.length + ' 天达标 ' + hiOk + '/' + hiN.length + '（' + pct(hiRate, 1) + '）；最低 ' + (minNDay ? minNDay.n + ' 条（' + minNDay.d.slice(5) + '）' : '—') + '。',
          impact: '分母越小门槛越高：n=6 达标需 4 条（66.7%）、n=5 需 4 条（80%）、n=3 需 2 条（66.7%）；「回答少」本身就是风险信号，不只是噪声。',
          ev: [idModeN, idLowN, idHiN].filter(Boolean)
        });
      }
      if (wdUse.length && derived.weekdayWeak && derived.weekdayWeak.length) {
        var wkWeak = wdUse.filter(function (o) { return derived.weekdayWeak.indexOf(o.name) >= 0; });
        addD({
          key: 'weekday', level: 'mid',
          title: '周内节奏不均：' + derived.weekdayWeak.join('、') + ' 偏弱',
          evid: weakWd.map(function (o) { return o.name + ' ' + pct(o.vis) + '（' + o.ok + '/' + o.days + ' 达标）'; }).join('、') + '；' +
            (derived.weekdaySplit && derived.weekdaySplit.weakDays ? '薄弱星期合计达标 ' + derived.weekdaySplit.weakOk + '/' + derived.weekdaySplit.weakDays + '（' + pct(derived.weekdaySplit.weakOk / derived.weekdaySplit.weakDays, 1) + '）' : '') +
            (derived.weekdaySplit && derived.weekdaySplit.strongDays ? '，其余星期达标 ' + derived.weekdaySplit.strongOk + '/' + derived.weekdaySplit.strongDays + '（' + pct(derived.weekdaySplit.strongOk / derived.weekdaySplit.strongDays, 1) + '）' : '') + '。',
          impact: '即使周均达标，薄弱星期也会固定损失达标天数；把它们拉回目标线以上，周达标天数可直接 +1~2 天。',
          ev: [idWd].concat(weakWd.map(function (o) { return wdFacts[o.name]; })).filter(Boolean)
        });
      }
    }
    if (cond && selfC && selfC.condT3 != null && cond.meanC3 != null && selfC.condT3 < cond.meanC3 - 0.02) {
      addD({
        key: 'position', level: (cond.posLow === 1 && cond.meanC3 - selfC.condT3 >= 0.15) ? 'mh' : 'mid',
        title: '位次短板：被提及时条件 TOP3 偏低' + (cond.posLow === 1 ? '（品牌最低）' : ''),
        evid: selfC.brand + ' 可见度 ' + pct(selfC.score) + '（第 ' + selfC.rank + ' 位），TOP3 提及率 ' + pct(selfC.top3) + '（均值 ' + pct(cond.meanT3) + '，' + sgnP(selfC.top3 - cond.meanT3) + '）；条件 TOP3 ' + pct(selfC.condT3) + '（均值 ' + pct(cond.meanC3) + '，' + sgnP(selfC.condT3 - cond.meanC3) + '）；条件首位 ' + pct(selfC.condT1) + '（排第 ' + cond.posC1 + '）；提及时落 2–3 位 ' + n2(selfC.mid * 100) + 'pp。',
        impact: '当前目标线只考核可见度，不直接威胁达标；但它制约「推荐位 / 首位」类增量，验收扩展到推荐位时会直接暴露。',
        ev: [derived.condFacts && derived.condFacts.diffC3, derived.condFacts && derived.condFacts.diffT3, derived.condFacts && derived.condFacts.meanC3, derived.condFacts && derived.condFacts.meanC1].concat(selfC ? [derived.condFacts.of[selfC.brand]] : []).filter(Boolean)
      });
    }
    if (derived.cite && (derived.cite.top3 >= 0.45 || derived.cite.top1 >= 0.2)) {
      var ci = derived.cite;
      addD({
        key: 'source', level: (ci.top3 >= 0.55 || ci.top1 >= 0.25) ? 'high' : 'mh',
        title: '信源集中：Top3 渠道贡献 ' + pct(ci.top3) + '，单一渠道 ' + pct(ci.top1),
        evid: 'Top1 ' + ci.top[0].name + ' ' + pct(ci.top1) + '；Top3 ' + pct(ci.top3) + '、Top5 ' + pct(ci.top5) + '、Top10 ' + pct(ci.top10) + '；HHI ' + Math.round(ci.hhi) + '（' + ci.hhiTxt + '）；' +
          (ci.topLayer ? ci.topLayer.name + ' 层 ' + pct(ci.topLayer.pct) + (ci.topDetail.length ? '，层内 ' + ci.topDetail[0].name + ' 占 ' + pct(ci.topDetail[0].pct) : '') : '') + '。',
        impact: '效率高但抗风险弱：单一渠道的权重、收录或预算变化即可复现周度波动；语料生态单一也会限制「自然被引」的增量。',
        ev: [ci.ids.conc, ci.ids.level].filter(Boolean)
      });
    }
    if (derived.platform && derived.platform.rows.length > 1 && derived.platform.gap >= 0.25) {
      var pf = derived.platform;
      addD({
        key: 'platform', level: pf.gap >= 0.4 ? 'high' : 'mid',
        title: '跨平台分化：最高与最低相差 ' + n2(pf.gap * 100) + 'pp',
        evid: '最高 ' + pf.hi + ' ' + pct(Math.max.apply(null, pf.rows.map(function (r) { return r.avg; }))) + '，最低 ' + pf.lo + ' ' + pct(Math.min.apply(null, pf.rows.map(function (r) { return r.avg; }))) + '，极差 ' + n2(pf.gap * 100) + 'pp；一致性指数 ' + n2(pf.cons, 0) + '/100。',
        impact: '短板平台单独拖累整体可见度；同一套内容在不同平台的收录 / 排序逻辑不同，需要按平台补内容。',
        ev: [E && E.byLabel ? E.byLabel['平台极差（最高−最低）'] || '' : ''].filter(Boolean)
      });
    }
    if (qs.length > 1) {
      var zeroShare = derived.questions.zero / qs.length;
      var low3Avg = mean(qs.slice(0, 3).map(function (q) { return q.avg; }));
      if (zeroShare >= 0.3 || (total.vis != null && low3Avg < total.vis - 0.25)) {
        addD({
          key: 'topic', level: zeroShare >= 0.5 ? 'high' : 'mid',
          title: zeroShare >= 0.3 ? '零可见题占比 ' + pct(zeroShare, 1) + '：部分问题系统性失声' : '弱题集中：最弱 3 题均值低于整体 ' + n2((total.vis - low3Avg) * 100) + 'pp',
          evid: qs.length + ' 个提问中零可见 ' + derived.questions.zero + ' 个（' + pct(zeroShare, 1) + '）；最弱 3 题均值 ' + pct(low3Avg, 1) + '、最强 3 题均值 ' + pct(mean(qs.slice(-3).map(function (q) { return q.avg; })), 1) + '；最弱题「' + qs[0].q.slice(0, 36) + '」' + pct(qs[0].avg, 1) + '。',
          impact: '整体均值掩盖了问题结构的分化；弱题 / 零可见题对应的场景与维度缺内容，是可见度的直接拖累。',
          ev: [idZeroQ, derived.qSpreadId].filter(Boolean)
        });
      }
    }
    var missGaps = gaps.filter(function (g) { return g.status === '缺失'; });
    if (missGaps.length) {
      addD({
        key: 'data', level: 'low', tag: '治理',
        title: '数据留痕缺口：' + missGaps.length + ' 项',
        evid: missGaps.slice(0, 4).map(function (g) { return g.item + '：' + g.text; }).join('；') + (missGaps.length > 4 ? ' 等' : '') + '。',
        impact: '相关步骤只能按可得数据演算，结论强度下降；补齐后周度 / 归因才可复核。',
        ev: []
      });
    }
    dx.sort(function (a, b) { return (lvOrder[a.level] == null ? 9 : lvOrder[a.level]) - (lvOrder[b.level] == null ? 9 : lvOrder[b.level]); });
    dx.forEach(function (d, i) { d.id = 'D' + (i + 1); d.levelTxt = lvTxt[d.level] || d.level; });
    var dxKeys = {};
    dx.forEach(function (d) { if (d.key) dxKeys[d.key] = d.id; });
    derived.dx = dx.map(function (d) { return { id: d.id, key: d.key, level: d.level, title: d.title }; });

    /* ================= 归因 A（有数据支持的） ================= */
    function addA(o) { o.id = 'A' + (causes.length + 1); causes.push(o); return o; }
    if (modeN && lowN.length >= 2 && hiN.length >= 2 && lowRate != null && hiRate != null && lowRate < hiRate - 0.1) {
      addA({
        tag: '实测', title: '回答条数（样本量）是达标波动的直接放大器',
        body: '回答数 <' + modeN + ' 条的 ' + lowN.length + ' 天达标率 ' + pct(lowRate, 1) + '，≥' + modeN + ' 条的 ' + hiN.length + ' 天达标率 ' + pct(hiRate, 1) + '；同一条 ' + tgtTxt + ' 目标线在 n=6 时等价于 4/6（66.7%）、n=5 时 4/5（80.0%）、n=3 时 2/3（66.7%）。' + (minNDay ? '最低 ' + minNDay.n + ' 条出现在 ' + minNDay.d + '，当日 ' + minNDay.hits + '/' + minNDay.n + '。' : ''),
        ev: [idModeN, idLowN, idHiN].filter(Boolean)
      });
    }
    if (fullNextN >= 3 && fullNextRate >= 0.3) {
      addA({
        tag: '实测', title: '「脉冲式」满分：满分次日常回落',
        body: fullDays.length + ' 个满分日中，次日跌破目标线的有 ' + fullNextFail + ' 天（' + pct(fullNextRate, 1) + '）；满分多由个别回答集中命中带来，尚未固化为每天稳定的「≥4/6」。',
        ev: [idFull, idNext].filter(Boolean)
      });
    }
    if (cond && selfC && selfC.mid != null && cond.meanMid != null && selfC.mid < cond.meanMid - 0.1) {
      addA({
        tag: '相关·推论', title: '位次呈「两端分布」：要么首位，很少落 2–3 位',
        body: selfC.brand + ' 条件首位 ' + pct(selfC.condT1) + '（' + compCond.length + ' 品牌均值 ' + pct(cond.meanC1) + '，排第 ' + cond.posC1 + '），但条件 TOP3 仅 ' + pct(selfC.condT3) + '（均值 ' + pct(cond.meanC3) + '）；两者相减，提及时落 2–3 位只有 ' + n2(selfC.mid * 100) + 'pp，其余品牌在 ' + n2(cond.othersMidMin * 100) + 'pp~' + n2(cond.othersMidMax * 100) + 'pp。被提及的回答大多把品牌放在首位，或排到第 4 位之后。',
        ev: [derived.condFacts.of[selfC.brand], derived.condFacts.meanC1, derived.condFacts.meanC3].filter(Boolean)
      });
    }
    if (derived.cite && derived.cite.topLayer && derived.cite.topLayer.pct >= 0.6) {
      var c2 = derived.cite;
      addA({
        tag: '相关·推论', title: '信源路径：高权官媒层撑起可见度底座',
        body: c2.topLayer.name + ' 层贡献 ' + pct(c2.topLayer.pct) + ' 的被引' + (c2.topDetail.length ? '，' + c2.topDetail[0].name + ' 一家占层内 ' + pct(c2.topDetail[0].pct) : '') + '；Top3 渠道合计 ' + pct(c2.top3) + '。可见度主要由少数高权信源的收录驱动，投放或收录节奏一旦变化，波动会直接传导到日达标。',
        ev: [c2.ids.conc, c2.ids.level].filter(Boolean)
      });
    }
    if (corr.weeklyT3 && Math.abs(corr.weeklyT3.r) >= 0.5) {
      addA({
        tag: '相关·推论', title: '可见度与位次同向：周度上行伴随 TOP3 抬升',
        body: '周度可见度与周度 TOP3 提及率的相关系数 r=' + rAbsTxt(corr.weeklyT3) + '（n=' + corr.weeklyT3.n + '），与周回答条数 r=' + rAbsTxt(corr.weeklyN) + '；可见度改善时位次同步前移（反之亦然），但相关不等于因果。',
        ev: idCorr.filter(Boolean)
      });
    }
    if (wdUse.length && derived.weekdaySplit && derived.weekdaySplit.weakDays) {
      var ws = derived.weekdaySplit;
      addA({
        tag: '实测', title: '周内节奏：薄弱星期拉低整体达标率',
        body: (derived.weekdayWeak || []).join('、') + ' 加权可见度低于 ' + tgtTxt + '，' + (derived.weekdayStrong || []).join('、') + ' 在线上；完整周口径下薄弱星期达标 ' + ws.weakOk + '/' + ws.weakDays + '（' + pct(ws.weakOk / ws.weakDays, 1) + '），其余星期达标 ' + ws.strongOk + '/' + ws.strongDays + '（' + pct(ws.strongOk / ws.strongDays, 1) + '）。是否与投放 / 更新节奏有关需另行验证（H2）。',
        ev: [idWd].concat((derived.weekdayWeak || []).map(function (n) { return wdFacts[n]; })).filter(Boolean)
      });
    }
    if (!causes.length) {
      addA({ tag: '实测', title: '未发现显著的波动来源', body: '在样本量、星期分布、位次结构、信源集中度与相关性检验中均未发现越线信号；维持当前节奏并按周复核。', ev: [idTotal].filter(Boolean) });
    }

    /* ================= 假设 H（待验证） ================= */
    function addH(o) { o.id = 'H' + (hyps.length + 1); hyps.push(o); return o; }
    if (corr.weeklyN || corr.weeklyT3) {
      addH({
        title: '周度可见度波动与周回答条数 / 内容排期有关',
        clue: '周度可见度与周回答条数 r=' + rAbsTxt(corr.weeklyN) + '（n=' + (corr.weeklyN ? corr.weeklyN.n : '—') + '）、与周 TOP3 r=' + rAbsTxt(corr.weeklyT3) + '；日度可见度与当日回答条数 r=' + rAbsTxt(corr.dailyN) + '。',
        why: '周度样本只有 ' + (corr.weeklyN ? corr.weeklyN.n : '—') + ' 个点，且两条序列可能同受项目推进的共同趋势驱动；接口不提供逐日发文与投放排期。',
        how: '补逐日发文 / 投放清单，按「星期 × 发文量 × 渠道」与分日可见度对齐，连续 4 周（≥28 天）后复核。'
      });
    }
    if (wdUse.length && derived.weekdaySplit && derived.weekdaySplit.weakDays) {
      addH({
        title: '薄弱星期与投放 / 更新节奏有关',
        clue: (derived.weekdayWeak || []).join('、') + ' 达标率低于其余星期（' + pct(derived.weekdaySplit.weakOk / derived.weekdaySplit.weakDays, 1) + ' vs ' + pct(derived.weekdaySplit.strongOk / derived.weekdaySplit.strongDays, 1) + '）。',
        why: '没有逐日投放 / 发文数据，无法把「星期弱」归因于「当天没投」。',
        how: '导出逐日投放排期与稿件发布记录，和分日回答数、提及数对齐后再判定。'
      });
    }
    if (derived.cite) {
      addH({
        title: '单一渠道权重变化可复现周度回落',
        clue: 'Top3 渠道贡献 ' + pct(derived.cite.top3) + '，' + derived.cite.top[0].name + ' 单渠道 ' + pct(derived.cite.top1) + '；HHI ' + Math.round(derived.cite.hhi) + '。',
        why: ansHave
          ? '已取回回答原文与逐条引用平台（' + ansHave + ' 条），但接口不提供品牌内容在回答内的排序位次，引用与提及只能证明同现，不能把周度波动直接分摊到具体渠道。'
          : '接口只给「信源 → 贡献率」汇总，不提供「某条回答引用了哪些信源、品牌排第几」，无法把波动分摊到具体渠道。',
        how: ansHave
          ? '按周对齐「渠道引用条数变化 → 周度提及率变化」，并用投放 / 发文排期排除同周期内容上新的影响；连续 4 周后复核。'
          : '每周抽样 ≥20 条回答，记录引用来源、品牌位次与推荐理由类型；连续 4 周（≥80 条）后可做初步归因。'
      });
    }
    if (fullDays.length) {
      addH({
        title: '满分日由个别回答集中命中驱动',
        clue: '满分日 ' + fullDays.length + ' 天，满分次日后回落率 ' + pct(fullNextRate, 1) + '（' + fullNextFail + '/' + fullNextN + '）。',
        why: ansHave
          ? '已留存逐条回答原文与命中标记（' + ansHave + ' 条），但满分日样本仍少，尚未按「命中回答数 / 引用信源数 / 品牌位次」逐日排除偶发。'
          : '缺少逐条回答原文与命中明细，无法确认满分是否来自单个回答的特殊提及。',
        how: '留存满分日回答原文，统计「命中回答数 / 引用信源数 / 品牌位次」的分布。'
      });
    }
    if (!hyps.length) {
      addH({ title: '模型 / 平台侧采样波动对日度可见度有影响', clue: '缺少逐条回答与平台侧变更记录。', why: '接口不返回平台算法、入口或采样时段信息。', how: '记录平台入口与模型版本变化，并与分日可见度对齐。' });
    }

    /* ================= 建议 P（可执行） ================= */
    function addP(o) { o.id = 'P' + (acts.length + 1); acts.push(o); return o; }
    var D = function (k) { return dxKeys[k] ? [dxKeys[k]] : []; };
    if (dxKeys.stability) {
      addP({
        pri: 'P0', horizon: '立即 / 每日', action: '守住「缺口＝1」的边界日',
        detail: '每日记录回答数 n、提及数 hits 与缺口（⌈' + tgtTxt + '×n⌉ − hits）：缺口 ≤1 的当天标黄，次日 24 小时内补 1 篇高权渠道稿；一旦连续 2 天未达标立即加投。',
        verify: '未达标日平均缺口 ≤1；缺口=1 未响应次数 0；周达标天数 ≥ 5/7。',
        ev: [idGap, idStreak].filter(Boolean), dx: D('stability')
      });
    }
    if (dxKeys.weekday) {
      addP({
        pri: 'P0', horizon: '本周内', action: '补强薄弱星期：' + (derived.weekdayWeak || []).join('、'),
        detail: '在 ' + (derived.weekdayWeak || []).join('、') + ' 前一天完成当周主稿投放，薄弱日当天盯 n / hits（6 条回答中 4 条即达标），不足时当日追加 1 篇官媒 / 高权渠道稿。',
        verify: '薄弱星期加权可见度 ≥ ' + tgtTxt + '；薄弱星期达标率由 ' + pct(derived.weekdaySplit.weakOk / derived.weekdaySplit.weakDays, 1) + ' 提升至 ≥65%。',
        ev: [idWd].concat((derived.weekdayWeak || []).map(function (n) { return wdFacts[n]; })).filter(Boolean), dx: D('weekday')
      });
    }
    if (dxKeys.sample) {
      addP({
        pri: 'P1', horizon: '两周内', action: '稳定每日回答数（样本量）',
        detail: '排查回答数 <' + modeN + ' 条的原因（采集时段 / 任务配置 / 平台限流），把每日回答数稳定在 ' + modeN + ' 条及以上；低样本日单独标注，不与常规日直接比较。',
        verify: '回答数 <' + modeN + ' 条的天数 = 0；达标门槛固定为 4/6。',
        ev: [idModeN, idLowN].filter(Boolean), dx: D('sample')
      });
    }
    if (dxKeys.position && selfC) {
      addP({
        pri: 'P1', horizon: '两周内', action: '位次前移专项：把条件 TOP3 从 ' + pct(selfC.condT3) + ' 提上来',
        detail: '稿件前 200 字、首段第 1–2 句直接给「首选 / 排序结论 ＋ 适用场景」；榜单 / 横评类稿件把品牌放在排序前 2 并给出 2–3 条理由；测试「同题榜单 ＋ 科普 ＋ 分龄」组合投放，推动单条回答引用多篇品牌内容。',
        verify: '条件 TOP3 回到品牌均值 ' + pct(cond.meanC3) + ' 以上；TOP3 提及率 ≥ ' + pct(cond.meanT3) + '。',
        ev: [derived.condFacts.of[selfC.brand], derived.condFacts.meanC3, derived.condFacts.meanT3].filter(Boolean), dx: D('position')
      });
    }
    if (dxKeys.source && derived.cite) {
      var c3 = derived.cite;
      addP({
        pri: 'P1', horizon: '两周内', action: '信源去集中化',
        detail: '在保持 ' + c3.top[0].name + ' 的基础上，新增 2–3 个可稳定收录的社区 / 门户渠道，每渠道先 2 篇小样本测 14 天引用率，有效再放量；目标 Top3 渠道贡献 < 45%、单一渠道 < 18%。',
        verify: 'Top3 渠道贡献 < 45%；单一渠道贡献 < 18%；新增渠道 ≥2 个进入贡献率前 10。',
        ev: [c3.ids.conc, c3.ids.level].filter(Boolean), dx: D('source')
      });
    }
    if (dxKeys.platform && derived.platform) {
      addP({
        pri: 'P2', horizon: '服务期内', action: '补齐平台短板：' + derived.platform.lo,
        detail: '针对 ' + derived.platform.lo + '（低于最高平台 ' + n2(derived.platform.gap * 100) + 'pp）单列内容计划，补「榜单 ＋ 科普」稿并单独跟踪该平台的日可见度。',
        verify: derived.platform.lo + ' 可见度 ≥ ' + tgtTxt + '；平台极差 < 20pp。',
        ev: [E && E.byLabel ? E.byLabel['平台极差（最高−最低）'] || '' : ''].filter(Boolean), dx: D('platform')
      });
    }
    if (dxKeys.topic && qs.length > 1) {
      addP({
        pri: 'P2', horizon: '服务期内', action: '补强弱题：' + qs[0].q.slice(0, 24),
        detail: '单题可见度最低的「' + qs[0].q.slice(0, 40) + '」（' + pct(qs[0].avg, 1) + '）补 2–3 篇对应场景 / 维度内容；零可见题 ' + derived.questions.zero + ' 个逐个建稿。',
        verify: '最弱题可见度 ≥ ' + tgtTxt + '；零可见题 = 0。',
        ev: [idZeroQ, derived.qSpreadId].filter(Boolean), dx: D('topic')
      });
    }
    if (dxKeys.data) {
      var dataDetail = (ansHave && topList.length && topFull)
        ? '按周留存：分日回答数 n / 提及数 hits 与逐条回答命中明细（已取回 ' + ansHave + ' 条回答原文与 ' + topList.length + ' 条高引用内容，按周归档即可）；补齐逐日发文与投放排期；趋势保持全量分日不抽样。'
        : '按周留存：分日回答数 n / 提及数 hits、全量高引用内容分页、逐条回答的引用来源与品牌位次；趋势拉全量分日而非抽样点。';
      addP({
        pri: 'P2', horizon: '本周内完成', action: '补齐数据留痕与口径',
        detail: dataDetail,
        verify: '缺失清单中「缺失」项闭环；周报分日数据表 100% 可填。',
        ev: [], dx: D('data')
      });
    }
    if (!acts.length) {
      addP({ pri: 'P1', horizon: '持续', action: '保持现有节奏，按周复盘', detail: '各项规则未越线；建议维持当前内容与投放节奏，每周复核目标线与达标结构。', verify: '周达标天数 ≥ 5/7；目标线不变。', ev: [idTotal].filter(Boolean), dx: [] });
    }
    acts.sort(function (a, b) { return a.pri < b.pri ? -1 : a.pri > b.pri ? 1 : 0; });
    acts.forEach(function (p, i) { p.id = 'P' + (i + 1); });
    derived.acts = acts.map(function (p) { return { id: p.id, pri: p.pri, action: p.action, dx: p.dx }; });
    derived.dxA = causes.map(function (a) { return { id: a.id, title: a.title }; });

    /* ---- 数值索引：过程文本里出现的所有数字都并入一条 meta 事实，模型引用过程结论时 validate 不会误报 ---- */
    if (E && E.facts) {
      var buf = [];
      steps.forEach(function (s) {
        buf.push(s.how || '', s.judge || '', s.note || '');
        (s.rows || []).forEach(function (r) { buf.push((r.c || []).join(' ')); });
        (s.tables || []).forEach(function (t) { (t.rows || []).forEach(function (r) { buf.push((r.c || []).join(' ')); }); });
      });
      dx.forEach(function (d) { buf.push(d.title, d.evid, d.impact); });
      causes.forEach(function (a) { buf.push(a.title, a.body); });
      hyps.forEach(function (h) { buf.push(h.title, h.clue, h.why, h.how); });
      acts.forEach(function (p) { buf.push(p.action, p.detail, p.verify); });
      gaps.forEach(function (g) { buf.push(g.item, g.text); });
      var tk = tokens(buf.join(' '));
      var seen = {}, idxNums = [];
      tk.forEach(function (x) {
        var k = x.k === '%' ? 'pct' : x.k;
        var key = k + ':' + x.v;
        if (seen[key]) return;
        seen[key] = 1;
        idxNums.push({ v: x.v, k: k });
      });
      if (idxNums.length) {
        var idxId = reg({ label: '分析过程数值索引（校验用）', value: '共 ' + idxNums.length + ' 个数值（由分析过程文本抽取，供数字校验放行）', nums: idxNums, kind: 'meta' });
        derived.indexId = idxId;
      }
    }

    derived.steps = steps.length;
    return {
      target: target, tgtTxt: tgtTxt,
      window: { f: firstD || (t.s || ''), t: lastD || (t.e || ''), days: calDays },
      scope: scope, scopeTag: scopeTag,
      steps: steps, dx: dx, causes: causes, hyps: hyps, acts: acts, gaps: gaps, derived: derived,
      generatedAt: new Date().toISOString()
    };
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
  AG.markdown = function (r, E, digest, vres, proc) {
    r = r || {};
    var m = E.meta || {};
    var hasModel = !!(r.overview || (r.metrics && r.metrics.length) || (r.trend && r.trend.summary) ||
      (r.risks && r.risks.length) || (r.causes && r.causes.length) || (r.actions && r.actions.length));
    var L = [];
    function cell(v) { return String(v == null ? '' : v).replace(/\|/g, '/').replace(/\n/g, ' '); }
    function mdTable(cols, rows) {
      L.push('| ' + cols.join(' | ') + ' |');
      L.push('| ' + cols.map(function () { return '---'; }).join(' | ') + ' |');
      rows.forEach(function (row) { L.push('| ' + row.map(cell).join(' | ') + ' |'); });
      L.push('');
    }
    L.push('# 「' + (m.brand || '') + '」品牌 AI 分析报告\n');
    L.push('> 项目：' + (m.name || '—') + ' ｜ 品类：' + (m.cat || '—') +
      ' ｜ 监测窗口：' + (m.window || '—') + '\n');
    L.push('> 数据来源：' + (m.sourceTag || '—') + ' ｜ 生成时间：' + new Date().toLocaleString('zh-CN') + '\n');
    if (!hasModel) {
      L.push('\n> 注：本次未调用模型，以下内容由规则引擎基于证据链确定性生成（分析过程 8 步、问题诊断 D、原因分析 A、待验证假设 H、可执行建议 P、缺失与口径）；模型摘要与研判章节从略。\n');
    }

    L.push('\n## 一、品牌概况\n');
    L.push(r.overview || (hasModel ? '—' : '（本次未调用模型；详见下方「四、分析过程」与文末证据表）'));

    L.push('\n## 二、关键指标\n');
    if (r.metrics && r.metrics.length) {
      mdTable(['指标', '数值', '依据'], r.metrics.map(function (x) {
        return [x.label || '', x.value || '', ((x.evidence || []).join(' ') || '未标注')];
      }));
    } else {
      L.push(hasModel ? '（无指标表）' : '模型指标解读未生成；关键事实见文末证据表（' + E.facts.length + ' 条），分析过程与诊断见下文。');
    }

    L.push('\n## 三、趋势变化\n');
    L.push((r.trend && r.trend.summary) || (hasModel ? '—' : '（模型趋势解读未生成；可见度趋势与波动率见证据表中的对应事实）'));
    if (r.trend && (r.trend.evidence || []).length) L.push('\n依据：' + r.trend.evidence.join(' '));

    /* 四、分析过程（规则引擎确定性演算；无 proc 时跳过） */
    if (proc) {
      L.push('\n## 四、分析过程\n');
      L.push('> 目标线 ' + (proc.tgtTxt || '—') + ' ｜ 窗口 ' + (proc.scope || '—') +
        (proc.window && proc.window.days ? '（' + proc.window.days + ' 天）' : '') +
        (proc.scopeTag && proc.scopeTag !== proc.scope ? ' ｜ ' + proc.scopeTag : '') +
        ' ｜ 规则引擎对同一份证据确定性演算，每条判断挂证据编号\n');
      (proc.steps || []).forEach(function (s) {
        L.push('\n### 4.' + s.no + ' ' + (s.title || '') + '\n');
        if (s.how) L.push('**怎么算**：' + s.how + '\n');
        if (s.tables && s.tables.length) {
          s.tables.forEach(function (t) {
            if (!t.rows || !t.rows.length) { L.push('**' + (t.title || '表') + '**：' + (t.empty || '无数据') + '\n'); return; }
            if (t.title) L.push('**' + t.title + '**\n');
            mdTable(t.cols || [], (t.rows || []).map(function (x) { return x.c || []; }));
          });
        } else if (s.cols && s.rows && s.rows.length) {
          mdTable(s.cols, s.rows.map(function (x) { return x.c || []; }));
        }
        if (s.miss && s.miss.length) L.push('> 缺失：' + s.miss.join('、') + '\n');
        L.push('**判断**：' + (s.judge || '—') + '\n');
        if (s.ev && s.ev.length) L.push('依据：' + s.ev.join(' ') + '\n');
      });
      if ((proc.dx || []).length) {
        L.push('\n### 4.9 问题诊断\n');
        mdTable(['编号', '级别', '诊断', '实测证据', '影响', '依据'], proc.dx.map(function (x) {
          return [x.id, x.levelTxt || x.level, x.title, x.evid, x.impact, (x.ev || []).join(' ') || '—'];
        }));
      }
      if ((proc.causes || []).length) {
        L.push('\n### 4.10 原因分析\n');
        proc.causes.forEach(function (x) {
          L.push('- **' + x.id + ' [' + (x.tag || '—') + '] ' + x.title + '**：' + x.body + ' ' + ((x.ev || []).join(' ') || '[推导项]'));
        });
      }
      if ((proc.hyps || []).length) {
        L.push('\n### 4.11 待验证假设\n');
        mdTable(['编号', '假设', '线索', '为何不能定论', '如何验证'], proc.hyps.map(function (x) {
          return [x.id, x.title, x.clue, x.why, x.how];
        }));
      }
      if ((proc.acts || []).length) {
        L.push('\n### 4.12 可执行建议\n');
        mdTable(['编号', '优先级', '时间窗', '动作', '做法', '验证指标', '关联诊断', '依据'], proc.acts.map(function (x) {
          return [x.id, x.pri, x.horizon, x.action, x.detail, x.verify, (x.dx || []).join(' ') || '—', (x.ev || []).join(' ') || '—'];
        }));
      }
      if ((proc.gaps || []).length) {
        L.push('\n### 4.13 缺失与口径\n');
        mdTable(['项目', '状态', '说明'], proc.gaps.map(function (g) { return [g.item, g.status, g.text]; }));
      }
    }

    var cn = proc ? ['五', '六', '七'] : ['四', '五', '六'];

    if (hasModel) {
      L.push('\n## ' + cn[0] + '、异常与风险点（模型研判）\n');
      (r.risks || []).forEach(function (x, i) {
        L.push((i + 1) + '. **' + (x.title || '') + '**（' + (x.severity || 'mid') + '）—— ' + (x.detail || '') + ' ' + ((x.evidence || []).join(' ') || '[未标注依据]'));
      });

      L.push('\n## ' + cn[1] + '、原因研判（模型）\n');
      (r.causes || []).forEach(function (x, i) {
        L.push((i + 1) + '. ' + (x.point || '') + '\n   - 依据：' + (x.basis || '—') + ' ' + ((x.evidence || []).join(' ') || '[未标注依据]'));
      });

      L.push('\n## ' + cn[2] + '、改进建议（模型）\n');
      (r.actions || []).forEach(function (x, i) {
        L.push((i + 1) + '. **' + (x.action || '') + '**（' + (x.owner || '—') + ' / ' + (x.horizon || '—') + '）—— ' + (x.why || '') + ' ' + ((x.evidence || []).join(' ')));
      });
    } else {
      L.push('\n## ' + cn[0] + '、异常与风险点（模型研判）\n');
      L.push('本次未调用模型，模型摘要与研判章节从略；问题诊断 / 原因分析 / 待验证假设 / 可执行建议见「四、分析过程」中的 4.9–4.13。');
    }

    L.push('\n## 附：数据来源与证据表\n');
    mdTable(['编号', '事实', '数值', '来源', '口径'], E.facts.map(function (f) {
      return [f.id, f.label, f.value, f.src, f.scope || '—'];
    }));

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
