/* view-qa.js — AI 问答表现：问题 × 平台矩阵 + 回答原文 */
(function () {
  'use strict';

  var state = { taskId: 0, q: -1, plat: '', showAll: false, hardPage: 1 };

  function pct(v, d) {
    if (v == null) return '—';
    return (v * 100).toFixed(d == null ? 1 : d) + '%';
  }
  function clip(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function heatColor(v) {
    /* 0 → 近白，0.6+ → 深蓝 */
    var t = Math.min(1, (v || 0) / 0.6);
    return 'rgba(43,108,240,' + (0.06 + t * 0.84).toFixed(2) + ')';
  }

  /* ---------------- 入口 ---------------- */
  function render(root, params) {
    var tid = params.get('task') ? +params.get('task') : 0;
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
      paint(root, params);
    }).catch(function () {
      root.innerHTML = S.empty('问答数据加载失败', '请通过本地 HTTP 服务打开本页。');
    });
  }

  function paint(root, params) {
    var Q = S.qaAll();
    var meta = Q.meta || {};
    var list = S.tasks.filter(function (t) { return Q.tasks[t.id]; });
    var cur = state.taskId ? S.task(state.taskId) : null;

    root.innerHTML =
      '<div class="page-head fade"><div><h1>AI 问答表现</h1>' +
      '<p>同一个问题，五个模型给出的答案并不一样。这里逐条拆开：谁提到了品牌、排在第几位、原文到底怎么说的、参考了哪些内容。</p></div>' +
      '<div class="head-actions">' +
      '<div class="field"><span class="ico">' + S.icon('eye', 14) + '</span>' +
      '<select id="qaSel"><option value="0"' + (!state.taskId ? ' selected' : '') + '>全库视图 · ' +
      (meta.tasks || 0) + ' 个项目</option>' +
      list.map(function (t) {
        return '<option value="' + t.id + '"' + (t.id === state.taskId ? ' selected' : '') + '>' +
          S.esc(t.brand) + ' · ' + S.esc(clip(t.cat, 14)) + '</option>';
      }).join('') + '</select></div>' +
      (cur ? '<button class="btn" id="toIntent">意图分析</button>' : '') +
      '</div></div>' +
      '<div id="qaBody"></div>';

    document.getElementById('qaSel').onchange = function () {
      App.go('#/qa' + (+this.value ? '?task=' + this.value : ''));
    };
    var ti = document.getElementById('toIntent');
    if (ti) ti.onclick = function () { App.go('#/intent?task=' + state.taskId); };

    var body = document.getElementById('qaBody');
    if (state.taskId) paintBrand(body, Q, cur);
    else paintGlobal(body, Q);
  }

  /* ---------------- 全库视图 ---------------- */
  function paintGlobal(box, Q) {
    var m = Q.meta;
    var plat = Q.plat || [];
    var hardest = Q.hardest || [];
    var easiest = Q.easiest || [];
    var brands = Q.brands || [];
    var cm = Q.citeMedia || [];
    var avgVis = m.avgVis || 0;

    box.innerHTML =
      '<div class="kpis fade">' +
      S.kpi({ label: '监控问题', value: (m.questions || 0).toLocaleString(), unit: ' 条',
        sub: '覆盖 ' + (m.tasks || 0) + ' 个项目' }) +
      S.kpi({ label: '问题×平台触点', value: (m.cells || 0).toLocaleString(), unit: ' 个',
        sub: '每条问题在 5 个模型各测一次' }) +
      S.kpi({ label: '全库平均可见度', value: pct(avgVis), color: '#2b6cf0',
        sub: '品牌被 AI 提及的平均概率' }) +
      S.kpi({ label: '零可见触点占比', value: pct(m.zeroRate), color: (m.zeroRate || 0) > 0.5 ? '#d93b3b' : '#e8901a',
        sub: (m.zero || 0).toLocaleString() + ' 个触点品牌完全没出现' }) +
      S.kpi({ label: '回答样本', value: (m.answers || 0).toLocaleString(), unit: ' 条',
        sub: '已取回原文，可逐条阅读' }) +
      S.kpi({ label: '模型数量', value: plat.length, unit: ' 个', sub: 'DeepSeek / 豆包 / 千问 / 元宝 / 文心' }) +
      '</div>' +

      '<div class="grid g2 fade" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>平台表现对比</h3>' +
      '<p>同一批问题在不同模型上的平均表现，差距即为「模型偏好」</p></div></div>' +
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
      '<p>跨全部项目平均可见度最低 —— 这类问题整个品类都没被 AI 答上，属于行业级内容空白</p></div></div>' +
      '<div id="hardList"></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>回答里的引用来源</h3>' +
      '<p>从回答原文中直接解析出的被引站点，可与引用分析页交叉验证</p></div></div>' +
      '<div id="citeBars"></div>' +
      '<div class="hint" style="margin-top:8px">该口径来自回答正文的 citation 字段（逐条回答级），' +
      '引用分析页则来自平台的引用率统计（项目级），两者应当高度吻合；若差异大，说明统计窗口不同。</div></div>' +
      '</div>' +

      '<div class="card fade" style="margin-top:14px"><div class="card-head"><div><h3>分析结论</h3>' +
      '<p>由规则引擎基于问题×平台矩阵与回答原文自动生成</p></div></div>' +
      '<div class="callout">' + conclGlobal(Q).map(function (c) {
        return '<div style="margin-bottom:6px">· ' + c + '</div>';
      }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px"><div><b>口径说明</b>：' +
      '① 可见度 = 该问题在该模型上被提及的比例（同一问题多日多次采样）；' +
      '② 零可见触点 = 该「问题×平台」触点可见度为 0（品牌一次都没被提到）；' +
      '③ 回答原文为平台真实抓取的 AI 输出（含截图），非二次生成；' +
      '④ 提及品牌从回答正文解析，可能包含品牌别名，未做完全归一。</div></div>' +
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
    var qs = rec.qs || [];
    var cells = rec.cells || [];
    var ans = rec.ans || [];
    var plats = [];
    cells.forEach(function (c) { if (plats.indexOf(c[1]) < 0) plats.push(c[1]); });

    var cmap = {};
    cells.forEach(function (c) { cmap[c[0] + '|' + c[1]] = c; });

    var perQ = qs.map(function (q, i) {
      var arr = cells.filter(function (c) { return c[0] === i; });
      var vs = arr.map(function (c) { return c[2] || 0; });
      var avg = vs.length ? vs.reduce(function (a, b) { return a + b; }, 0) / vs.length : 0;
      var mx = vs.length ? Math.max.apply(null, vs) : 0;
      var mn = vs.length ? Math.min.apply(null, vs) : 0;
      return { i: i, q: q, avg: avg, mx: mx, mn: mn, gap: mx - mn, n0: vs.filter(function (v) { return v === 0; }).length, n: vs.length };
    });

    var avgVis = perQ.length ? perQ.reduce(function (a, b) { return a + b.avg; }, 0) / perQ.length : 0;
    var blank = perQ.filter(function (x) { return x.avg === 0; }).length;
    var top1 = cells.length ? cells.reduce(function (a, c) { return a + (c[3] || 0); }, 0) / cells.length : 0;
    var top3 = cells.length ? cells.reduce(function (a, c) { return a + (c[4] || 0); }, 0) / cells.length : 0;
    var hitAns = ans.filter(function (a) { return a.h; }).length;

    var kpis = '<div class="kpis">' +
      S.kpi({ label: '监控问题', value: qs.length, unit: ' 条', sub: '× ' + plats.length + ' 个模型' }) +
      S.kpi({ label: '平均可见度', value: pct(avgVis), color: '#2b6cf0', sub: '该品牌问题集整体表现' }) +
      S.kpi({ label: '全平台零提及', value: blank, unit: ' 条',
        sub: blank ? '占 ' + pct(blank / Math.max(1, qs.length), 0) + '，五平台均未提到本品' : '所有问题都有平台提到本品',
        color: blank ? '#d93b3b' : '#0f9d58' }) +
      S.kpi({ label: '首位提及率', value: pct(top1), sub: 'AI 第一个推荐本品的概率' }) +
      S.kpi({ label: '前三提及率', value: pct(top3), sub: '进入推荐清单前三的概率' }) +
      S.kpi({ label: '回答样本', value: ans.length, unit: ' 条',
        sub: hitAns + ' 条提及本品 · ' + (ans.length - hitAns) + ' 条未提及' }) +
      '</div>';

    /* 矩阵 */
    var head = '<div class="mx-h" style="justify-content:flex-start;padding-left:4px">问题</div>' +
      plats.map(function (p) { return '<div class="mx-h">' + S.esc(p) + '</div>'; }).join('') +
      '<div class="mx-h">均值</div>';

    var rows = perQ.map(function (x) {
      var tds = plats.map(function (p) {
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
      plats.length + ',minmax(0,1fr)) 54px">' + head + rows + '</div>';

    var legend = '<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#8a94a6;margin-top:10px">' +
      '低 <span style="width:70px;height:6px;border-radius:4px;background:linear-gradient(90deg,rgba(43,108,240,.06),rgba(43,108,240,.9))"></span> 高' +
      '<span style="margin-left:auto">点击单元格可查看该问题在该模型上的回答原文</span></div>';

    /* 平台对比 */
    var platAgg = plats.map(function (p) {
      var arr = cells.filter(function (c) { return c[1] === p; });
      var vs = arr.map(function (c) { return c[2] || 0; });
      return {
        p: p, n: arr.length,
        v: vs.length ? vs.reduce(function (a, b) { return a + b; }, 0) / vs.length : 0,
        t1: arr.length ? arr.reduce(function (a, c) { return a + (c[3] || 0); }, 0) / arr.length : 0,
        t3: arr.length ? arr.reduce(function (a, c) { return a + (c[4] || 0); }, 0) / arr.length : 0,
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

    box.innerHTML = '<div class="fade">' + kpis +
      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>问题 × 平台表现矩阵</h3>' +
      '<p>行 = 监控问题，列 = 模型，单元格为该问题在该模型上的可见度</p></div>' +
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
      '<div class="callout">' + conclBrand(t, perQ, platAgg, ans, rec).map(function (c) {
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
      var plats = p.p || [];
      host.hidden = false;
      host.innerHTML = '<div class="card-head"><div><h3>AI 认知画像</h3>' +
        '<p>同一品牌，五个模型给出的「一句话画像」与该模型自己提炼的正负标签' +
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
  function conclGlobal(Q) {
    var m = Q.meta, plat = Q.plat || [], out = [];
    var sorted = plat.slice().sort(function (a, b) { return (b.v || 0) - (a.v || 0); });
    var best = sorted[0], worst = sorted[sorted.length - 1];

    out.push('全库 <b>' + (m.questions || 0).toLocaleString() + '</b> 条监控问题、<b>' +
      (m.cells || 0).toLocaleString() + '</b> 个「问题×模型」触点，平均可见度 <b>' + pct(m.avgVis) +
      '</b>，零可见触点 <b>' + (m.zero || 0).toLocaleString() + '</b> 个（<b>' + pct(m.zeroRate) + '</b>）。' +
      (m.zeroRate > 0.55 ? '超过一半的触点上品牌根本没被提到，当前 AI 答案里这个市场还是空白的。'
        : m.zeroRate > 0.35 ? '约三分之一以上触点失声，说明内容供给仍存在结构性缺口。'
          : '多数触点已有露出，竞争进入排位阶段。'));

    if (best && worst && best.p !== worst.p) {
      out.push('模型差异显著：<b>' + S.esc(best.p) + '</b> 的平均可见度 <b>' + pct(best.v) +
        '</b>，而 <b>' + S.esc(worst.p) + '</b> 仅 <b>' + pct(worst.v) + '</b>，相差 <b>' +
        ((best.v - worst.v) * 100).toFixed(1) + 'pp</b>。单看一个模型的结论会严重误判品牌真实位置。');
    }

    if (Q.brands && Q.brands.length) {
      var b0 = Q.brands[0];
      out.push('回答中被提及次数最多的是 <b>' + S.esc(b0.n) + '</b>（' + b0.n_c +
        ' 次），它构成了该批品类的默认答案集合；未进入这个集合的品牌，即使可见度不为 0，也只是被顺带提及。');
    }

    if (Q.hardest && Q.hardest.length) {
      var h0 = Q.hardest[0];
      out.push('最难被答上的问题是「' + S.esc(clip(h0.q, 34)) + '」，在 ' + (h0.k || 0) +
        ' 个项目里都出现过，跨模型平均可见度仅 <b>' + pct(h0.avg) + '</b>。这类问题在所有品牌上都接近 0，' +
        '属于品类级的认知空白，谁先补齐内容谁就能独占。');
    }

    if (Q.citeMedia && Q.citeMedia.length) {
      var c0 = Q.citeMedia[0];
      out.push('回答正文里被引用最多的站点是 <b>' + S.esc(c0.n) + '</b>（占 ' + pct(c0.p) +
        '），说明它同时是「内容源」和「答案源」，是最值得优先投放的位置。');
    }
    return out;
  }

  function conclBrand(t, perQ, platAgg, ans, rec) {
    var out = [];
    var avg = perQ.reduce(function (a, b) { return a + b.avg; }, 0) / Math.max(1, perQ.length);
    var blank = perQ.filter(function (x) { return x.avg === 0; }).length;
    var best = platAgg[0], worst = platAgg[platAgg.length - 1];

    out.push('「' + S.esc(t.brand) + '」配置 <b>' + perQ.length + '</b> 条问题，平均可见度 <b>' + pct(avg) +
      '</b>，其中 <b>' + blank + '</b> 条在全平台均为 0。' +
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
        (hardest.avg === 0 ? '五个模型都没有提到本品，是优先级最高的内容缺口。'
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
