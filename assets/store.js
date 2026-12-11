/* store.js — 数据访问 / 派生指标 / 格式化 / 通用 UI 片段 */
(function () {
  'use strict';

  var CORE = window.__CORE__ || { meta: {}, tasks: [], cats: [] };
  var DETAIL = window.__DETAIL__ || null;
  var CITE = window.__CITE__ || null;
  var QA = window.__QA__ || null;
  var AIR = window.__AI__ || null;
  var loading = null;
  var loadingCite = null;
  var loadingQA = null;
  var loadingAI = null;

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
  var VER = '121';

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
    arrow: 'M3 8h10M9 4l4 4-4 4',
    info: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 3v.01M8 7v4'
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
  S.diagnose = function (t, d) {
    var out = [];
    var lv = S.level(t.vis);
    var catAvg = t.catAvg != null ? t.catAvg : 0;
    var diff = (t.vis || 0) - catAvg;

    out.push('「' + t.brand + '」当前 AI 可见度 <b>' + pct(t.vis) + '</b>，在「' + t.cat + '」品类 ' +
      (t.catN || 1) + ' 个监控项目中位列第 <b>' + (t.catRank || '—') + '</b>，' +
      '高于/低于品类均值 ' + (diff >= 0 ? '+' : '') + (diff * 100).toFixed(1) + 'pp，属' +
      ({ a: '领先梯队', b: '达标区间', c: '偏弱区间', d: '失声区间', na: '无数据状态' }[lv.k]) + '。');

    if (t.selfRank) {
      out.push('在竞品集合中排名第 <b>' + t.selfRank + '</b> 位' +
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

    var td = S.trendDir(t.slope);
    if (t.slope != null) {
      out.push('监测区间内可见度趋势' + td.txt +
        '（斜率 ' + (t.slope >= 0 ? '+' : '') + (t.slope * 100).toFixed(2) + 'pp/期，波动率 ' +
        (t.vol != null ? (t.vol * 100).toFixed(2) : '—') + '）。');
    }
    return out;
  };

  window.S = S;
})();
