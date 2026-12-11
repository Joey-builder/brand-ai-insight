/* view-overview.js — 分析总览 */
(function () {
  'use strict';

  function render(root) {
    var m = S.meta;
    var have = S.withData();

    /* ---- KPI ---- */
    var kpis = '<div class="kpis">' +
      S.kpi({
        label: '监控项目', value: m.tasks, unit: '个',
        sub: '其中 ' + m.withData + ' 个已有监测结果', sub2: '覆盖 ' + m.categories + ' 个品类'
      }) +
      S.kpi({
        label: '平均 AI 可见度', value: (m.avgVis * 100).toFixed(2), unit: '%',
        color: '#2b6cf0', sub: '中位数 ' + (m.medianVis * 100).toFixed(2) + '%', sub2: '214 个项目均值'
      }) +
      S.kpi({
        label: '平均 AI 排名', value: m.avgRank.toFixed(1), unit: '位',
        sub: '行业内可见度位次均值', sub2: '位次越小越好'
      }) +
      S.kpi({
        label: '意图命中率', value: (m.avgHit * 100).toFixed(1), unit: '%',
        color: '#0f9d58', sub: '问题 × 平台 有露出的比例', sub2: '共 ' + m.questions + ' 条意图'
      }) +
      S.kpi({
        label: '监控中任务', value: m.monitoring, unit: '个',
        sub: '其余 ' + (m.tasks - m.monitoring) + ' 个已停止', sub2: '数据截至 ' + m.updated
      }) +
      '</div>';

    /* ---- 分布 ---- */
    var buckets = m.buckets.map(function (v, i) {
      var lab = i === 9 ? '90%+' : (i * 10) + '-' + (i * 10 + 10) + '%';
      return { label: lab, value: v, color: i >= 5 ? '#2b6cf0' : (i >= 3 ? '#7aa5f7' : '#c3d4f2') };
    });

    /* ---- 品类 ---- */
    var cats = m.topCats.slice().sort(function (a, b) { return b.avgVis - a.avgVis; })
      .map(function (c) { return { label: c.name, value: c.avgVis * 100, sub: c.n }; });

    /* ---- 趋势 ---- */
    var tr = m.trend;

    /* ---- 象限: 可见度 × 意图命中率 ---- */
    var pts = have.map(function (t) {
      return {
        x: t.vis * 100,
        y: (t.hit || 0) * 100,
        label: t.brand,
        hi: t.vis >= 0.5,
        onClick: function () { App.go('#/insight?brand=' + encodeURIComponent(t.brand)); }
      };
    });

    /* ---- 健康度榜 ---- */
    var top = have.slice().sort(function (a, b) { return (b.health || 0) - (a.health || 0); }).slice(0, 12);
    var rows = top.map(function (t, i) {
      var lv = S.level(t.vis);
      return '<tr class="clickable" data-brand="' + S.esc(t.brand) + '">' +
        '<td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
        '<td><span class="tlink">' + S.esc(t.brand) + '</span></td>' +
        '<td style="color:#5c6675">' + S.esc(t.cat) + '</td>' +
        '<td class="num"><b>' + S.fmt.pct(t.vis) + '</b></td>' +
        '<td class="num">' + S.fmt.num(t.rank) + '</td>' +
        '<td class="num">' + S.fmt.pct(t.hit, 0) + '</td>' +
        '<td class="num" style="color:' + S.healthColor(t.health) + ';font-weight:700">' + S.fmt.num(t.health, 0) + '</td>' +
        '<td>' + S.tag(lv.label, lv.cls) + '</td>' +
        '</tr>';
    }).join('');

    root.innerHTML =
      '<div class="page-head fade">' +
      '<div><h1>分析总览</h1><p>基于 287 个真实品牌监控项目的横截面分析：可见度分布、平台差异、品类基准与竞争象限。点击任意品牌进入体检。</p></div>' +
      '<div class="head-actions">' +
      '<button class="btn" id="toMonitor">查看监控任务</button>' +
      '<button class="btn primary" id="toBuild">生成研究报告</button>' +
      '</div></div>' +

      kpis +

      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>AI 可见度分布</h3>' +
      '<p>按 10% 分档统计 ' + have.length + ' 个有数据项目，长尾明显</p></div>' +
      '<span class="tag amber">' + ((m.buckets[0] / have.length * 100).toFixed(0)) + '% 低于 10%</span></div>' +
      '<div id="c-dist"></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>各平台平均可见度</h3>' +
      '<p>同一批项目在不同大模型上的表现差异，反映平台偏好</p></div></div>' +
      '<div id="c-plat"></div></div>' +
      '</div>' +

      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>品类基准 TOP 10</h3>' +
      '<p>按品类内项目平均可见度排序，仅统计有数据品类</p></div></div>' +
      '<div id="c-cat"></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>趋势方向</h3>' +
      '<p>按可见度序列回归斜率判定，|斜率| &lt; 0.08pp/期 视为平稳</p></div></div>' +
      '<div style="display:flex;align-items:center;gap:22px">' +
      '<div id="c-trend" style="flex:0 0 170px"></div>' +
      '<div style="flex:1">' +
      '<div class="stat-line"><span>上升</span><b class="up">' + tr.up + ' 个</b></div>' +
      '<div class="stat-line"><span>平稳</span><b>' + tr.flat + ' 个</b></div>' +
      '<div class="stat-line"><span>下滑</span><b class="down">' + tr.down + ' 个</b></div>' +
      '<div class="stat-line"><span>样本不足</span><b>' + (tr.na || 0) + ' 个</b></div>' +
      '<div class="stat-line"><span>意图维度分布</span><b>' +
      m.dims.map(function (d) { return d.name.replace('维度', '') + ' ' + d.n; }).join(' · ') + '</b></div>' +
      '</div></div></div>' +
      '</div>' +

      '<div class="card" style="margin-top:14px">' +
      '<div class="card-head"><div><h3>可见度 × 意图命中率 竞争象限</h3>' +
      '<p>横轴 = AI 可见度，纵轴 = 意图命中率（问题 × 平台 有露出的比例）。虚线为全库中位数分割，点击圆点直达品牌体检。</p></div>' +
      '<div style="font-size:11.5px;color:#8a94a6">中位可见度 ' + (m.medianVis * 100).toFixed(1) + '%</div></div>' +
      '<div id="c-quad"></div>' +
      '</div>' +

      '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 4px;margin:0"><div><h3>品牌健康度榜 TOP 12</h3>' +
      '<p>健康度 = 可见度 45 + 位次 25 + 意图命中 20 + 稳定性 10</p></div>' +
      '<button class="btn sm" id="toAll">全部品牌</button></div>' +
      '<div class="tbl-scroll"><table><thead><tr>' +
      '<th class="num" style="width:50px">#</th><th>品牌</th><th>品类</th>' +
      '<th class="num">AI 可见度</th><th class="num">排名</th><th class="num">命中率</th>' +
      '<th class="num">健康度</th><th>分级</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '</div>' +

      '<div class="notice blue" style="margin-top:14px">' +
      '<div><b>数据说明</b>：本页所有指标来自原站监控接口的真实返回值，未做任何模拟。73 个尚无监测结果的项目不参与聚合计算。' +
      '「健康度」为本站在原始指标上叠加的派生评分，算法固定且可复算（见需求文档 3.2 节）。</div></div>';

    /* ---- 绑定 ---- */
    document.getElementById('toMonitor').onclick = function () { App.go('#/monitor'); };
    document.getElementById('toBuild').onclick = function () { App.go('#/build'); };
    document.getElementById('toAll').onclick = function () { App.go('#/monitor?sort=vis'); };
    root.querySelectorAll('tr[data-brand]').forEach(function (tr) {
      tr.onclick = function () { App.go('#/insight?brand=' + encodeURIComponent(tr.dataset.brand)); };
    });

    /* ---- 画图 ---- */
    Chart.columns(document.getElementById('c-dist'), buckets, {
      h: 196, yFmt: function (v) { return v; }, fmt: function (v) { return v + ' 个'; }
    });

    Chart.bars(document.getElementById('c-plat'), m.platforms.map(function (p) {
      return { label: p.p, value: p.avg * 100 };
    }), { fmt: function (v) { return v.toFixed(1) + '%'; }, max: 50 });

    Chart.bars(document.getElementById('c-cat'), cats, {
      fmt: function (v) { return v.toFixed(1) + '%'; }
    });

    /* 配色与右侧文字一致: 涨红跌绿（A 股习惯）, 避免图例与数字打架 */
    var trendSegs = [
      { label: '上升', value: tr.up, color: '#d93b3b' },
      { label: '平稳', value: tr.flat, color: '#c3ccdb' },
      { label: '下滑', value: tr.down, color: '#0f9d58' }
    ];
    if (tr.na) trendSegs.push({ label: '样本不足', value: tr.na, color: '#eef1f7' });
    Chart.donut(document.getElementById('c-trend'), trendSegs,
      { size: 160, center: (tr.up + tr.flat + tr.down) + '', centerSub: '可判定趋势' });

    Chart.scatter(document.getElementById('c-quad'), {
      points: pts,
      h: 330,
      xFmt: function (v) { return v.toFixed(0) + '%'; },
      yFmt: function (v) { return v.toFixed(0) + '%'; },
      xTitle: 'AI 可见度 →',
      yTitle: '意图命中率 ↑',
      quadX: m.medianVis * 100,
      quadY: m.avgHit * 100,
      quadLabels: [
        { text: '潜力区 · 意图命中高但可见度低', right: false, bottom: false },
        { text: '健康区 · 高可见高命中', right: true, bottom: false },
        { text: '失声区 · 双低', right: false, bottom: true },
        { text: '虚高区 · 可见度靠品牌词撑起', right: true, bottom: true }
      ],
      tipFmt: function (p) {
        return '可见度 <b>' + p.x.toFixed(2) + '%</b><br>意图命中率 <b>' + p.y.toFixed(0) + '%</b>';
      }
    });
  }

  window.ViewOverview = { render: render };
})();
