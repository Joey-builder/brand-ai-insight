/* view-monitor.js — 品牌监控（任务台 + 监控看板） */
(function () {
  'use strict';

  var PAGE = 20;
  var st = { q: '', cat: '', status: '', plat: '', sort: 'created', page: 1 };

  /* ======================= 列表 ======================= */
  function renderList(root, params) {
    st.q = params.get('q') || '';
    st.cat = params.get('cat') || '';
    st.status = params.get('status') || '';
    st.plat = params.get('plat') || '';
    st.sort = params.get('sort') || 'created';
    st.page = +(params.get('page') || 1);

    var plats = S.allPlatforms().filter(function (p) {
      return S.tasks.some(function (t) { return (t.platforms || []).indexOf(p) >= 0; });
    });

    root.innerHTML =
      '<div class="page-head fade"><div><h1>品牌监控</h1>' +
      '<p>全部 ' + S.meta.tasks + ' 个监控项目。相比原站列表，这里新增了「AI 可见度 / 排名 / 命中率」三列，便于直接排序定位问题项目。</p></div>' +
      '<div class="head-actions"><button class="btn" id="exp">导出 CSV</button>' +
      '<button class="btn primary" id="newTask">新建监控（说明）</button></div></div>' +
      '<div class="kpis" id="mkpi"></div>' +
      '<div class="filterbar" style="margin-top:14px">' +
      '<div class="field grow"><span class="ico">' + S.icon('target', 13) + '</span>' +
      '<input id="fq" placeholder="搜索项目名称 / 品牌 / 品类" value="' + S.esc(st.q) + '"></div>' +
      '<div class="field"><select id="fcat"><option value="">全部品类</option>' +
      S.catOptions().map(function (c) { return '<option' + (c === st.cat ? ' selected' : '') + '>' + S.esc(c) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><select id="fst"><option value="">全部状态</option>' +
      ['MONITORING', 'STOPPED'].map(function (v) {
        return '<option value="' + v + '"' + (v === st.status ? ' selected' : '') + '>' +
          (v === 'MONITORING' ? '监控中' : '已停止') + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field"><select id="fpl"><option value="">全部平台</option>' +
      plats.map(function (p) { return '<option' + (p === st.plat ? ' selected' : '') + '>' + p + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><select id="fsort">' +
      [['created', '按创建时间'], ['vis', '按 AI 可见度'], ['health', '按健康度'], ['hit', '按意图命中率'], ['rank', '按 AI 排名']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === st.sort ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select></div>' +
      '<button class="btn ghost" id="freset">重置</button>' +
      '</div>' +
      '<div id="mlist"></div>';

    /* KPI */
    var have = S.withData();
    document.getElementById('mkpi').innerHTML =
      S.kpi({ label: '监控项目', value: S.meta.tasks, unit: '个', sub: S.meta.withData + ' 个已有数据', sub2: S.meta.categories + ' 个品类' }) +
      S.kpi({ label: '监控中', value: S.meta.monitoring, unit: '个', sub: '其余已停止', sub2: '状态取自原站' }) +
      S.kpi({ label: '平均 AI 可见度', value: (S.meta.avgVis * 100).toFixed(2), unit: '%', color: '#2b6cf0', sub: '中位 ' + (S.meta.medianVis * 100).toFixed(1) + '%', sub2: '有数据项目均值' }) +
      S.kpi({ label: '低于 10% 的项目', value: S.meta.buckets[0], unit: '个', color: '#e8901a', sub: '占比 ' + (S.meta.buckets[0] / have.length * 100).toFixed(0) + '%', sub2: '近乎失声' }) +
      S.kpi({ label: '意图命中率', value: (S.meta.avgHit * 100).toFixed(0), unit: '%', color: '#0f9d58', sub: S.meta.questions + ' 条意图总量', sub2: '问题 × 平台均值' });

    bind();
    paintList();
  }

  function filtered() {
    var q = st.q.toLowerCase();
    var arr = S.tasks.filter(function (t) {
      if (st.cat && t.cat !== st.cat) return false;
      if (st.status && t.status !== st.status) return false;
      if (st.plat && (t.platforms || []).indexOf(st.plat) < 0) return false;
      if (q) {
        var hay = (t.name + ' ' + t.brand + ' ' + t.cat).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = st.sort;
    arr.sort(function (a, b) {
      if (key === 'vis' || key === 'health' || key === 'hit') {
        return (b[key] == null ? -1 : b[key]) - (a[key] == null ? -1 : a[key]);
      }
      if (key === 'rank') {
        if (a.rank == null) return 1;
        if (b.rank == null) return -1;
        return a.rank - b.rank;
      }
      return String(b.created).localeCompare(String(a.created));
    });
    return arr;
  }

  function paintList() {
    var arr = filtered();
    var total = arr.length;
    var page = Math.min(st.page, Math.max(1, Math.ceil(total / PAGE)));
    st.page = page;
    var slice = arr.slice((page - 1) * PAGE, page * PAGE);

    var rows = slice.map(function (t, i) {
      var lv = S.level(t.vis);
      return '<tr class="clickable" data-id="' + t.id + '">' +
        '<td class="num" style="color:#9aa5b8">' + ((page - 1) * PAGE + i + 1) + '</td>' +
        '<td><span class="tlink">' + S.esc(t.name) + '</span></td>' +
        '<td>' + S.esc(t.brand) + '</td>' +
        '<td style="color:#5c6675">' + S.esc(t.cat) + '</td>' +
        '<td style="color:#8a94a6;font-size:12px">' + S.esc(t.created) + '</td>' +
        '<td>' + S.statusTag(t) + '</td>' +
        '<td style="font-size:11.5px;color:#5c6675">' +
        (t.platforms || []).slice(0, 2).join(' · ') + ((t.platforms || []).length > 2 ? ' +' + ((t.platforms || []).length - 2) : '') +
        '</td>' +
        '<td class="num"><b' + (t.vis == null ? ' style="color:#c3ccdb"' : '') + '>' + S.fmt.pct(t.vis) + '</b></td>' +
        '<td class="num">' + S.fmt.num(t.rank) + '</td>' +
        '<td class="num">' + S.fmt.pct(t.hit, 0) + '</td>' +
        '<td>' + (t.vis == null ? S.tag('无数据', 'grey') : S.tag(lv.label, lv.cls)) + '</td>' +
        '</tr>';
    }).join('');

    var pg = S.pager(total, page, PAGE, function (p) { st.page = p; paintList(); });

    document.getElementById('mlist').innerHTML =
      '<div class="tbl-wrap"><div class="tbl-scroll"><table><thead><tr>' +
      '<th class="num" style="width:52px">#</th><th>项目名称</th><th>品牌</th><th>品类</th>' +
      '<th>创建日期</th><th>任务状态</th><th>监测平台</th>' +
      '<th class="num">AI 可见度</th><th class="num">排名</th><th class="num">命中率</th><th>分级</th>' +
      '</tr></thead><tbody>' + (rows || '<tr><td colspan="11">' + S.empty('没有符合条件的项目', '试试重置筛选条件') + '</td></tr>') +
      '</tbody></table></div>' + pg.html + '</div>';

    pg.bind(document.getElementById('mlist'));
    document.querySelectorAll('#mlist tr[data-id]').forEach(function (tr) {
      tr.onclick = function () { App.go('#/monitor/' + tr.dataset.id); };
    });
  }

  function bind() {
    var q = document.getElementById('fq');
    var timer;
    q.oninput = function () {
      clearTimeout(timer);
      timer = setTimeout(function () { st.q = q.value; st.page = 1; paintList(); }, 200);
    };
    ['fcat|cat', 'fst|status', 'fpl|plat', 'fsort|sort'].forEach(function (pair) {
      var p = pair.split('|');
      var el = document.getElementById(p[0]);
      el.onchange = function () { st[p[1]] = el.value; st.page = 1; paintList(); };
    });
    document.getElementById('freset').onclick = function () {
      st.q = ''; st.cat = ''; st.status = ''; st.plat = ''; st.sort = 'created'; st.page = 1;
      App.go('#/monitor');
    };
    document.getElementById('exp').onclick = function () { exportCSV(filtered()); };
    document.getElementById('newTask').onclick = function () {
      App.modal('新建监控任务',
        '<div class="notice blue" style="margin-bottom:12px"><div>原站的创建流程是 4 步向导：' +
        '<b>①基础信息</b>（项目名 / 品牌 / 类目 / 官网，品牌填写后自动推荐品类与竞品）→ ' +
        '<b>②分析配置</b>（分析级别：品牌级 / 产品级 / 型号级；竞品最多 5 个）→ ' +
        '<b>③监控配置</b>（AI 平台多选、单问题监测 1–3 次、持续时间一周/一个月）→ ' +
        '<b>④问题配置</b>（系统按品类/品牌/场景三维生成 10 条高频问题，可勾选删改）。' +
        '创建后第二天开始出数据。</div></div>' +
        '<div class="hint">本站为纯静态分析站，不写入原站数据库，因此不提供真实创建。' +
        '如需新增监控项目，请在及木原站创建，本站数据层可重新采集。</div>');
    };
  }

  function exportCSV(arr) {
    var head = ['项目名称', '品牌', '品类', '创建日期', '状态', '平台', 'AI可见度', '排名', '提及位置', '首位提及率', 'Top3提及率', '意图命中率', '健康度'];
    var lines = [head.join(',')];
    arr.forEach(function (t) {
      lines.push([
        csv(t.name), csv(t.brand), csv(t.cat), t.created, t.statusLabel,
        csv((t.platforms || []).join('|')),
        t.vis == null ? '' : (t.vis * 100).toFixed(2) + '%',
        t.rank == null ? '' : t.rank,
        t.pos == null ? '' : t.pos,
        t.top1 == null ? '' : (t.top1 * 100).toFixed(2) + '%',
        t.top3 == null ? '' : (t.top3 * 100).toFixed(2) + '%',
        t.hit == null ? '' : (t.hit * 100).toFixed(1) + '%',
        t.health == null ? '' : t.health
      ].join(','));
    });
    dl('\ufeff' + lines.join('\n'), 'brand-monitor-tasks.csv', 'text/csv');
  }

  function csv(s) {
    s = String(s == null ? '' : s);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function dl(content, name, mime) {
    var b = new Blob([content], { type: mime + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* ======================= 看板 ======================= */
  var TABS = [
    ['key', '数据洞察'], ['cmp', '竞品对比'], ['ref', '引用分析'],
    ['opt', '优化内容追踪'], ['info', '任务详情']
  ];
  var dash = { metric: 'vis', plat: '' };

  function renderDash(root, params, id) {
    var t = S.task(id);
    if (!t) { root.innerHTML = S.empty('任务不存在', '该监控项目可能已被删除'); return; }
    var tab = params.get('tab') || 'key';

    root.innerHTML =
      '<div class="crumb"><b>品牌监控</b><i>/</i>监控看板</div>' +
      '<div class="dash-head"><span class="t">' + S.esc(t.name) + '</span>' +
      S.statusTag(t) + '<span style="font-size:12px;color:#8a94a6">' + S.esc(t.brand) + ' · ' + S.esc(t.cat) + '</span>' +
      '<div style="margin-left:auto;display:flex;gap:8px">' +
      '<button class="btn sm" id="backList">返回列表</button>' +
      '<button class="btn sm" id="toCite">引用分析</button>' +
      '<button class="btn sm" id="toQA">AI 问答</button>' +
      '<button class="btn sm" id="toInsight">品牌体检</button>' +
      '<button class="btn sm primary" id="toBuild">生成报告</button></div></div>' +
      '<div class="tabs">' + TABS.map(function (x) {
        return '<div class="tab' + (x[0] === tab ? ' on' : '') + '" data-tab="' + x[0] + '">' + x[1] + '</div>';
      }).join('') + '</div>' +
      '<div id="dashBody"><div class="loading"><div class="spin"></div>加载看板…</div></div>';

    document.getElementById('backList').onclick = function () { App.go('#/monitor'); };
    document.getElementById('toCite').onclick = function () { App.go('#/cite?task=' + t.id); };
    document.getElementById('toQA').onclick = function () { App.go('#/qa?task=' + t.id); };
    document.getElementById('toInsight').onclick = function () { App.go('#/insight?task=' + t.id); };
    document.getElementById('toBuild').onclick = function () { App.go('#/build?task=' + t.id); };
    root.querySelectorAll('.tab').forEach(function (el) {
      el.onclick = function () { App.go('#/monitor/' + t.id + '?tab=' + el.dataset.tab); };
    });

    S.loadDetail().then(function () {
      var d = S.detail(t.id);
      var box = document.getElementById('dashBody');
      if (!d) { box.innerHTML = S.empty('该项目暂无监测数据', '原站未返回指标明细，无法展示看板。'); return; }
      if (tab === 'key') paintKey(box, t, d);
      else if (tab === 'cmp') paintCmp(box, t, d);
      else if (tab === 'ref') paintRef(box, t, d);
      else if (tab === 'opt') paintOpt(box, t, d);
      else paintInfo(box, t, d);
    }).catch(function () {
      document.getElementById('dashBody').innerHTML = S.empty('明细加载失败', '请通过本地 HTTP 服务打开。');
    });
  }

  /* ---- 数据洞察 ---- */
  function paintKey(box, t, d) {
    var qs = d.questions || [];
    var tr = d.trends || {};

    var plats = S.allPlatforms().filter(function (p) {
      return qs.some(function (q) { return q.p.some(function (x) { return x.c === p; }); });
    });

    var head = '<div class="kpis">' +
      S.kpi({ label: 'AI 可见度', value: (t.vis * 100).toFixed(2), unit: '%', pop: t.visPop, sub: '品牌在大模型回答中的露出比例' }) +
      S.kpi({ label: 'AI 提及位置', value: S.fmt.num(t.pos), unit: '', pop: t.posPop, sub: '被提及时所处的位次' }) +
      S.kpi({ label: 'AI 可见度排名', value: S.fmt.num(t.rank), unit: '位', pop: t.rankPop, sub: '本行业下的可见度位次' }) +
      S.kpi({ label: 'Top3 提及率', value: (t.top3 * 100).toFixed(2), unit: '%', pop: t.top3Pop, sub: '出现在前三位推荐的比例' }) +
      '</div>';

    var charts = '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>AI 可见度趋势</h3><p>所选时间内品牌或产品 AI 可见度变化</p></div></div><div id="d1"></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>Top3 提及率趋势</h3><p>进入前三推荐的比例随时间变化</p></div></div><div id="d2"></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>AI 提及位置趋势</h3><p>被提及时所处位次的变化（数值越小越靠前）</p></div></div><div id="d3"></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>AI 可见度排名趋势</h3><p>行业位次随时间变化（数值越小越靠前）</p></div></div><div id="d4"></div></div>' +
      '</div>';

    var matrix = '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 8px;margin:0"><div><h3>监测问题提及详情</h3>' +
      '<p>各问题在每个 AI 平台中的监测表现，共 ' + qs.length + ' 条意图</p></div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
      '<div class="seg" id="mseg">' +
      [['vis', '可见度'], ['top1', '首位提及'], ['top3', 'Top3 提及']].map(function (m) {
        return '<button data-m="' + m[0] + '"' + (dash.metric === m[0] ? ' class="on"' : '') + '>' + m[1] + '</button>';
      }).join('') + '</div>' +
      '<button class="btn sm" id="expq">下载明细</button></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr><th class="num" style="width:46px">#</th><th>问题内容</th><th>意图维度</th>' +
      plats.map(function (p) { return '<th class="num">' + p + '</th>'; }).join('') +
      '<th class="num">均值</th></tr></thead><tbody id="qbody"></tbody></table></div></div>';

    box.innerHTML = head + charts + matrix;

    function renderQ() {
      var key = dash.metric;
      var tb = document.getElementById('qbody');
      tb.innerHTML = qs.map(function (q, i) {
        var pm = {};
        q.p.forEach(function (p) { pm[p.c] = p; });
        var vals = q.p.map(function (p) { return p[key] || 0; });
        var avg = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
        return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
          '<td style="max-width:320px">' + S.esc(q.q) + '</td>' +
          '<td>' + S.tag((q.dim || '—').replace('维度', ''), 'blue') + '</td>' +
          plats.map(function (p) {
            var x = pm[p];
            if (!x) return '<td class="num" style="color:#d5dbe6">—</td>';
            var v = x[key];
            var hot = v > 0;
            return '<td class="num" style="' + (hot ? 'font-weight:600;color:#1f2329' : 'color:#c3ccdb') + '">' +
              (v == null ? '—' : (v * 100).toFixed(1) + '%') + '</td>';
          }).join('') +
          '<td class="num"><b>' + (avg * 100).toFixed(1) + '%</b></td></tr>';
      }).join('');
    }
    renderQ();

    box.querySelectorAll('#mseg button').forEach(function (b) {
      b.onclick = function () {
        dash.metric = b.dataset.m;
        box.querySelectorAll('#mseg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        renderQ();
      };
    });
    document.getElementById('expq').onclick = function () {
      var head2 = ['问题', '意图维度', '场景标签'].concat(plats).concat(['均值可见度']);
      var lines = [head2.join(',')];
      qs.forEach(function (q) {
        var pm = {};
        q.p.forEach(function (p) { pm[p.c] = p; });
        var vals = q.p.map(function (p) { return p.vis || 0; });
        var avg = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
        lines.push([csv(q.q), q.dim, q.scene].concat(plats.map(function (p) {
          return pm[p] && pm[p].vis != null ? (pm[p].vis * 100).toFixed(2) + '%' : '';
        })).concat([(avg * 100).toFixed(2) + '%']).join(','));
      });
      dl('\ufeff' + lines.join('\n'), t.name + '-意图明细.csv', 'text/csv');
    };

    var mk = function (el, series, opts) {
      var node = document.getElementById(el);
      if (!node) return;
      var pts = (series || []).map(function (p) { return { x: p.d, y: p.v }; });
      if (pts.filter(function (p) { return p.y != null; }).length < 3) {
        node.innerHTML = '<div class="empty" style="padding:34px 8px">您的监控对象在所选时间内暂无足够数据点</div>';
        return;
      }
      Chart.line(node, Object.assign({
        h: 170, zero: true,
        series: [{ name: opts.name, color: opts.color, points: pts }],
        yFmt: opts.fmt, xFmt: function (x) { return S.fmt.day(x); }
      }, opts.extra || {}));
    };
    mk('d1', tr.vis, { name: 'AI 可见度', color: '#2b6cf0', fmt: function (v) { return (v * 100).toFixed(0) + '%'; } });
    mk('d2', tr.top3, { name: 'Top3 提及率', color: '#e8478b', fmt: function (v) { return (v * 100).toFixed(0) + '%'; } });
    mk('d3', tr.pos, { name: '提及位置', color: '#e8901a', fmt: function (v) { return v.toFixed(0); } });
    mk('d4', tr.rank, { name: '可见度排名', color: '#7b61ff', fmt: function (v) { return v.toFixed(0); }, extra: { invert: true, zero: false } });
  }

  /* ---- 竞品对比 ---- */
  function paintCmp(box, t, d) {
    var comp = d.comp || [];
    var ct = d.compTrends;

    var lines = [];
    if (ct && ct.dates && ct.dates.length >= 3 && ct.series.length) {
      lines = ct.series.map(function (s, i) {
        return {
          name: s.brand + (s.self ? '（本品）' : ''),
          color: s.self ? '#2b6cf0' : Chart.palette[(i + 1) % Chart.palette.length],
          points: s.v.map(function (v, k) { return { x: ct.dates[k], y: v }; })
        };
      });
    }

    var rankRows = comp.map(function (c) {
      return '<div class="rankrow' + (c.self ? ' self' : '') + '">' +
        '<div class="no' + (c.rank <= 3 ? ' t' + c.rank : '') + '">' + c.rank + '</div>' +
        '<div class="nm">' + S.esc(c.brand) + (c.self ? ' <span class="tag blue" style="height:17px;font-size:10px">本品</span>' : '') + '</div>' +
        '<div class="track"><i style="width:' + Math.min(100, (c.score || 0) * 100).toFixed(0) + '%"></i></div>' +
        '<div class="val">' + (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + '</div></div>';
    }).join('');

    box.innerHTML =
      '<div class="card"><div class="card-head"><div><h3>竞品 AI 可见度趋势</h3>' +
      '<p>所选时间段内，本品与关注竞品的可见度走势' + (lines.length ? '' : '（原站返回的时间点不足 3 个）') + '</p></div></div>' +
      (lines.length ? '<div id="cmpTrend"></div>' :
        '<div class="empty" style="padding:36px 8px">所选时间下暂无足够趋势数据</div>') + '</div>' +

      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>竞品 AI 可见度排名</h3>' +
      '<p>所选时间段内，本品在同行业竞品中的可见度位次</p></div></div>' +
      (comp.length ? rankRows : '<div class="empty" style="padding:30px 8px">所选时间下暂无数据</div>') + '</div>' +

      '<div class="card" style="padding:0;overflow:hidden"><div class="card-head" style="padding:16px 18px 10px;margin:0">' +
      '<div><h3>排名明细</h3><p>综合引用质量分 / 首位提及率 / Top3 提及率</p></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr><th class="num">#</th><th>品牌</th>' +
      '<th class="num">综合分</th><th class="num">首位</th><th class="num">Top3</th></tr></thead><tbody>' +
      (comp.length ? comp.map(function (c) {
        return '<tr' + (c.self ? ' style="background:#f2f7ff"' : '') + '><td class="num" style="color:#9aa5b8">' + c.rank + '</td>' +
          '<td>' + S.esc(c.brand) + (c.self ? ' <span class="tag blue" style="height:17px;font-size:10px">本品</span>' : '') + '</td>' +
          '<td class="num">' + (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + '</td>' +
          '<td class="num">' + (c.top1 == null ? '—' : (c.top1 * 100).toFixed(1) + '%') + '</td>' +
          '<td class="num">' + (c.top3 == null ? '—' : (c.top3 * 100).toFixed(1) + '%') + '</td></tr>';
      }).join('') : '<tr><td colspan="5"><div class="empty" style="padding:26px">暂无数据</div></td></tr>') +
      '</tbody></table></div></div></div>' +

      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>本品排名趋势</h3>' +
      '<p>行业位次变化，数值越小越靠前</p></div></div><div id="cmpSelf"></div></div>';

    if (lines.length) {
      Chart.line(document.getElementById('cmpTrend'), {
        h: 240, zero: true, series: lines, xTicks: 8,
        yFmt: function (v) { return (v * 100).toFixed(0) + '%'; },
        xFmt: function (x) { return S.fmt.day(x); }
      });
    }
    var rk = ((d.trends || {}).rank || []).map(function (p) { return { x: p.d, y: p.v }; });
    if (rk.filter(function (p) { return p.y != null; }).length >= 3) {
      Chart.line(document.getElementById('cmpSelf'), {
        h: 180, zero: false, invert: true,
        series: [{ name: '可见度排名', color: '#7b61ff', points: rk }],
        yFmt: function (v) { return v.toFixed(0); },
        xFmt: function (x) { return S.fmt.day(x); }
      });
    } else {
      document.getElementById('cmpSelf').innerHTML = '<div class="empty" style="padding:34px 8px">所选时间下暂无排名趋势数据</div>';
    }
  }

  /* ---- 引用分析 ---- */
  function paintRef(box, t, d) {
    var cite = d.cite || {};
    var rate = (cite.rate || []).filter(function (x) { return x.pct; });
    var level = (cite.level || []).filter(function (x) { return x.pct; });
    var top = cite.top || [];

    if (!rate.length && !level.length && !top.length) {
      box.innerHTML = '<div class="card">' + S.empty('暂无引用数据', '原站未返回该项目的引用结构（可能监测时间不足或平台未回传）。') + '</div>';
      return;
    }

    box.innerHTML =
      '<div class="grid g2">' +
      '<div class="card"><div class="card-head"><div><h3>引用率 · 行业分析</h3>' +
      '<p>AI 生成行业问题回答时，参考的背景信息来源分布</p></div></div>' +
      (rate.length ? '<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">' +
        '<div id="r1" style="flex:0 0 168px"></div>' +
        '<div style="flex:1;min-width:170px">' + rate.slice(0, 11).map(function (r, i) {
          return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
            Chart.palette[i % Chart.palette.length] + ';margin-right:6px"></i>' + S.esc(r.name) + '</span>' +
            '<b>' + (r.pct * 100).toFixed(1) + '%</b></div>';
        }).join('') + '</div></div>'
        : '<div class="empty" style="padding:30px 8px">暂无数据</div>') + '</div>' +

      '<div class="card"><div class="card-head"><div><h3>引用站点分类</h3>' +
      '<p>AI 引用内容按信源层级归类</p></div></div>' +
      (level.length ? '<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">' +
        '<div id="r2" style="flex:0 0 168px"></div>' +
        '<div style="flex:1;min-width:170px">' + level.map(function (l, i) {
          return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
            Chart.palette[i % Chart.palette.length] + ';margin-right:6px"></i>' + S.esc(l.name) + '</span>' +
            '<b>' + (l.pct * 100).toFixed(1) + '%</b></div>';
        }).join('') + '</div></div>'
        : '<div class="empty" style="padding:30px 8px">暂无数据</div>') + '</div></div>' +

      '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 10px;margin:0"><div><h3>引用内容 TOP' + Math.min(100, top.length) + '</h3>' +
      '<p>AI 在生成行业问题回答时参考最多的内容</p></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr><th class="num" style="width:46px">#</th><th>内容</th><th>媒体平台</th><th class="num">引用次数</th></tr></thead><tbody>' +
      (top.length ? top.slice(0, 30).map(function (c, i) {
        return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
          '<td style="max-width:600px">' + (c.url ? '<a href="' + S.esc(c.url) + '" target="_blank" class="tlink">' + S.esc(c.title || c.url) + '</a>' : S.esc(c.title || '—')) + '</td>' +
          '<td style="color:#5c6675">' + S.esc(c.media || '—') + '</td>' +
          '<td class="num"><b>' + S.fmt.num(c.n) + '</b></td></tr>';
      }).join('') : '<tr><td colspan="4"><div class="empty" style="padding:30px">暂无数据</div></td></tr>') +
      '</tbody></table></div></div>';

    if (rate.length) {
      Chart.donut(document.getElementById('r1'), rate.map(function (r) { return { label: r.name, value: r.pct }; }), {
        size: 160, center: (rate[0].pct * 100).toFixed(2) + '%', centerSub: '第一信源',
        fmt: function (v) { return (v * 100).toFixed(1) + '%'; }
      });
    }
    if (level.length) {
      Chart.donut(document.getElementById('r2'), level.map(function (l) { return { label: l.name, value: l.pct }; }), {
        size: 160, center: (level[0].pct * 100).toFixed(0) + '%', centerSub: '最大层级',
        fmt: function (v) { return (v * 100).toFixed(1) + '%'; }
      });
    }
  }

  /* ---- 优化内容追踪 ---- */
  function paintOpt(box, t, d) {
    box.innerHTML =
      '<div class="card"><div class="card-head"><div><h3>优化内容追踪</h3>' +
      '<p>用于监测自有内容被 AI 引用的变化，依赖「品牌内容资产库」导入内容</p></div>' +
      S.tag('待补充', 'amber') + '</div>' +
      '<div class="notice" style="margin-bottom:14px"><div><b>为什么这里是空的</b>：' +
      '该页签的数据来自「品牌内容资产库」，需要先在原站上传并导入内容，系统才会追踪这些内容被 AI 引用的次数。' +
      '本次采集的账号内容资产库为空（默认库 0 个文件），因此原站该页签本身也是空态。' +
      '本站不做数据编造，如实呈现为「待补充」。</div></div>' +
      '<div class="grid g4">' +
      [['已导入内容数', '0'], ['昨日引用次数', '—'], ['总引用次数', '—'], ['覆盖 AI 平台', '—']].map(function (x) {
        return '<div class="card tight" style="box-shadow:none;border:1px solid #eef1f6">' +
          '<div style="font-size:12px;color:#8a94a6">' + x[0] + '</div>' +
          '<div style="font-size:22px;font-weight:700;margin-top:4px;color:#c3ccdb">' + x[1] + '</div></div>';
      }).join('') + '</div>' +
      '<div class="empty" style="padding:40px 8px"><b>暂无监测内容</b>' +
      '在原站导入内容后，此处会展示：来源网站引用分布、标签分布、AI 平台分布，以及每条内容的昨日/累计引用次数。</div>' +
      '</div>';
  }

  /* ---- 任务详情 ---- */
  function paintInfo(box, t, d) {
    var qs = d.questions || [];
    var meta = d.competitorsMeta || [];
    box.innerHTML =
      '<div class="grid g2">' +
      '<div class="card"><div class="card-head"><div><h3>任务数据</h3><p>项目基础信息与监控范围</p></div>' +
      S.statusTag(t) + '</div>' +
      '<div class="kv-grid">' +
      '<div class="kv"><span>监控项目名称</span><b>' + S.esc(t.name) + '</b></div>' +
      '<div class="kv"><span>监控品牌</span><b>' + S.esc(t.brand) + '</b></div>' +
      '<div class="kv"><span>类目</span><b>' + S.esc(t.cat) + '</b></div>' +
      '<div class="kv"><span>任务创建日期</span><b>' + S.esc(t.created) + '</b></div>' +
      '<div class="kv"><span>数据区间</span><b>' + (d.range ? d.range[0] + ' ~ ' + d.range[1] : '—') + '</b></div>' +
      '<div class="kv"><span>官网地址</span><b>' + (d.website ? '<a href="' + S.esc(d.website) + '" target="_blank" class="tlink">' + S.esc(d.website) + '</a>' : '—') + '</b></div>' +
      '</div>' +
      '<div style="margin-top:14px"><div style="font-size:12px;color:#8a94a6;margin-bottom:6px">AI 大模型监测平台</div>' +
      (t.platforms || []).map(function (p) { return '<span class="chip">' + S.esc(p) + '</span>'; }).join('') + '</div>' +
      '<div style="margin-top:12px"><div style="font-size:12px;color:#8a94a6;margin-bottom:6px">监控产品</div>' +
      ((d.products || []).length ? d.products.map(function (p) { return '<span class="chip">' + S.esc(p) + '</span>'; }).join('')
        : '<span style="color:#b6bfd0;font-size:12px">未配置产品级分析（品牌级监控）</span>') + '</div>' +
      '</div>' +

      '<div class="card"><div class="card-head"><div><h3>竞品监控范围</h3>' +
      '<p>共 ' + meta.length + ' 个竞品品牌</p></div></div>' +
      (meta.length ? meta.map(function (c) {
        return '<div class="rankrow"><div class="nm">' + S.esc(c.brand) +
          ((c.products || []).length ? '<em>' + c.products.map(S.esc).join(' / ') + '</em>' : '') + '</div>' +
          '<div class="val" style="color:#8a94a6">' +
          ((c.products || []).length + (c.models || []).length) + ' 项</div></div>';
      }).join('') : '<div class="empty" style="padding:26px 8px">该任务未配置竞品</div>') +
      '</div></div>' +

      '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 10px;margin:0"><div><h3>监控问题详情</h3>' +
      '<p>共 ' + qs.length + ' 条，按意图维度与场景标签归类</p></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr><th class="num" style="width:46px">#</th>' +
      '<th>问题内容</th><th>意图维度</th><th>场景标签</th><th>监测平台数</th></tr></thead><tbody>' +
      qs.map(function (q, i) {
        return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
          '<td>' + S.esc(q.q) + (q.hot ? ' <span class="tag pink" style="height:17px;font-size:10px">热门</span>' : '') + '</td>' +
          '<td>' + S.tag((q.dim || '—').replace('维度', ''), 'blue') + '</td>' +
          '<td style="color:#5c6675">' + S.esc(q.scene || '—') + '</td>' +
          '<td class="num">' + q.p.length + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  window.ViewMonitor = {
    renderList: renderList,
    renderDash: renderDash
  };
})();
