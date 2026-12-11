/* view-insight.js — 品牌洞察 */
(function () {
  'use strict';

  /* 趋势时间长度：null = 不限（整段监测窗口） */
  var INS = { win: null, bad: '' };

  function ring(v, size, color) {
    var r = size / 2 - 5, c = 2 * Math.PI * r;
    var pct = Math.max(0, Math.min(100, v || 0)) / 100;
    var prog = pct > 0.004
      ? '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + color +
        '" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + (c * pct).toFixed(1) + ' ' + c.toFixed(1) +
        '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>'
      : '';
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="#e8eef8" stroke-width="7"/>' +
      prog +
      '<text x="' + size / 2 + '" y="' + (size / 2 + 1) + '" text-anchor="middle" font-size="17" font-weight="700" fill="' + color + '">' +
      (v == null ? '—' : Math.round(v)) + '</text>' +
      '<text x="' + size / 2 + '" y="' + (size / 2 + 15) + '" text-anchor="middle" font-size="9" fill="#9aa5b8">健康度</text>' +
      '</svg>';
  }

  function render(root, params) {
    var brands = null;
    var tid = params.get('task') ? +params.get('task') : null;
    var bn = params.get('brand');
    if (!tid && bn) {
      var h = S.brandOptions().filter(function (b) { return b.brand === bn; })[0];
      if (h) tid = h.id;
    }
    if (!tid) tid = (S.brandOptions()[0] || {}).id;
    var t = S.task(tid);
    if (!t) { root.innerHTML = S.empty('未找到品牌'); return; }
    brands = S.brandList(tid);

    var qlen = S.parseDays(params.get('len') || '');
    INS.win = qlen.ok ? S.rangeByDays(qlen.n) : null;
    INS.bad = (params.get('len') && !qlen.ok) ? qlen.msg : '';

    root.innerHTML =
      '<div class="page-head fade"><div><h1>品牌洞察</h1>' +
      '<p>单品牌体检：六维指标、跨平台认知一致性、竞品格局、引用结构与意图覆盖，最后给出可解释的诊断结论。</p></div>' +
      '<div class="head-actions" id="insHead">' +
      '<button class="btn" id="toIntent">意图分析</button>' +
      '<button class="btn" id="toDash">监控看板</button>' +
      '<button class="btn primary" id="toBuild">生成报告</button>' +
      '</div></div>' +
      '<div class="filterbar" id="insBar"><span class="fbar-cap">趋势时间长度</span>' +
      '<span class="fb-meta" id="insMeta"></span></div>' +
      '<div id="ib"><div class="loading"><div class="spin"></div>正在计算品牌指标…</div></div>';

    var wFilter = S.filters([{ k: 'win', t: 'date', value: INS.win }], { bare: true });
    document.getElementById('insBar').innerHTML = '<span class="fbar-cap">趋势时间长度</span>' +
      wFilter.html + '<span class="fb-meta" id="insMeta"></span>';
    wFilter.bind(document.getElementById('insBar'), function (k, v) {
      var nv = S.normalizeDate(v);
      INS.win = nv.p === 'all' ? null : nv;
      INS.bad = '';
      paint(document.getElementById('ib'), t, S.detail(tid));
    });

    var bf = S.oneFilter({
      icon: 'eye', value: tid, all: '选择品牌',
      ph: '搜索品牌 / 品类…',
      options: brands.map(function (b) { return { v: b.id, l: b.brand, s: b.cat }; })
    }, function (v) { if (v) App.go('#/insight?task=' + v); });
    document.getElementById('insHead').insertAdjacentHTML('afterbegin', bf.html);
    bf.bind(root);

    document.getElementById('toIntent').onclick = function () { App.go('#/intent?task=' + tid); };
    document.getElementById('toDash').onclick = function () { App.go('#/monitor/' + tid); };
    document.getElementById('toBuild').onclick = function () { App.go('#/build?task=' + tid); };

    S.loadDetail().then(function () {
      var d = S.detail(tid);
      if (!d) {
        document.getElementById('ib').innerHTML = S.empty('该项目暂无监测数据',
          '原站未返回该项目的指标明细，无法进行体检。');
        return;
      }
      paint(document.getElementById('ib'), t, d);
    }).catch(function () {
      document.getElementById('ib').innerHTML = S.empty('明细数据加载失败', '请通过本地 HTTP 服务打开本页。');
    });
  }

  function paint(box, t, d) {
    var lv = S.level(t.vis);
    var trAll = d.trends || {};
    var win = INS.win ? S.clipWin(INS.win, t) : null;
    var noOverlap = !!(INS.win && !win);
    /* 按所选时间长度截取趋势序列；不限时用整段 */
    var tr = win ? { vis: S.sliceTrend(trAll.vis, win), top3: S.sliceTrend(trAll.top3, win) } : trAll;
    /* 只数有值的点: answerCnt=0 的日期已被置为 null, 不能算进样本 */
    var nValid = (tr.vis || []).filter(function (p) { return p.v != null; }).length;
    var hasTrend = nValid > 3;
    /* 斜率/波动率：有选择时长时按截取序列重算，否则用构建期全窗口值 */
    var slope = win ? S.slopeOf(tr.vis) : t.slope;
    var vol = win ? S.pstdev(tr.vis) : t.vol;
    var meta2 = document.getElementById('insMeta');
    if (meta2) {
      var warn = INS.bad
        ? '<span class="fb-warn">时间长度无效：' + S.esc(INS.bad) + '，已回落为不限</span> · ' : '';
      /* 条形区只放一行短标签，完整口径（数据点、KPI 口径）放 title */
      var short = noOverlap
        ? '所选『' + S.dateLabel(INS.win) + '』与监测窗口无交集，趋势按整段展示'
        : (win
          ? (win.clipped && INS.win.d
            ? '近 ' + INS.win.d + ' 天 → 实际 ' + win.f + ' ~ ' + win.t + '（' + win.d + ' 天）'
            : S.rangeMeta(win) + '（' + win.f + ' ~ ' + win.t + '）') +
            ' · ' + nValid + ' 天有样本，趋势按此重算'
          : '不限（' + ((d.range || []).join(' ~ ') || '整段监测窗口') + '）');
      meta2.innerHTML = warn + short;
      meta2.title = noOverlap
        ? '所选『' + S.dateLabel(INS.win) + '』与该项目监测窗口（' + S.rangeText(t.s, t.e) + '）没有交集，趋势暂按整段窗口展示'
        : (win
          ? S.rangeMeta(win) + '（' + win.f + ' ~ ' + win.t + '）· ' + tr.vis.length + ' 个数据点 / ' +
            nValid + ' 天有样本 · 趋势图、斜率、波动率按此时长重算，KPI 仍为完整窗口口径'
          : '不限（整段监测窗口）· 趋势按原站完整窗口计算，KPI 同为完整窗口口径');
    }

    /* ---- 头部 ---- */
    var peers = S.peers(t);
    var head =
      '<div class="card fade" style="display:flex;gap:22px;align-items:center;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:260px">' +
      '<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap">' +
      '<span style="font-size:20px;font-weight:800;letter-spacing:.2px">' + S.esc(t.brand) + '</span>' +
      S.tag(lv.label, lv.cls) + S.statusTag(t) +
      '</div>' +
      '<div style="font-size:12.5px;color:#8a94a6;margin-top:5px">' + S.esc(t.cat) + ' · ' + S.esc(t.name) + '</div>' +
      '<div class="kv-grid" style="margin-top:12px">' +
      '<div class="kv"><span>数据区间</span><b>' + (win
        ? win.f + ' ~ ' + win.t + '（近 ' + win.d + ' 天）'
        : (d.range ? d.range[0] + ' ~ ' + d.range[1] : '—')) + '</b></div>' +
      '<div class="kv"><span>监测平台</span><b>' + (t.platforms || []).join(' / ') + '</b></div>' +
      '<div class="kv"><span>意图条数</span><b>' + (d.questions || []).length + ' 条</b></div>' +
      '<div class="kv"><span>竞品数量</span><b>' + ((d.comp || []).length ? (d.comp.length - 1) + ' 个' : '未采集') + '</b></div>' +
      '<div class="kv"><span>品类内位次</span><b>' + (t.catRank ? '第 ' + t.catRank + ' / ' + t.catN : '—') + '</b></div>' +
      '</div></div>' +
      '<div style="display:flex;gap:18px;align-items:center">' +
      '<div style="text-align:center">' + ring(t.health, 96, S.healthColor(t.health)) + '</div>' +
      '<div style="font-size:12px;color:#8a94a6;line-height:1.9">' +
      '<div>可见度分 <b style="color:#1f2329">' + Math.min(45, (t.vis || 0) / 0.4 * 45).toFixed(0) + '</b>/45</div>' +
      '<div>位次分 <b style="color:#1f2329">' + (t.rank ? Math.max(0, (1 - (t.rank - 1) / 10)) * 25 : 0).toFixed(0) + '</b>/25</div>' +
      '<div>意图分 <b style="color:#1f2329">' + ((t.hit || 0) * 20).toFixed(0) + '</b>/20</div>' +
      '<div>稳定分 <b style="color:#1f2329">' + Math.max(0, 10 - (vol || 0) * 100).toFixed(0) + '</b>/10</div>' +
      '</div></div></div>';

    /* ---- KPI ---- */
    var kpis = '<div class="kpis" style="margin-top:14px">' +
      S.kpi({ label: 'AI 可见度', value: (t.vis == null ? '—' : (t.vis * 100).toFixed(2)), unit: '%', pop: t.visPop, sub: '在 AI 回答中的露出比例' }) +
      S.kpi({ label: 'AI 排名', value: S.fmt.num(t.rank), unit: '位', pop: t.rankPop, sub: '行业内可见度位次' }) +
      S.kpi({ label: '提及位置', value: S.fmt.num(t.pos), unit: '', pop: t.posPop, sub: '被提及时的平均位次' }) +
      S.kpi({ label: '首位提及率', value: (t.top1 == null ? '—' : (t.top1 * 100).toFixed(2)), unit: '%', pop: t.top1Pop, sub: '第一个被推荐的比例' }) +
      S.kpi({ label: 'Top3 提及率', value: (t.top3 == null ? '—' : (t.top3 * 100).toFixed(2)), unit: '%', pop: t.top3Pop, sub: '进入前三推荐的比例' }) +
      S.kpi({ label: '意图命中率', value: (t.hit == null ? '—' : (t.hit * 100).toFixed(0)), unit: '%', sub: (t.blank || 0) + ' 条意图完全空白', sub2: '问题 × 平台 有露出占比' }) +
      '</div>';

    /* ---- 趋势 + 一致性 ---- */
    var platRows = (d.platStats || []).slice().sort(function (a, b) { return b.avg - a.avg; });
    var consHtml = platRows.length ? platRows.map(function (p) {
      return '<div class="barrow"><div class="lbl">' + S.esc(p.p) + '</div>' +
        '<div class="track"><i style="width:' + Math.min(100, p.avg / 0.8 * 100).toFixed(0) + '%;background:' +
        (p.avg >= 0.3 ? '#2b6cf0' : '#a9c0ea') + '"></i></div>' +
        '<div class="val">' + (p.avg * 100).toFixed(1) + '%</div></div>';
    }).join('') : '<div class="empty" style="padding:20px 6px">无平台级明细</div>';

    var consBox = '<div class="card"><div class="card-head"><div><h3>跨平台认知一致性</h3>' +
      '<p>同一品牌在不同大模型中的平均可见度差异</p></div>' +
      (t.cons != null ? '<span class="tag ' + (t.cons >= 75 ? 'green' : t.cons >= 50 ? 'blue' : 'amber') + '">一致性 ' + Math.round(t.cons) + '</span>' : '') +
      '</div>' + consHtml +
      '<div class="hint" style="margin-top:10px">一致性指数 = 100 − 2.2 × 平台可见度标准差 × 100；≥75 视为稳定，&lt;50 视为认知分裂。' +
      (t.sd != null ? '当前标准差 ' + (t.sd * 100).toFixed(2) + 'pp。' : '') + '</div></div>';

    var gapDays = (tr.vis || []).filter(function (p) { return p.v == null; }).length;
    var trendBox = '<div class="card"><div class="card-head"><div><h3>可见度与 Top3 提及率趋势</h3>' +
      '<p>' + (win ? '按 ' + S.dateLabel(win) + ' 重算 · ' : '') +
      (slope != null ? '趋势判定：' + S.trendDir(slope).txt + '（' + (slope >= 0 ? '+' : '') + (slope * 100).toFixed(2) + 'pp/期）' : '数据点不足，无法判定趋势') + '</p></div></div>' +
      (hasTrend ? '<div id="c-trend"></div>' +
        (gapDays ? '<div class="hint" style="margin-top:6px">灰色区间为原站当天未采到样本（answerCnt = 0），已按「无数据」处理并断开折线；这些日期不参与斜率与波动率计算，不能读作可见度归零。</div>' : '')
        : '<div class="empty" style="padding:36px 8px"><b>趋势数据不足</b>' +
          (nValid === 0
            ? '该项目在原站没有任何一天采到样本（全部日期 answerCnt = 0），原站同样不画折线。'
            : '该项目在原站只有 ' + nValid + ' 天采到了样本（其余日期 answerCnt = 0），不足 4 天无法判定趋势。原站同样不画折线。') +
          '</div>') +
      '</div>';

    /* ---- 竞品 ---- */
    var comp = (d.comp || []);
    var compHtml;
    if (!comp.length) {
      compHtml = '<div class="empty" style="padding:30px 8px"><b>未采集到竞品数据</b>该任务在原站未配置竞品对比。</div>';
    } else {
      var shown = comp.slice(0, 10);
      var selfIn = shown.some(function (c) { return c.self; });
      if (!selfIn) {
        var selfRow = comp.filter(function (c) { return c.self; })[0];
        if (selfRow) shown = shown.slice(0, 9).concat([selfRow]);
      }
      compHtml = shown.map(function (c) {
        return '<div class="rankrow' + (c.self ? ' self' : '') + '">' +
          '<div class="no' + (c.rank <= 3 ? ' t' + c.rank : '') + '">' + c.rank + '</div>' +
          '<div class="nm">' + S.esc(c.brand) +
          (c.self ? ' <span class="tag blue" style="height:17px;font-size:10px">本品</span>' : '') +
          (c.watched ? ' <span class="tag grey" style="height:17px;font-size:10px">关注</span>' : '') +
          (c.product ? '<em>' + S.esc(c.product) + '</em>' : '') + '</div>' +
          '<div class="track" style="flex:0 0 96px"><i style="width:' + Math.min(100, (c.score || 0) * 100).toFixed(0) +
          '%;background:' + (c.self ? '#2b6cf0' : '#c9d6ea') + '"></i></div>' +
          '<div class="val">' + (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + '</div>' +
          '</div>';
      }).join('');
      if (t.selfRank && t.gap != null) {
        var lead = '';
        if (t.selfRank === 1) {
          /* 本品已是头名: 改说对次名的领先幅度, 避免「与头名相差 0.0pp」这种空话 */
          var others = comp.filter(function (c) { return !c.self && c.score != null; });
          if (others.length) {
            lead = '本品即头名，领先次名 <b>' + ((others[0].score - (comp.filter(function (c) { return c.self; })[0] || {}).score) * 100).toFixed(1) + 'pp</b>';
          } else {
            lead = '本品即头名，暂无其他竞品可比。';
          }
          lead += '　';
        } else {
          lead = '本品第 <b>' + t.selfRank + '</b> 位，与头名相差 <b>' + (t.gap * 100).toFixed(1) + 'pp</b>。';
        }
        compHtml += '<div class="hint" style="margin-top:8px">' + lead +
          '柱长为综合引用质量分（原站 score）。</div>';
      }
    }

    /* ---- 引用 ---- */
    var rate = ((d.cite || {}).rate || []).filter(function (x) { return x.name && x.pct; });
    var level = ((d.cite || {}).level || []).filter(function (x) { return x.name && x.pct; });
    var topC = ((d.cite || {}).top || []);

    var citeHtml = '';
    if (level.length) {
      citeHtml += '<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">' +
        '<div id="c-level" style="flex:0 0 150px"></div>' +
        '<div style="flex:1;min-width:150px">' + level.map(function (l, i) {
          var col = Chart.palette[i % Chart.palette.length];
          return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
            col + ';margin-right:6px"></i>' + S.esc(l.name) + '</span><b>' + (l.pct * 100).toFixed(1) + '%</b></div>';
        }).join('') + '</div></div>';
    }
    if (rate.length) {
      citeHtml += '<div style="margin-top:12px"><div style="font-size:12px;color:#8a94a6;margin-bottom:6px">TOP10 媒体平台引用贡献</div>' +
        '<div id="c-rate"></div></div>';
    }
    if (!citeHtml) citeHtml = '<div class="empty" style="padding:30px 8px"><b>暂无引用数据</b>原站未返回该项目的引用结构。</div>';

    /* ---- 意图覆盖 ---- */
    var qs = d.questions || [];
    var byDim = {};
    qs.forEach(function (q) {
      var k = (q.dim || '未标注').replace('维度', '');
      if (!byDim[k]) byDim[k] = { n: 0, hit: 0 };
      byDim[k].n++;
      if (q.p.some(function (p) { return (p.vis || 0) > 0; })) byDim[k].hit++;
    });
    var covHtml = Object.keys(byDim).map(function (k) {
      var o = byDim[k];
      var hp = o.n ? o.hit / o.n * 100 : 0;
      return '<div class="barrow"><div class="lbl">' + k + '（' + o.n + '）</div>' +
        '<div class="track"><i style="width:' + hp.toFixed(0) + '%;background:#0f9d58"></i></div>' +
        '<div class="val">' + hp.toFixed(0) + '%</div></div>';
    }).join('') || '<div class="empty" style="padding:20px 6px">无意图数据</div>';

    /* ---- 组装 ---- */
    box.innerHTML =
      head + kpis +
      '<div class="grid g2" style="margin-top:14px">' + trendBox + consBox + '</div>' +
      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>竞品格局</h3>' +
      '<p>按综合引用质量分排序，本品高亮</p></div></div>' + compHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h3>引用结构</h3>' +
      '<p>AI 生成回答时引用了谁的内容</p></div></div>' + citeHtml + '</div>' +
      '</div>' +

      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>意图覆盖</h3>' +
      '<p>按意图维度拆分，绿色为已命中比例</p></div></div>' + covHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h3>诊断结论</h3>' +
      '<p>规则引擎基于本题指标生成' + (win ? '，趋势口径为 ' + S.esc(S.dateLabel(win)) : '') + '</p></div></div>' +
      '<div class="callout">' + S.diagnose(t, d, win ? { slope: slope, vol: vol, days: win.d || S.daysBetween(win.f, win.t) } : null).map(function (c) { return '<div style="margin-bottom:6px">· ' + c + '</div>'; }).join('') + '</div>' +
      '</div></div>' +

      (topC.length ?
        '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
        '<div class="card-head" style="padding:16px 18px 10px;margin:0"><div><h3>被 AI 引用最多内容</h3>' +
        '<p>行业问题回答中参考最多的内容 TOP' + Math.min(10, topC.length) + '</p></div></div>' +
        '<div class="tbl-scroll"><table><thead><tr><th class="num" style="width:46px">#</th><th>内容</th><th>媒体平台</th><th class="num">引用次数</th></tr></thead><tbody>' +
        topC.slice(0, 10).map(function (c, i) {
          return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
            '<td style="max-width:560px">' + (c.url ? '<a href="' + S.esc(c.url) + '" target="_blank" class="tlink">' + S.esc(c.title || c.url) + '</a>' : S.esc(c.title || '—')) + '</td>' +
            '<td style="color:#5c6675">' + S.esc(c.media || '—') + '</td>' +
            '<td class="num"><b>' + S.fmt.num(c.n) + '</b></td></tr>';
        }).join('') + '</tbody></table></div></div>' : '') +

      '<div id="insAI" style="margin-top:14px"></div>' +

      '<div class="notice blue" style="margin-top:14px"><div><b>数据说明</b>：' +
      '本页上半部分的指标（可见度 / 排名 / 一致性 / 意图覆盖）全部由结构化数据实时计算；' +
      '下方的「AI 认知画像 / 消费者画像 / 口碑印象」取自平台「洞察报告 · AI 章节」的大模型归纳结果，' +
      '原文照录、不做改写，也<b>不参与</b>上方指标计算。若该品牌在原站尚未生成 AI 章节，此处会明确说明缺口。' +
      '完整定性版报告见「洞察报告输出 · 原站样例」。</div></div>';

    /* ---- 画图 ---- */
    if (hasTrend) {
      var visPts = tr.vis.map(function (p) { return { x: p.d, y: p.v }; });
      var t3Pts = (tr.top3 || []).map(function (p) { return { x: p.d, y: p.v }; });
      Chart.line(document.getElementById('c-trend'), {
        h: 196,
        zero: true,
        series: [
          { name: 'AI 可见度', color: '#2b6cf0', points: visPts },
          { name: 'Top3 提及率', color: '#e8478b', points: t3Pts }
        ],
        yFmt: function (v) { return (v * 100).toFixed(0) + '%'; },
        xFmt: function (d) { return S.fmt.day(d); }
      });
    }

    if (level.length) {
      Chart.donut(document.getElementById('c-level'), level.map(function (l) {
        return { label: l.name, value: l.pct };
      }), {
        size: 146,
        center: (level[0].pct * 100).toFixed(0) + '%',
        centerSub: '最大信源',
        fmt: function (v) { return (v * 100).toFixed(1) + '%'; }
      });
    }
    if (rate.length) {
      Chart.bars(document.getElementById('c-rate'), rate.slice(0, 8).map(function (r) {
        return { label: r.name, value: r.pct * 100 };
      }), { fmt: function (v) { return v.toFixed(1) + '%'; } });
    }

    paintAI(t);
  }

  /* ---- AI 认知画像 / 消费者画像 / 口碑印象（洞察报告 AI 章节） ---- */
  function paintAI(t) {
    var host = document.getElementById('insAI');
    if (!host) return;
    host.innerHTML = '<div class="card" style="padding:26px;text-align:center;color:#9aa5b8;font-size:12.5px">' +
      '正在读取 AI 认知章节…</div>';
    S.loadAI().then(function () {
      var p = S.aiBrand(t.brand);
      if (!p) {
        host.innerHTML = '<div class="card"><div class="card-head"><div><h3>AI 认知画像</h3>' +
          '<p>同一品牌在不同模型眼中是什么样、消费者结构与口碑正负面</p></div>' +
          S.tag('该品牌无章节', 'grey') + '</div>' +
          '<div class="notice"><div><b>为什么这一块是空的</b>：平台只为 <b>' + S.aiCount() +
          '</b> 个品牌生成过「洞察报告 · AI 章节」，本品牌不在其中。该章节由原站大模型对回答原文归纳，' +
          '本站不做模板文填充。如需补齐，需在原站对该品牌跑一次洞察报告。</div></div></div>';
        return;
      }
      var plats = p.p || [];
      var cp = p.cp || {}, rp = p.rp || {}, ps = p.ps || {}, sb = p.sb || {};
      var po = rp.po || [], ne = rp.ne || [];
      var sc = ps.sc || [];

      host.innerHTML =
        '<div class="card"><div class="card-head"><div><h3>AI 认知画像</h3>' +
        '<p>每个模型给出的一句话评价与该模型自己提炼的正负标签' +
        (p.d ? '（洞察任务 #' + p.t + ' · ' + S.esc(p.d) + '）' : '') + '</p></div>' +
        '<span class="tag blue">' + plats.length + ' 个模型</span></div>' +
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
        ((p.co || []).length ? '<div style="margin-top:14px"><div style="font-size:12.5px;font-weight:650;margin-bottom:6px">' +
          '跨模型共性认知</div>' + p.co.map(function (c) {
            return '<div class="stat-line" style="display:block;padding:7px 0">' +
              '<div style="display:flex;justify-content:space-between;gap:10px">' +
              '<b style="font-size:12.5px">' + S.esc(c.t) + '</b>' +
              '<span class="tag ' + (c.n >= 4 ? 'green' : 'amber') + '">' + (c.n || 0) + ' / ' + plats.length + '</span></div>' +
              '<div style="font-size:12px;color:#5c6675;line-height:1.7">' + S.esc(c.s) + '</div></div>';
          }).join('') + '</div>' : '') +
        ((p.di || []).length ? '<div style="margin-top:10px"><div style="font-size:12.5px;font-weight:650;margin-bottom:6px">' +
          '模型分歧点</div>' + p.di.map(function (c) {
            return '<div class="quote-card" style="margin-bottom:6px"><div class="qh">' + S.tag('分歧', 'amber') +
              '<b style="font-size:12.5px">' + S.esc(c.t) + '</b></div>' +
              '<div class="qt">' + S.esc(c.s) + '</div></div>';
          }).join('') + '</div>' : '') +
        (p.cs ? '<div class="notice" style="margin-top:10px"><div><b>一致性结论</b>：' + S.esc(p.cs) + '</div></div>' : '') +
        '</div>' +

        '<div class="grid g2" style="margin-top:14px">' +
        '<div class="card"><div class="card-head"><div><h3>消费者画像</h3>' +
        '<p>受众结构判断，' + (cp.dim || []).length + ' 个维度</p></div>' +
        ((cp.tags || []).length ? '<span class="tag blue">' + S.esc(cp.tags.join(' / ')) + '</span>' : '') + '</div>' +
        ((cp.dim || []).length ? cp.dim.map(function (x) {
          return '<div class="stat-line"><span>' + S.esc(x.l) + '</span><b>' + S.esc(x.v) + '</b></div>';
        }).join('') : '<div class="empty" style="padding:20px 6px">该章节未给出画像维度</div>') +
        '</div>' +
        '<div class="card"><div class="card-head"><div><h3>口碑印象</h3>' +
        '<p>正面 ' + po.length + ' 条 · 负面 ' + ne.length + ' 条</p></div></div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
        '<div><div style="font-size:12px;font-weight:650;color:#0f7a44;margin-bottom:5px">正面</div>' +
        (po.map(function (x) {
          return '<div style="font-size:12px;line-height:1.7;padding:5px 0;border-bottom:1px dashed #eef1f6">+ ' +
            S.esc(x.t) + '</div>';
        }).join('') || '<div class="hint">未列出</div>') + '</div>' +
        '<div><div style="font-size:12px;font-weight:650;color:#c0392b;margin-bottom:5px">负面</div>' +
        (ne.map(function (x) {
          return '<div style="font-size:12px;line-height:1.7;padding:5px 0;border-bottom:1px dashed #eef1f6">− ' +
            S.esc(x.t) + '</div>';
        }).join('') || '<div class="hint">未列出</div>') + '</div></div></div>' +
        '</div>' +

        (sc.length ? '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>购买场景</h3>' +
          '<p>AI 认为该品类被购买的真实触发场景</p></div>' +
          ((ps.tags || []).length ? '<span class="tag grey">' + S.esc(ps.tags.join(' / ')) + '</span>' : '') + '</div>' +
          '<div class="grid g3" style="gap:8px">' + sc.map(function (x) {
            return '<div class="card tight" style="box-shadow:none;border:1px solid #eef1f6">' +
              '<b style="font-size:12.5px">' + S.esc(x.t) + '</b>' +
              '<div style="font-size:11.5px;color:#5c6675;line-height:1.65;margin-top:4px">' + S.esc(x.s) + '</div></div>';
          }).join('') + '</div></div>' : '') +

        ((sb.seg || []).length ? '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>替代品分段</h3>' +
          '<p>AI 在回答「不买它还能买谁」时给出的分段替代集合</p></div></div>' +
          (sb.seg || []).map(function (g) {
            return '<div class="stat-line" style="align-items:flex-start"><span style="flex:0 0 72px">' +
              S.esc(g.l) + '</span><b style="text-align:left;font-weight:400">' +
              (g.b || []).map(function (b) { return '<span class="chip">' + S.esc(b) + '</span>'; }).join('') + '</b></div>';
          }).join('') + '</div>' : '');
    }).catch(function () {
      host.innerHTML = '';
    });
  }

  window.ViewInsight = { render: render };
})();
