/* view-qa.js — AI 问答表现：问题 × 平台矩阵 + 回答原文（支持时间 / 平台 / 项目筛选） */
(function () {
  'use strict';

  var state = {
    taskId: 0, q: -1, plat: '', showAll: false, hardPage: 1,
    plats: [], date: { p: 'all', f: '', t: '' }
  };

  function pct(v, d) {
    if (v == null) return '—';
    return (v * 100).toFixed(d == null ? 1 : d) + '%';
  }
  function clip(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function mean(a) {
    return a && a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0;
  }
  function heatColor(v) {
    var t = Math.min(1, (v || 0) / 0.6);
    return 'rgba(43,108,240,' + (0.06 + t * 0.84).toFixed(2) + ')';
  }

  /* ---------------- 入口 ---------------- */
  function render(root, params) {
    var tid = params.get('task') ? +params.get('task') : 0;
    /* ?len=N 直达：把时长换算成区间，非法值回落「不限」 */
    state.date = S.dateFromParams(params);
    root.innerHTML = '<div class="page-head fade"><div><h1>AI 问答表现</h1>' +
      '<p>正在加载问答明细…</p></div></div>' +
      '<div class="loading"><div class="spin"></div>读取问答数据</div>';

    S.loadQA().then(function (Q) {
      var meta = Q.meta || {};
      if (!meta.tasks) {
        root.innerHTML = '<div class="page-head"><div><h1>AI 问答表现</h1></div></div>' +
          S.empty('暂无问答数据', '本次抓取未取回答辩明细。');
        return;
      }
      state.taskId = tid && Q.tasks[tid] ? tid : 0;
      state.q = -1;
      paint(root);
    }).catch(function () {
      root.innerHTML = S.empty('问答数据加载失败', '请通过本地 HTTP 服务打开本页。');
    });
  }

  /* ---------------- 筛选范围 ---------------- */
  function scopeIds(Q) {
    var ids = [];
    S.tasks.forEach(function (t) {
      if (!Q.tasks[t.id]) return;
      if (!S.inRange(t, state.date.f, state.date.t)) return;
      ids.push(t.id);
    });
    return ids;
  }

  function platsUsed(Q) {
    var seen = {};
    Object.keys(Q.tasks).forEach(function (id) {
      (Q.tasks[id].cells || []).forEach(function (c) { seen[c[1]] = 1; });
    });
    return S.allPlatforms().filter(function (p) { return seen[p]; });
  }

  /* ---------------- 页面骨架 ---------------- */
  function paint(root) {
    var Q = S.qaAll();
    var meta = Q.meta || {};
    var list = S.tasks.filter(function (t) { return Q.tasks[t.id]; });
    var cur = state.taskId ? S.task(state.taskId) : null;
    var allP = platsUsed(Q);

    var taskOpts = [{ v: 0, l: '全库视图 · ' + list.length + ' 个项目', s: '跨项目汇总' }].concat(
      list.map(function (t) {
        return { v: t.id, l: t.brand, s: t.cat + (t.vis == null ? '' : ' · ' + pct(t.vis, 0)) };
      }));

    var f = S.filters([
      { k: 'task', t: 'select', icon: 'eye', value: state.taskId, options: taskOpts, ph: '搜索品牌 / 品类 / 项目…', width: 190 },
      { k: 'plat', t: 'multi', icon: 'module', value: state.plats, all: '全部平台',
        options: allP.map(function (p) { return { v: p, l: p }; }), ph: '搜索平台…', width: 96 },
      { k: 'date', t: 'date', value: state.date }
    ]);

    var scope = state.taskId ? 1 : scopeIds(Q).length;

    root.innerHTML =
      '<div class="page-head fade"><div><h1>AI 问答表现</h1>' +
      '<p>同一个问题，五个模型给出的答案并不一样。这里逐条拆开：谁提到了品牌、排在第几位、原文到底怎么说的、参考了哪些内容。' +
      '时间和平台都可以切换，指标按当前筛选范围重算。</p></div>' +
      '<div class="head-actions">' +
      (cur ? '<button class="btn" id="toIntent">意图分析</button>' : '') +
      '</div></div>' +
      f.html +
      '<div id="qaBody"></div>';

    var meta1 = document.createElement('div');
    meta1.className = 'fb-meta';
    meta1.style.cssText = 'font-size:11.5px;color:#8a94a6;margin:-6px 0 12px';
    meta1.innerHTML = '当前范围：<b>' + scope + '</b> 个项目 · ' +
      (state.plats.length ? '<b>' + state.plats.join(' / ') + '</b>' : '全部平台') + ' · ' +
      S.rangeMeta(state.date) +
      (S.dateActive(state.date) ? '（所选时长与项目监测窗口有无交集）' : '') +
      '　数据基准日 ' + S.dataDate();
    root.insertBefore(meta1, document.getElementById('qaBody'));

    f.bind(root, function (k, v) {
      if (k === 'task') {
        App.go('#/qa' + (+v ? '?task=' + v : ''));
        return;
      }
      if (k === 'plat') state.plats = v || [];
      if (k === 'date') state.date = S.normalizeDate(v);
      state.q = -1; state.showAll = false;
      paint(root);
    });

    var ti = document.getElementById('toIntent');
    if (ti) ti.onclick = function () { App.go('#/intent?task=' + state.taskId); };

    var body = document.getElementById('qaBody');
    if (state.taskId) paintBrand(body, Q, cur);
    else paintGlobal(body, Q);
  }

  /* ---------------- 全库聚合（可在筛选后重算） ---------------- */
  function aggGlobal(Q, ids, plats) {
    var P = plats && plats.length ? plats : platsUsed(Q);
    var qn = 0, cells = 0, zero = 0, ansN = 0;
    var platAcc = {}, qRows = [], qMap = {}, brands = {}, media = {};

    ids.forEach(function (id) {
      var r = Q.tasks[id];
      if (!r) return;
      var per = {};
      (r.cells || []).forEach(function (c) {
        if (P.indexOf(c[1]) < 0) return;
        var v = c[2] || 0;
        cells++;
        if (!v) zero++;
        var a = per[c[0]] || (per[c[0]] = { s: 0, n: 0 });
        a.s += v; a.n++;
        var g = platAcc[c[1]] || (platAcc[c[1]] = { p: c[1], v: [], t1: [], t3: [] });
        g.v.push(v);
        g.t1.push(c[3] || 0);
        g.t3.push(c[4] || 0);
      });
      qn += (r.qs || []).length;
      (r.qs || []).forEach(function (q, i) {
        var a = per[i];
        if (!a || !a.n) return;
        var avg = a.s / a.n;
        qRows.push(avg);
        var key = q.q || ('（空问题）' + id + '#' + i);
        var g = qMap[key] || (qMap[key] = { q: key, v: [], c: {}, d: q.d || '' });
        g.v.push(avg);
        if (r.c) g.c[r.c] = (g.c[r.c] || 0) + 1;
        if (!g.d && q.d) g.d = q.d;
      });
      (r.ans || []).forEach(function (a) {
        if (P.indexOf(a.p) < 0) return;
        ansN++;
        (a.br || []).forEach(function (b) { if (b) brands[b] = (brands[b] || 0) + 1; });
        (a.ci || []).forEach(function (c) { if (c && c[0]) media[c[0]] = (media[c[0]] || 0) + 1; });
      });
    });

    var plat = P.filter(function (p) { return platAcc[p]; }).map(function (p) {
      var g = platAcc[p];
      return { p: p, n: g.v.length, v: mean(g.v), t1: mean(g.t1), t3: mean(g.t3) };
    });

    var minK = ids.length >= 3 ? 3 : (ids.length >= 2 ? 2 : 1);
    var hardest = [];
    Object.keys(qMap).forEach(function (k) {
      var g = qMap[k];
      if (g.v.length < minK) return;
      var cs = Object.keys(g.c).sort(function (a, b) { return g.c[b] - g.c[a]; }).filter(Boolean).slice(0, 2);
      hardest.push({ q: g.q, avg: mean(g.v), k: g.v.length, c: cs.join(' / '), d: g.d });
    });
    hardest.sort(function (a, b) { return a.avg - b.avg || b.k - a.k; });

    var bm = Object.keys(brands).map(function (k) { return { n: k, n_c: brands[k] }; })
      .sort(function (a, b) { return b.n_c - a.n_c; }).slice(0, 80);

    var mt = 0;
    Object.keys(media).forEach(function (k) { mt += media[k]; });
    var cm = Object.keys(media).map(function (k) { return { n: k, c: media[k], p: mt ? media[k] / mt : 0 }; })
      .sort(function (a, b) { return b.c - a.c; }).slice(0, 40);

    return {
      meta: {
        tasks: ids.length, questions: qn, cells: cells, zero: zero,
        zeroRate: cells ? zero / cells : null, answers: ansN, avgVis: mean(qRows)
      },
      plat: plat, brands: bm, citeMedia: cm, hardest: hardest.slice(0, 60),
      minK: minK, plats: P
    };
  }

  /* ---------------- 全库视图 ---------------- */
  function paintGlobal(box, Q) {
    var ids = scopeIds(Q);
    var A = aggGlobal(Q, ids, state.plats);
    var m = A.meta;
    var plat = A.plat;
    var hardest = A.hardest;
    var brands = A.brands;
    var cm = A.citeMedia;
    var filtered = S.dateActive(state.date) || state.plats.length > 0;

    if (!ids.length) {
      box.innerHTML = '<div class="card">' + S.empty('该时间范围内没有监测数据',
        '当前筛选下没有项目落在所选区间，请放宽时间范围或选择「全部时间」。') + '</div>';
      return;
    }

    box.innerHTML =
      '<div class="kpis fade">' +
      S.kpi({ label: '监控问题', value: (m.questions || 0).toLocaleString(), unit: ' 条',
        sub: '覆盖 ' + (m.tasks || 0) + ' 个项目' + (filtered ? '（筛选后）' : '') }) +
      S.kpi({ label: '问题×平台触点', value: (m.cells || 0).toLocaleString(), unit: ' 个',
        sub: '每条问题在 ' + A.plats.length + ' 个模型各测一次' }) +
      S.kpi({ label: '平均可见度', value: pct(m.avgVis), color: '#2b6cf0',
        sub: filtered ? '当前筛选范围的平均水平' : '品牌被 AI 提及的平均概率' }) +
      S.kpi({ label: '零可见触点占比', value: pct(m.zeroRate), color: (m.zeroRate || 0) > 0.5 ? '#d93b3b' : '#e8901a',
        sub: (m.zero || 0).toLocaleString() + ' 个触点品牌完全没出现' }) +
      S.kpi({ label: '回答样本', value: (m.answers || 0).toLocaleString(), unit: ' 条',
        sub: '已取回原文，可逐条阅读' }) +
      S.kpi({ label: '模型数量', value: plat.length, unit: ' 个',
        sub: A.plats.map(function (p) { return p.replace('通义千问', '千问').replace('文心一言', '文心'); }).join(' / ') }) +
      '</div>' +

      '<div class="grid g2 fade" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>平台表现对比</h3>' +
      '<p>同一批问题在不同模型上的平均表现，差距即为「模型偏好」' +
      (state.plats.length ? '（仅统计已选平台）' : '') + '</p></div></div>' +
      '<div id="platBars"></div>' +
      '<div class="tbl-scroll" style="margin-top:10px"><table><thead><tr>' +
      '<th>模型</th><th class="num">平均可见度</th><th class="num">首位提及</th><th class="num">前三提及</th><th class="num">样本</th>' +
      '</tr></thead><tbody>' + plat.map(function (p) {
        return '<tr><td><b>' + S.esc(p.p) + '</b></td>' +
          '<td class="num" style="font-weight:600">' + pct(p.v) + '</td>' +
          '<td class="num">' + pct(p.t1) + '</td>' +
          '<td class="num">' + pct(p.t3) + '</td>' +
          '<td class="num" style="color:#9aa5b8">' + p.n + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>AI 都在推荐谁</h3>' +
      '<p>回答原文里被提及的品牌频次（含竞品），用于定位真实竞争面</p></div></div>' +
      '<div id="brandBars"></div></div>' +
      '</div>' +

      '<div class="grid g2 fade" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>最难的 20 个问题</h3>' +
      '<p>跨 ' + A.meta.tasks + ' 个项目平均可见度最低' +
      (A.minK > 1 ? '（至少 ' + A.minK + ' 个项目问过才入榜）' : '（当前范围项目较少，已放宽入榜门槛）') +
      ' —— 这类问题整个品类都没被 AI 答上，属于行业级内容空白</p></div></div>' +
      '<div id="hardList"></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>回答里的引用来源</h3>' +
      '<p>从回答原文中直接解析出的被引站点，可与引用分析页交叉验证</p></div></div>' +
      '<div id="citeBars"></div>' +
      '<div class="hint" style="margin-top:8px">该口径来自回答正文的 citation 字段（逐条回答级），' +
      '引用分析页则来自平台的引用率统计（项目级），两者应当高度吻合；若差异大，说明统计窗口不同。</div></div>' +
      '</div>' +

      '<div class="card fade" style="margin-top:14px"><div class="card-head"><div><h3>分析结论</h3>' +
      '<p>由规则引擎基于问题×平台矩阵与回答原文自动生成' + (filtered ? '，随筛选条件实时重算' : '') + '</p></div></div>' +
      '<div class="callout">' + conclGlobal(A).map(function (c) {
        return '<div style="margin-bottom:6px">· ' + c + '</div>';
      }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px"><div><b>口径说明</b>：' +
      '① 可见度 = 该问题在该模型上被提及的比例（同一问题多日多次采样）；' +
      '② 零可见触点 = 该「问题×平台」触点可见度为 0（品牌一次都没被提到）；' +
      '③ 回答原文为平台真实抓取的 AI 输出（含截图），非二次生成；' +
      '④ 提及品牌从回答正文解析，可能包含品牌别名，未做完全归一；' +
      '⑤ 时间筛选按「项目监测窗口与所选区间是否有交集」圈定项目，项目内部指标仍为完整窗口口径（原站不提供按日切片的问题级数据）。</div></div>' +
      '</div>';

    Chart.bars(document.getElementById('platBars'),
      plat.map(function (p) { return { label: p.p, value: (p.v || 0) * 100 }; }),
      { fmt: function (v) { return v.toFixed(1) + '%'; } });

    Chart.bars(document.getElementById('brandBars'),
      brands.slice(0, 14).map(function (b) { return { label: b.n, value: b.n_c }; }),
      { fmt: function (v) { return v + ' 次'; } });

    document.getElementById('hardList').innerHTML = hardest.slice(0, 12).map(function (q, i) {
      return '<div class="rankrow">' +
        '<div class="no' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</div>' +
        '<div class="nm" title="' + S.esc(q.q) + '">' + S.esc(clip(q.q, 40)) +
        '<em>' + (q.k || 0) + ' 个项目' + (q.c ? ' · ' + S.esc(clip(q.c, 14)) : '') + '</em></div>' +
        '<div class="val" style="flex:0 0 58px;color:#d93b3b;font-weight:700">' + pct(q.avg) + '</div>' +
        '</div>';
    }).join('') || S.empty('暂无问题数据');

    Chart.bars(document.getElementById('citeBars'),
      cm.slice(0, 12).map(function (x) { return { label: x.n, value: (x.p || 0) * 100 }; }),
      { fmt: function (v) { return v.toFixed(1) + '%'; } });
  }

  /* ---------------- 单品牌视图 ---------------- */
  function paintBrand(box, Q, t) {
    var rec = Q.tasks[state.taskId];
    if (!rec) {
      box.innerHTML = S.empty('该项目暂无问答明细', '原站未返回该项目的问答数据。');
      return;
    }

    var allP = [];
    (rec.cells || []).forEach(function (c) { if (allP.indexOf(c[1]) < 0) allP.push(c[1]); });
    var P = state.plats.length ? allP.filter(function (p) { return state.plats.indexOf(p) >= 0; }) : allP;

    /* 时间筛选：该项目窗口与所选区间无交集时，如实说明 */
    if (S.dateActive(state.date) && !S.inRange(t, state.date.f, state.date.t)) {
      box.innerHTML = '<div class="card">' + S.empty('该项目在所选时间范围内没有监测数据',
        '「' + S.esc(t.brand) + '」的监测窗口为 ' + S.rangeText(t.s, t.e) +
        '，与当前所选时间（' + S.rangeMeta(state.date) + '）没有交集。') +
        '<div style="margin-top:10px"><button class="btn sm" id="clrDate">改回全部时间</button></div></div>';
      var cd = document.getElementById('clrDate');
      if (cd) cd.onclick = function () {
        state.date = { p: 'all', f: '', t: '' };
        App.go('#/qa?task=' + state.taskId + '&r=' + Date.now());
      };
      return;
    }

    var qs = rec.qs || [];
    var cells = (rec.cells || []).filter(function (c) { return P.indexOf(c[1]) >= 0; });
    var ans = (rec.ans || []).filter(function (a) { return P.indexOf(a.p) >= 0; });

    var cmap = {};
    cells.forEach(function (c) { cmap[c[0] + '|' + c[1]] = c; });

    var perQ = qs.map(function (q, i) {
      var arr = cells.filter(function (c) { return c[0] === i; });
      var vs = arr.map(function (c) { return c[2] || 0; });
      return {
        i: i, q: q, avg: mean(vs),
        mx: vs.length ? Math.max.apply(null, vs) : 0,
        mn: vs.length ? Math.min.apply(null, vs) : 0,
        gap: vs.length ? Math.max.apply(null, vs) - Math.min.apply(null, vs) : 0,
        n0: vs.filter(function (v) { return v === 0; }).length, n: vs.length
      };
    });

    var avgVis = mean(perQ.map(function (x) { return x.avg; }));
    var blank = perQ.filter(function (x) { return x.avg === 0; }).length;
    var top1 = mean(cells.map(function (c) { return c[3] || 0; }));
    var top3 = mean(cells.map(function (c) { return c[4] || 0; }));
    var hitAns = ans.filter(function (a) { return a.h; }).length;
    var platFiltered = state.plats.length > 0 && state.plats.length < allP.length;

    var kpis = '<div class="kpis">' +
      S.kpi({ label: '监控问题', value: qs.length, unit: ' 条', sub: '× ' + P.length + ' 个模型' + (platFiltered ? '（已筛选）' : '') }) +
      S.kpi({ label: '平均可见度', value: pct(avgVis), color: '#2b6cf0', sub: '该品牌问题集整体表现' }) +
      S.kpi({ label: '全平台零提及', value: blank, unit: ' 条',
        sub: blank ? '占 ' + pct(blank / Math.max(1, qs.length), 0) + '，所选模型均未提到本品' : '所有问题都有平台提到本品',
        color: blank ? '#d93b3b' : '#0f9d58' }) +
      S.kpi({ label: '首位提及率', value: pct(top1), sub: 'AI 第一个推荐本品的概率' }) +
      S.kpi({ label: '前三提及率', value: pct(top3), sub: '进入推荐清单前三的概率' }) +
      S.kpi({ label: '回答样本', value: ans.length, unit: ' 条',
        sub: hitAns + ' 条提及本品 · ' + (ans.length - hitAns) + ' 条未提及' }) +
      '</div>';

    if (!P.length) {
      box.innerHTML = kpis + '<div class="card" style="margin-top:14px">' +
        S.empty('所选平台下没有问答数据', '换一个平台或点「全部平台」。') + '</div>';
      return;
    }

    /* 矩阵 */
    var head = '<div class="mx-h" style="justify-content:flex-start;padding-left:4px">问题</div>' +
      P.map(function (p) { return '<div class="mx-h">' + S.esc(p) + '</div>'; }).join('') +
      '<div class="mx-h">均值</div>';

    var rows = perQ.map(function (x) {
      var tds = P.map(function (p) {
        var c = cmap[x.i + '|' + p];
        var v = c ? (c[2] || 0) : 0;
        var tv = Math.min(1, v / 0.6);
        var fc = tv > 0.5 ? '#fff' : '#1f2329';
        return '<div class="mcell" data-q="' + x.i + '" data-p="' + S.esc(p) + '" ' +
          'style="background:' + heatColor(v) + ';color:' + fc + ';min-height:40px">' +
          '<b style="font-size:12.5px">' + (v > 0 ? (v * 100).toFixed(0) + '%' : '0') + '</b></div>';
      }).join('');
      return '<div class="mx-rh" style="font-weight:400;font-size:12px;line-height:1.45" title="' + S.esc(x.q.q) + '">' +
        (x.n0 === x.n ? '<span style="color:#d93b3b">●</span> ' : '') + S.esc(clip(x.q.q, 34)) + '</div>' +
        tds + '<div class="mcell" style="background:#f5f7fb;min-height:40px"><b style="font-size:12px">' +
        (x.avg * 100).toFixed(0) + '%</b></div>';
    }).join('');

    var matrix = '<div class="matrix" style="grid-template-columns:minmax(150px,1.5fr) repeat(' +
      P.length + ',minmax(0,1fr)) 54px">' + head + rows + '</div>';

    var legend = '<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#8a94a6;margin-top:10px">' +
      '低 <span style="width:70px;height:6px;border-radius:4px;background:linear-gradient(90deg,rgba(43,108,240,.06),rgba(43,108,240,.9))"></span> 高' +
      '<span style="margin-left:auto">点击单元格可查看该问题在该模型上的回答原文</span></div>';

    /* 平台对比 */
    var platAgg = P.map(function (p) {
      var arr = cells.filter(function (c) { return c[1] === p; });
      return {
        p: p, n: arr.length,
        v: mean(arr.map(function (c) { return c[2] || 0; })),
        t1: mean(arr.map(function (c) { return c[3] || 0; })),
        t3: mean(arr.map(function (c) { return c[4] || 0; }))
      };
    }).sort(function (a, b) { return b.v - a.v; });

    /* 回答原文 */
    var pool = ans.slice();
    if (state.q >= 0) pool = pool.filter(function (a) { return a.i === state.q; });
    if (state.plat) pool = pool.filter(function (a) { return a.p === state.plat; });
    if (!state.showAll) pool = pool.slice(0, 4);

    var ansHtml = pool.length ? pool.map(function (a) {
      var srcs = (a.ci || []).slice(0, 4).map(function (c) {
        return '<a href="' + S.esc(c[1]) + '" target="_blank" rel="noopener" class="chip" style="text-decoration:none">' +
          S.esc(clip(c[0], 14)) + '</a>';
      }).join('');
      return '<div class="ans-card">' +
        '<div class="ans-meta">' +
        S.tag(a.p, 'blue') +
        (a.h ? S.tag('已提及 · 第 ' + (a.pos || '—') + ' 位', 'green') : S.tag('未提及', 'grey')) +
        '<span style="color:#9aa5b8;font-size:11.5px">' + S.esc(a.d || '') + '</span>' +
        '<span style="margin-left:auto;color:#9aa5b8;font-size:11.5px">' + (a.ln || 0) + ' 字</span>' +
        '</div>' +
        '<div class="ans-q">' + S.esc(qs[a.i] ? qs[a.i].q : '（问题未匹配）') + '</div>' +
        '<div class="ans-text">' + S.esc(a.tx).replace(/\n[•·]\n/g, '\n• ') + '</div>' +
        ((a.br && a.br.length) ? '<div class="taglist" style="margin-top:8px">' +
          a.br.map(function (b) { return '<span class="chip">' + S.esc(b) + '</span>'; }).join('') + '</div>' : '') +
        (srcs ? '<div class="ans-src">参考内容：' + srcs + '</div>' : '') +
        (a.pic ? '<div style="margin-top:8px"><a class="tlink" href="' + S.esc(a.pic) +
          '" target="_blank" rel="noopener">查看回答截图 ↗</a></div>' : '') +
        '</div>';
    }).join('') : S.empty('没有符合条件的回答样本', '换一个平台或问题试试。');

    var qTitle = state.q >= 0 && qs[state.q] ? qs[state.q].q : '全部问题';
    var winNote = S.dateActive(state.date)
      ? '<div class="notice blue" style="margin-bottom:12px"><div><b>时间范围</b>：该项目监测窗口 ' +
        S.rangeText(t.s, t.e) + ' 与所选时间（' + S.rangeMeta(state.date) + '）有交集，' +
        '问题级指标仍按原站完整窗口口径计算（原站不提供按日切片的问题级数据）。</div></div>'
      : '';

    box.innerHTML = '<div class="fade">' + winNote + kpis +
      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>问题 × 平台表现矩阵</h3>' +
      '<p>行 = 监控问题，列 = 模型，单元格为该问题在该模型上的可见度' +
      (platFiltered ? '（仅显示已选 ' + P.length + ' 个平台）' : '') + '</p></div>' +
      '<button class="btn sm ghost" id="clrCell">显示全部问题</button></div>' +
      matrix + legend + '</div>' +

      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>模型偏好</h3>' +
      '<p>哪个模型更愿意提这个品牌</p></div></div>' +
      '<div id="bPlat"></div>' +
      '<div class="tbl-scroll" style="margin-top:10px"><table><thead><tr>' +
      '<th>模型</th><th class="num">可见度</th><th class="num">首位</th><th class="num">前三</th></tr></thead><tbody>' +
      platAgg.map(function (x) {
        return '<tr><td><b>' + S.esc(x.p) + '</b></td><td class="num">' + pct(x.v) + '</td>' +
          '<td class="num">' + pct(x.t1) + '</td><td class="num">' + pct(x.t3) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>问题难度</h3>' +
      '<p>按本品在该问题上的平均可见度排序，越靠前越难</p></div></div>' +
      '<div id="qDiff"></div></div>' +
      '</div>' +

      '<div class="card" style="margin-top:14px" id="aiPortrait" hidden></div>' +

      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>回答原文</h3>' +
      '<p id="ansHint">' + S.esc(clip(qTitle, 42)) + (state.plat ? ' · ' + S.esc(state.plat) : '') +
      ' · 共 ' + pool.length + ' 条（每平台 1 条代表样本）</p></div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
      (state.q >= 0 || state.plat ? '<button class="btn sm ghost" id="clrAns">清除筛选</button>' : '') +
      (ans.length > 4 ? '<button class="btn sm" id="tgAns">' + (state.showAll ? '收起' : '展开全部 ' + ans.length + ' 条') + '</button>' : '') +
      '</div></div>' + ansHtml + '</div>' +

      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>分析结论</h3>' +
      '<p>由规则引擎基于本项目的问答明细自动生成</p></div></div>' +
      '<div class="callout">' + conclBrand(t, perQ, platAgg, ans, rec, P).map(function (c) {
        return '<div style="margin-bottom:6px">· ' + c + '</div>';
      }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px"><div><b>口径说明</b>：' +
      '可见度来自平台「问题详情」接口，与原站看板一致；回答原文为真实抓取的模型输出，已截断展示，' +
      '完整内容可点「查看回答截图」。</div></div>' +
      '</div></div>';

    Chart.bars(document.getElementById('bPlat'),
      platAgg.map(function (x) { return { label: x.p, value: (x.v || 0) * 100 }; }),
      { fmt: function (v) { return v.toFixed(1) + '%'; } });

    var sortedQ = perQ.slice().sort(function (a, b) { return a.avg - b.avg; });
    document.getElementById('qDiff').innerHTML = sortedQ.map(function (x, i) {
      var lv = x.avg === 0 ? '<span class="tag red">失声</span>' :
        x.avg < 0.15 ? '<span class="tag amber">弱势</span>' :
          x.avg < 0.4 ? '<span class="tag blue">达标</span>' : '<span class="tag green">领先</span>';
      return '<div class="rankrow" data-q="' + x.i + '" style="cursor:pointer">' +
        '<div class="no">' + (i + 1) + '</div>' +
        '<div class="nm" title="' + S.esc(x.q.q) + '">' + S.esc(clip(x.q.q, 26)) +
        '<em>' + S.esc(x.q.d || '') + (x.q.s ? ' · ' + S.esc(x.q.s) : '') + '</em></div>' +
        '<div class="val" style="flex:0 0 54px">' + pct(x.avg, 0) + '</div>' +
        '<div style="flex:0 0 44px;text-align:right">' + lv + '</div></div>';
    }).join('');

    /* 交互 */
    box.querySelectorAll('.mcell[data-q]').forEach(function (el) {
      el.onclick = function () {
        state.q = +el.dataset.q;
        state.plat = el.dataset.p;
        state.showAll = false;
        paintBrand(box, Q, t);
      };
    });
    box.querySelectorAll('.rankrow[data-q]').forEach(function (el) {
      el.onclick = function () {
        state.q = +el.dataset.q; state.plat = ''; state.showAll = false;
        paintBrand(box, Q, t);
      };
    });
    var clr = box.querySelector('#clrCell');
    if (clr) clr.onclick = function () { state.q = -1; state.plat = ''; paintBrand(box, Q, t); };
    var ca = box.querySelector('#clrAns');
    if (ca) ca.onclick = function () { state.q = -1; state.plat = ''; paintBrand(box, Q, t); };
    var tg = box.querySelector('#tgAns');
    if (tg) tg.onclick = function () { state.showAll = !state.showAll; paintBrand(box, Q, t); };

    paintPortrait(t);
  }

  /* ---------------- AI 认知画像（来自洞察报告 AI 章节） ---------------- */
  function paintPortrait(t) {
    var host = document.getElementById('aiPortrait');
    if (!host) return;
    S.loadAI().then(function (A) {
      var p = S.ai(t.brand);
      if (!p || !(p.p || []).length) return;
      var plats = (p.p || []).filter(function (x) {
        return !state.plats.length || state.plats.indexOf(x.p) >= 0;
      });
      if (!plats.length) return;
      host.hidden = false;
      host.innerHTML = '<div class="card-head"><div><h3>AI 认知画像</h3>' +
        '<p>同一品牌，不同模型给出的「一句话画像」与该模型自己提炼的正负标签' +
        (p.d ? '（洞察任务 #' + p.t + ' · ' + S.esc(p.d) + '）' : '') + '</p></div></div>' +
        '<div class="grid g2" style="gap:10px">' +
        plats.map(function (x) {
          return '<div class="quote-card" style="margin:0">' +
            '<div class="qh">' + S.tag(x.p, 'blue') + '</div>' +
            '<div class="qt" style="color:#1f2329">' + S.esc(x.o || '—') + '</div>' +
            '<div class="taglist">' +
            (x.po || []).map(function (g) { return '<span class="chip" style="background:#e8f6ee;color:#0f7a44">+' + S.esc(g) + '</span>'; }).join('') +
            (x.ne || []).map(function (g) { return '<span class="chip" style="background:#fdecec;color:#c0392b">−' + S.esc(g) + '</span>'; }).join('') +
            '</div></div>';
        }).join('') + '</div>' +
        ((p.co && p.co.length) ? '<div style="margin-top:14px"><div style="font-size:12.5px;font-weight:650;margin-bottom:7px">' +
          '跨模型共性认知</div>' + p.co.map(function (c) {
            return '<div class="stat-line" style="display:block;padding:8px 0">' +
              '<div style="display:flex;justify-content:space-between;gap:10px">' +
              '<b style="font-size:12.5px">' + S.esc(c.t) + '</b>' +
              '<span class="tag ' + (c.n >= 4 ? 'green' : 'amber') + '">' + (c.n || 0) + ' / ' + plats.length + ' 模型</span></div>' +
              '<div style="font-size:12px;color:#5c6675;line-height:1.7;margin-top:3px">' + S.esc(c.s) + '</div></div>';
          }).join('') + '</div>' : '') +
        ((p.di && p.di.length) ? '<div style="margin-top:10px"><div style="font-size:12.5px;font-weight:650;margin-bottom:7px">' +
          '模型分歧点</div>' + p.di.map(function (c) {
            return '<div class="quote-card" style="margin-bottom:7px"><div class="qh">' +
              S.tag('分歧', 'amber') + '<b style="font-weight:600;font-size:12.5px">' + S.esc(c.t) + '</b></div>' +
              '<div class="qt">' + S.esc(c.s) + '</div></div>';
          }).join('') + '</div>' : '') +
        (p.cs ? '<div class="notice" style="margin-top:10px"><div><b>一致性结论</b>：' + S.esc(p.cs) + '</div></div>' : '');
    }).catch(function () { /* 没有画像数据时静默 */ });
  }

  /* ---------------- 结论 ---------------- */
  function conclGlobal(A) {
    var m = A.meta, plat = A.plat || [], out = [];
    var sorted = plat.slice().sort(function (a, b) { return (b.v || 0) - (a.v || 0); });
    var best = sorted[0], worst = sorted[sorted.length - 1];

    out.push('当前范围 <b>' + (m.tasks || 0) + '</b> 个项目、<b>' + (m.questions || 0).toLocaleString() +
      '</b> 条监控问题、<b>' + (m.cells || 0).toLocaleString() + '</b> 个「问题×模型」触点，平均可见度 <b>' +
      pct(m.avgVis) + '</b>，零可见触点 <b>' + (m.zero || 0).toLocaleString() + '</b> 个（<b>' + pct(m.zeroRate) + '</b>）。' +
      (m.zeroRate > 0.55 ? '超过一半的触点上品牌根本没被提到，当前 AI 答案里这个市场还是空白的。'
        : m.zeroRate > 0.35 ? '约三分之一以上触点失声，说明内容供给仍存在结构性缺口。'
          : '多数触点已有露出，竞争进入排位阶段。'));

    if (best && worst && best.p !== worst.p && plat.length > 1) {
      out.push('模型差异显著：<b>' + S.esc(best.p) + '</b> 的平均可见度 <b>' + pct(best.v) +
        '</b>，而 <b>' + S.esc(worst.p) + '</b> 仅 <b>' + pct(worst.v) + '</b>，相差 <b>' +
        ((best.v - worst.v) * 100).toFixed(1) + 'pp</b>。单看一个模型的结论会严重误判品牌真实位置。');
    } else if (plat.length === 1) {
      out.push('当前只选了 <b>' + S.esc(plat[0].p) + '</b> 一个平台，可见度 <b>' + pct(plat[0].v) +
        '</b>。切到「全部平台」才能看出模型之间的偏好差异。');
    }

    if (A.brands && A.brands.length) {
      var b0 = A.brands[0];
      out.push('回答中被提及次数最多的是 <b>' + S.esc(b0.n) + '</b>（' + b0.n_c +
        ' 次），它构成了该批品类的默认答案集合；未进入这个集合的品牌，即使可见度不为 0，也只是被顺带提及。');
    }

    if (A.hardest && A.hardest.length) {
      var h0 = A.hardest[0];
      out.push('最难被答上的问题是「' + S.esc(clip(h0.q, 34)) + '」，在 ' + (h0.k || 0) +
        ' 个项目里都出现过，跨模型平均可见度仅 <b>' + pct(h0.avg) + '</b>。这类问题在所有品牌上都接近 0，' +
        '属于品类级的认知空白，谁先补齐内容谁就能独占。');
    }

    if (A.citeMedia && A.citeMedia.length) {
      var c0 = A.citeMedia[0];
      out.push('回答正文里被引用最多的站点是 <b>' + S.esc(c0.n) + '</b>（占 ' + pct(c0.p) +
        '），说明它同时是「内容源」和「答案源」，是最值得优先投放的位置。');
    }
    return out;
  }

  function conclBrand(t, perQ, platAgg, ans, rec, P) {
    var out = [];
    var avg = mean(perQ.map(function (x) { return x.avg; }));
    var blank = perQ.filter(function (x) { return x.avg === 0; }).length;
    var best = platAgg[0], worst = platAgg[platAgg.length - 1];

    out.push('「' + S.esc(t.brand) + '」配置 <b>' + perQ.length + '</b> 条问题，在 ' + P.length +
      ' 个模型上的平均可见度 <b>' + pct(avg) + '</b>，其中 <b>' + blank + '</b> 条在所选平台均为 0。' +
      (blank / Math.max(1, perQ.length) > 0.5 ? '过半问题完全失声，AI 对这个品牌几乎没有认知。'
        : blank ? '存在明显空白，补齐这些问题的内容收益最高。'
          : '所有问题都至少在一个模型上被提及，重点转向首位与前三。'));

    if (best && worst && best.p !== worst.p) {
      out.push('模型偏好上，<b>' + S.esc(best.p) + '</b> 最愿意推荐本品（' + pct(best.v) +
        '），<b>' + S.esc(worst.p) + '</b> 最保守（' + pct(worst.v) + '），差距 <b>' +
        ((best.v - worst.v) * 100).toFixed(1) + 'pp</b>。' +
        (best.v - worst.v > 0.3 ? '这种量级的分歧说明各模型抓到的信息源完全不同。' : '差距在可接受范围内，认知相对统一。'));
    }

    var hardest = perQ.slice().sort(function (a, b) { return a.avg - b.avg; })[0];
    if (hardest) {
      out.push('最难的问题是「' + S.esc(clip(hardest.q.q, 30)) + '」（' + pct(hardest.avg) + '），' +
        (hardest.avg === 0 ? '所选模型都没有提到本品，是优先级最高的内容缺口。'
          : '仅在 ' + (hardest.n - hardest.n0) + ' 个模型上出现，且位次靠后。'));
    }

    var gapQ = perQ.slice().sort(function (a, b) { return b.gap - a.gap; })[0];
    if (gapQ && gapQ.gap >= 0.3) {
      out.push('分歧最大的是「' + S.esc(clip(gapQ.q.q, 26)) + '」：最好的模型给到 <b>' + pct(gapQ.mx) +
        '</b>，最差的为 <b>' + pct(gapQ.mn) + '</b>，极差 <b>' + (gapQ.gap * 100).toFixed(0) +
        'pp</b>。这类问题适合针对性补内容，见效最快。');
    }

    if (ans.length) {
      var hit = ans.filter(function (a) { return a.h; });
      var pos1 = hit.filter(function (a) { return a.pos === 1; }).length;
      out.push('已取回 <b>' + ans.length + '</b> 条回答原文，其中 <b>' + hit.length +
        '</b> 条提到本品' + (hit.length ? '，<b>' + pos1 + '</b> 条排在第一位' : '') + '。' +
        (hit.length ? '可展开回答原文核对具体表述是否准确、有没有被竞品对比稿带偏。'
          : '回答里完全没有品牌名，说明当前 AI 对该品牌没有可引用的信息。'));
    }
    return out;
  }

  window.ViewQA = { render: render };
})();
