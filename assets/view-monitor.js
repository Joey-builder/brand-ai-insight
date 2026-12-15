/* view-monitor.js — 品牌监控（任务台 + 监控看板） */
(function () {
  'use strict';

  var PAGE = 20;
  var st = { q: '', cat: '', status: '', plat: '', sort: 'created', page: 1, date: { p: 'all', f: '', t: '' } };

  /* ======================= 列表 ======================= */
  function renderList(root, params) {
    st.q = params.get('q') || '';
    st.cat = params.get('cat') || '';
    st.status = params.get('status') || '';
    st.plat = params.get('plat') || '';
    st.sort = params.get('sort') || 'created';
    st.page = +(params.get('page') || 1);
    /* ?len=N 直达：把时长换算成区间，非法值回落「不限」 */
    st.date = S.dateFromParams(params);

    var plats = S.allPlatforms().filter(function (p) {
      return S.tasks.some(function (t) { return (t.platforms || []).indexOf(p) >= 0; });
    });

    var f = S.filters([
      { k: 'cat', t: 'select', icon: 'target', value: st.cat, all: '全部品类',
        options: S.catOptions().map(function (c) { return { v: c, l: c }; }), ph: '搜索品类…', width: 104 },
      { k: 'status', t: 'select', value: st.status, all: '全部状态',
        options: [{ v: 'MONITORING', l: '监控中' }, { v: 'STOPPED', l: '已停止' }], ph: '搜索状态…', width: 88 },
      { k: 'plat', t: 'select', value: st.plat, all: '全部平台',
        options: plats.map(function (p) { return { v: p, l: p }; }), ph: '搜索平台…', width: 88 },
      { k: 'sort', t: 'select', icon: 'scale', value: st.sort, all: '按创建时间',
        options: [['created', '按创建时间'], ['vis', '按 AI 可见度'], ['health', '按健康度'],
          ['hit', '按意图命中率'], ['rank', '按 AI 排名']].map(function (o) { return { v: o[0], l: o[1] }; }),
        ph: '搜索排序…', width: 104 },
      { k: 'date', t: 'date', value: st.date }
    ], {
      pre: '<div class="field grow"><span class="ico">' + S.icon('target', 13) + '</span>' +
        '<input id="fq" placeholder="搜索项目 / 品牌 / 品类" value="' + S.esc(st.q) + '"></div>',
      post: '<button class="btn ghost" id="freset">重置筛选</button>' +
        '<span class="fb-meta" id="fcount"></span>'
    });

    root.innerHTML =
      '<div class="page-head fade"><div><h1>品牌监控</h1>' +
      '<p>全部 ' + S.meta.tasks + ' 个监控项目（含尚未产出数据的在监控任务）。相比原站列表，这里新增了「AI 可见度 / 排名 / 命中率」三列，' +
      '并支持按监测时间窗口、品类、平台、状态筛选，便于直接定位问题项目。</p></div>' +
      '<div class="head-actions"><button class="btn" id="exp">导出 CSV</button>' +
      '<button class="btn primary" id="newTask">新建监控（说明）</button></div></div>' +
      '<div class="kpis" id="mkpi"></div>' +
      f.html +
      '<div id="mlist"></div>';

    /* KPI */
    var have = S.withData();
    document.getElementById('mkpi').innerHTML =
      S.kpi({ label: '监控项目', value: S.meta.tasks, unit: '个', sub: S.meta.withData + ' 个已有数据', sub2: S.meta.categories + ' 个品类' }) +
      S.kpi({ label: '监控中', value: S.meta.monitoring, unit: '个', sub: '其余已停止', sub2: '状态取自原站' }) +
      S.kpi({ label: '平均 AI 可见度', value: (S.meta.avgVis * 100).toFixed(2), unit: '%', color: '#2b6cf0', sub: '中位 ' + (S.meta.medianVis * 100).toFixed(1) + '%', sub2: '有数据项目均值' }) +
      S.kpi({ label: '低于 10% 的项目', value: S.meta.buckets[0], unit: '个', color: '#e8901a', sub: '占比 ' + (S.meta.buckets[0] / have.length * 100).toFixed(0) + '%', sub2: '近乎失声' }) +
      S.kpi({ label: '意图命中率', value: (S.meta.avgHit * 100).toFixed(0), unit: '%', color: '#0f9d58', sub: S.meta.questions + ' 条意图总量', sub2: '问题 × 平台均值' });

    f.bind(root, function (k, v) {
      if (k === 'date') st.date = S.normalizeDate(v);
      else st[k] = v;
      st.page = 1;
      paintList();
    });

    bind();
    paintList();
  }

  function filtered() {
    var q = st.q.toLowerCase();
    var arr = S.tasks.filter(function (t) {
      if (st.cat && t.cat !== st.cat) return false;
      if (st.status && t.status !== st.status) return false;
      if (st.plat && (t.platforms || []).indexOf(st.plat) < 0) return false;
      if (!S.inRange(t, st.date.f, st.date.t)) return false;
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

    var fc = document.getElementById('fcount');
    if (fc) {
      fc.innerHTML = '筛出 <b>' + total + '</b> / ' + S.tasks.length + ' 个项目' +
        (S.dateActive(st.date) ? ' · ' + S.rangeMeta(st.date) : '');
    }
  }

  function bind() {
    var q = document.getElementById('fq');
    var timer;
    q.oninput = function () {
      clearTimeout(timer);
      timer = setTimeout(function () { st.q = q.value; st.page = 1; paintList(); }, 200);
    };
    document.getElementById('freset').onclick = function () {
      st.q = ''; st.cat = ''; st.status = ''; st.plat = ''; st.sort = 'created'; st.page = 1;
      st.date = { p: 'all', f: '', t: '' };
      App.go('#/monitor?r=' + Date.now());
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
  /* 原站页签真实数据：/api/v1/brand-monitor/tasks/{id}/opt-contents/{overview,metrics,list}
     快照落在 data/opt.js（window.__OPT__），按任务取 rec；rec 为空表示原站该任务未导入内容 */
  function optDelta(d) {
    if (!d) return '';
    var dir = d.direction || 'FLAT';
    var diff = d.diff;
    if (!diff && !d.rate) return '<span style="color:#8a94a6">较前一日 持平</span>';
    var cls = dir === 'UP' ? 'up' : (dir === 'DOWN' ? 'down' : '');
    var arrow = dir === 'UP' ? '▲' : (dir === 'DOWN' ? '▼' : '');
    var txt = (diff > 0 ? '+' : '') + (diff == null ? 0 : diff);
    if (d.rate != null && isFinite(d.rate)) txt += '（' + (d.rate > 0 ? '+' : '') + (d.rate * 100).toFixed(1) + '%）';
    return '<span class="' + cls + '">较前一日 ' + arrow + ' ' + txt + '</span>';
  }

  function optStat(label, val, unit, sub, color) {
    return '<div class="card tight" style="box-shadow:none;border:1px solid #eef1f6">' +
      '<div style="font-size:12px;color:#8a94a6">' + label + '</div>' +
      '<div style="font-size:24px;font-weight:700;margin-top:4px;' + (color ? 'color:' + color : '') + '">' + val +
      (unit ? '<small style="font-size:12px;font-weight:500;color:#8a94a6;margin-left:2px">' + unit + '</small>' : '') + '</div>' +
      (sub ? '<div style="font-size:11px;color:#8a94a6;margin-top:4px">' + sub + '</div>' : '') + '</div>';
  }

  function optDistRows(items, max) {
    if (!items || !items.length) return '<div class="empty" style="padding:24px 8px">窗口内暂无引用分布数据</div>';
    var rows = items.slice(0, max || 8);
    var rest = items.slice(max || 8);
    if (rest.length) {
      var c = rest.reduce(function (a, x) { return a + (x[1] || 0); }, 0);
      var r = rest.reduce(function (a, x) { return a + (x[2] || 0); }, 0);
      rows = rows.concat([['其他 ' + rest.length + ' 项', c, Math.round(r * 1e4) / 1e4]]);
    }
    return rows.map(function (x) {
      return '<div class="stat-line"><span>' + S.esc(x[0]) + '</span><b>' + S.fmt.num(x[1]) + ' 次 · ' +
        (x[2] == null ? '—' : (x[2] * 100).toFixed(1) + '%') + '</b></div>';
    }).join('');
  }

  function optTagRows(arr) {
    if (!arr || !arr.length) return '<div style="font-size:12px;color:#b6bfd0;padding:6px 0">暂无标签</div>';
    return arr.map(function (x) {
      return '<div class="stat-line"><span>' + S.esc(x[0]) + '</span><b>' + S.fmt.num(x[1]) + ' 次 · ' +
        (x[2] == null ? '—' : (x[2] * 100).toFixed(1) + '%') + '</b></div>';
    }).join('');
  }

  function optMainHtml(rec, t, plats) {
    var meta = S.optAll().meta || {};
    var others = '全站 ' + (meta.tasks || 0) + ' 个任务中有 ' + (meta.withContent || 0) + ' 个任务导入并追踪了内容（共 ' + (meta.contents || 0) + ' 条）';
    if (!rec || !rec.ov || !(rec.ov.n > 0)) {
      return '<div class="card"><div class="card-head"><div><h3>优化内容追踪</h3>' +
        '<p>原站同页签：监测该任务导入的内容被 AI 引用多少次</p></div>' +
        S.tag('该任务未导入内容', 'grey') + '</div>' +
        '<div class="notice" style="margin-bottom:14px"><div><b>为什么这里没有追踪数据</b>：原站「优化内容追踪」是按监控任务维护的（opt-contents），' +
        '不是账号级「品牌内容资产库」——在别的任务导入的内容不会出现在这里。该任务在原站的已导入内容数为 <b>0</b>，' +
        '所以没有可追踪的引用数据，并非本站没接到接口。' + others + '，可在那些项目的本页签看到真实追踪结果。' +
        '若在原站该任务下点「新增内容」导入内容，重新采集后本站即可显示（本站只读，不代写原站）。</div></div>' +
        '<div class="grid g4">' +
        optStat('已导入内容数', '0', '条', '原站该任务 opt-contents 为空', '#9aa5b8') +
        optStat('昨日引用次数', '—', '', '无内容可追踪', '#9aa5b8') +
        optStat('总引用次数', '—', '', '无内容可追踪', '#9aa5b8') +
        optStat('覆盖 AI 平台', plats.length + ' 个', '', S.esc(plats.join('、') || '—'), '#9aa5b8') +
        '</div>' +
        '<div class="hint" style="margin-top:10px">数据来源：原站 <code>/api/v1/brand-monitor/tasks/{id}/opt-contents/overview|metrics|list</code>（本次快照已对全部 ' + (meta.tasks || 0) + ' 个任务探测）</div></div>';
    }
    var ov = rec.ov, mt = rec.mt || {}, plat = mt.plat || [], list = rec.list || [];
    var win = (rec.s || '') + ' ~ ' + (rec.e || '');
    var trendSum = (mt.dt || []).reduce(function (a, x) { return a + (x[1] || 0); }, 0);
    var platNames = plat.map(function (x) { return x[1]; }).filter(Boolean);
    var cards = '<div class="grid g4">' +
      optStat('已导入内容数', ov.n, '条',
        (list.length !== ov.n ? '原站列表可查 ' + list.length + ' 条' : '已全部进入内容列表'), '') +
      optStat('昨日引用次数', ov.td == null ? '—' : ov.td, ov.td == null ? '' : '次',
        ov.td == null ? '原站未返回（窗口内合计 ' + trendSum + ' 次）' : optDelta(ov.dTd), '') +
      optStat('总引用次数', ov.tt == null ? '—' : ov.tt, ov.tt == null ? '' : '次',
        (ov.tt == null ? '原站未返回（窗口内合计 ' + trendSum + ' 次）' : optDelta(ov.dTt) + ' · 窗口内 ' + S.fmt.num(trendSum) + ' 次'), '#2b6cf0') +
      optStat('覆盖 AI 平台', plat.length || plats.length, '个',
        S.esc(platNames.join('、') || plats.join('、') || '—'), '') +
      '</div>';

    var topList = list.slice().sort(function (a, b) { return (b.tt || 0) - (a.tt || 0); }).slice(0, 10);
    var topHtml = topList.length ? topList.map(function (x, i) {
      return '<div class="rankrow"><div class="no' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</div>' +
        '<div class="nm">' + (x.u ? '<a href="' + S.esc(x.u) + '" target="_blank" rel="noopener" class="tlink">' + S.esc(x.ti) + '</a>' : S.esc(x.ti)) +
        '<em>' + S.esc(x.site || '—') + '</em></div>' +
        '<div class="val" style="flex:0 0 72px">' + S.fmt.num(x.tt) + ' 次</div></div>';
    }).join('') : '<div class="empty" style="padding:24px 8px">原站列表接口返回 0 条内容</div>';

    return '<div class="card"><div class="card-head"><div><h3>优化内容追踪</h3>' +
      '<p>原站同页签口径：该任务导入的内容被 AI 引用了多少次 · 窗口 ' + S.esc(win) + '</p></div>' +
      S.tag('已接入原站数据', 'green') + '</div>' +
      cards +
      '<div class="card" style="margin-top:14px;box-shadow:none;border:1px solid #eef1f6"><div class="card-head"><div><h3 style="font-size:13.5px">引用趋势</h3>' +
      '<p>窗口内每日被引用次数（窗口内合计 ' + S.fmt.num(trendSum) + ' 次，原站累计 ' + (ov.tt == null ? '—' : S.fmt.num(ov.tt)) + ' 次）</p></div></div>' +
      '<div id="optTrend"></div></div>' +
      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card" style="box-shadow:none;border:1px solid #eef1f6"><div class="card-head"><div><h3 style="font-size:13.5px">来源站点分布</h3><p>被引用内容所在的站点（窗口内）</p></div></div>' +
      optDistRows(mt.site || [], 8) + '</div>' +
      '<div class="card" style="box-shadow:none;border:1px solid #eef1f6"><div class="card-head"><div><h3 style="font-size:13.5px">AI 平台引用分布</h3><p>各平台引用这些内容的次数（窗口内）</p></div></div>' +
      optDistRows(plat.map(function (x) { return [x[1], x[2], x[3]]; }), 8) + '</div>' +
      '</div>' +
      '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card" style="box-shadow:none;border:1px solid #eef1f6"><div class="card-head"><div><h3 style="font-size:13.5px">内容标签分布</h3><p>被引用内容按原站标签的覆盖情况（窗口内）</p></div></div>' +
      '<div style="font-size:12px;font-weight:650;margin:2px 0 2px">意图维度</div>' + optTagRows((mt.tag || {}).intent) +
      '<div style="font-size:12px;font-weight:650;margin:10px 0 2px">作者身份</div>' + optTagRows((mt.tag || {}).identity) +
      '<div style="font-size:12px;font-weight:650;margin:10px 0 2px">信源层级</div>' + optTagRows((mt.tag || {}).source) +
      ((mt.tag && mt.tag.custom && mt.tag.custom.length) ? '<div style="font-size:12px;font-weight:650;margin:10px 0 2px">自定义标签</div>' + optTagRows(mt.tag.custom) : '') +
      '</div>' +
      '<div class="card" style="box-shadow:none;border:1px solid #eef1f6"><div class="card-head"><div><h3 style="font-size:13.5px">引用最多的内容 TOP 10</h3><p>按累计引用次数排序</p></div></div>' +
      topHtml + '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:14px;box-shadow:none;border:1px solid #eef1f6">' +
      '<div class="card-head"><div><h3 style="font-size:13.5px">已导入内容列表</h3>' +
      '<p>原站该任务导入并追踪的内容，共 ' + list.length + ' 条' + (list.length !== ov.n ? '（原站已导入内容数 ' + ov.n + '，列表接口返回 ' + list.length + ' 条）' : '') + '</p></div>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<div class="field"><span class="ico">' + S.icon('target', 13) + '</span><input id="optQ" placeholder="搜索标题 / 站点 / 标签" style="width:170px"></div>' +
      '<div class="field"><select id="optSort"><option value="tt">按总引用</option><option value="td">按昨日引用</option><option value="site">按来源站点</option></select></div>' +
      '</div></div>' +
      '<div id="optTbl"></div></div>' +
      '<div class="hint" style="margin-top:10px">口径说明：顶部卡片取原站 <code>opt-contents/overview</code>（当前累计口径，「昨日」为原站数据日）；趋势 / 分布取 <code>opt-contents/metrics</code>，内容列表取 <code>opt-contents</code>（窗口 ' + S.esc(win) + '，全量分页 ' + ((rec.pg && rec.pg.pagesFetched) || 1) + ' / ' + ((rec.pg && rec.pg.totalPages) || 1) + ' 页）。快照截至 ' + S.esc(meta.updated || '') + '，抓取于 ' + S.esc(meta.fetched || '') + '。</div>' +
      '</div>';
  }

  function paintOptMain(rec, t) {
    var mt = rec.mt || {};
    var dt = mt.dt || [];
    var sum = dt.reduce(function (a, x) { return a + (x[1] || 0); }, 0);
    var host = document.getElementById('optTrend');
    if (host) {
      if (dt.length < 2) host.innerHTML = '<div class="empty" style="padding:28px 8px">窗口内暂无趋势数据点</div>';
      else if (!sum) host.innerHTML = '<div class="empty" style="padding:28px 8px">窗口内这些内容尚未被 AI 引用</div>';
      else Chart.line(host, {
        h: 210, zero: true, xTicks: 8,
        series: [{ name: '引用次数', color: '#2b6cf0', points: dt.map(function (x) { return { x: x[0], y: x[1] }; }) }],
        yFmt: function (v) { return String(Math.round(v * 10) / 10); },
        xFmt: function (x) { return S.fmt.day(x); }
      });
    }

    var list = rec.list || [];
    var state = { q: '', sort: 'tt', page: 1 };
    var PS = 10;

    function paintTable() {
      var arr = list.filter(function (x) {
        if (!state.q) return true;
        var hay = [x.ti, x.site].concat(x.it || [], x.idt || [], x.so || [], x.ct || []).join(' ').toLowerCase();
        return hay.indexOf(state.q) >= 0;
      });
      arr.sort(function (a, b) {
        if (state.sort === 'td') return (b.td || 0) - (a.td || 0) || (b.tt || 0) - (a.tt || 0);
        if (state.sort === 'site') return String(a.site || '').localeCompare(String(b.site || '')) || (b.tt || 0) - (a.tt || 0);
        return (b.tt || 0) - (a.tt || 0) || (b.td || 0) - (a.td || 0);
      });
      var total = arr.length;
      var pages = Math.max(1, Math.ceil(total / PS));
      if (state.page > pages) state.page = pages;
      var rows = arr.slice((state.page - 1) * PS, state.page * PS).map(function (x, i) {
        var tags = [];
        (x.it || []).forEach(function (l) { tags.push({ l: l, c: 'blue' }); });
        (x.idt || []).forEach(function (l) { tags.push({ l: l, c: 'pink' }); });
        (x.so || []).forEach(function (l) { tags.push({ l: l, c: 'amber' }); });
        (x.ct || []).forEach(function (l) { tags.push({ l: l, c: 'grey' }); });
        var tagHtml = tags.length
          ? tags.slice(0, 4).map(function (z) { return '<span class="tag ' + z.c + '">' + S.esc(z.l) + '</span>'; }).join(' ') +
            (tags.length > 4 ? ' <span style="font-size:11px;color:#8a94a6" title="' + S.esc(tags.map(function (z) { return z.l; }).join(' / ')) + '">+' + (tags.length - 4) + '</span>' : '')
          : '<span style="color:#c3ccdb">—</span>';
        return '<tr><td class="num" style="color:#9aa5b8">' + ((state.page - 1) * PS + i + 1) + '</td>' +
          '<td style="max-width:520px">' + (x.u ? '<a href="' + S.esc(x.u) + '" target="_blank" rel="noopener" class="tlink">' + S.esc(x.ti || x.u) + '</a>' : S.esc(x.ti || '—')) + '</td>' +
          '<td style="color:#5c6675;font-size:12px">' + S.esc(x.site || '—') + '</td>' +
          '<td style="line-height:1.9">' + tagHtml + '</td>' +
          '<td class="num">' + S.fmt.num(x.td) + '</td>' +
          '<td class="num"><b>' + S.fmt.num(x.tt) + '</b></td></tr>';
      }).join('');
      var html = '<div class="tbl-scroll"><table><thead><tr><th class="num" style="width:46px">#</th><th>内容</th><th>来源站点</th><th>标签</th><th class="num">昨日引用</th><th class="num">总引用</th></tr></thead><tbody>' +
        (rows || '<tr><td colspan="6"><div class="empty" style="padding:26px">' + (list.length ? '没有匹配的内容' : '原站列表接口返回 0 条内容') + '</div></td></tr>') +
        '</tbody></table></div>';
      var hostT = document.getElementById('optTbl');
      if (!hostT) return;
      if (total > PS) {
        var pg = S.pager(total, state.page, PS, function (p) { state.page = p; paintTable(); });
        hostT.innerHTML = html + '<div style="padding:0 14px 12px">' + pg.html + '</div>';
        pg.bind(hostT);
      } else {
        hostT.innerHTML = html + '<div style="padding:0 14px 10px;font-size:11.5px;color:#8a94a6">共 ' + total + ' 条内容</div>';
      }
    }
    paintTable();
    var qi = document.getElementById('optQ'), si = document.getElementById('optSort');
    if (qi) qi.oninput = function () { state.q = qi.value.trim().toLowerCase(); state.page = 1; paintTable(); };
    if (si) si.onchange = function () { state.sort = si.value; state.page = 1; paintTable(); };
  }

  function paintOpt(box, t, d) {
    box.innerHTML =
      '<div id="optMain"><div class="loading"><div class="spin"></div>正在加载优化内容追踪数据…</div></div>' +
      '<div id="optOpp" style="margin-top:14px"><div class="loading"><div class="spin"></div>' +
      '正在汇总引用与问答数据，推导优化机会…</div></div>';

    S.loadOpt().then(function () {
      var host = document.getElementById('optMain');
      if (!host) return;
      var rec = S.opt(t.id);
      host.innerHTML = optMainHtml(rec, t, (t.platforms || []));
      if (rec && rec.ov && rec.ov.n > 0) paintOptMain(rec, t);
    }).catch(function () {
      var host = document.getElementById('optMain');
      if (host) host.innerHTML = '<div class="card"><div class="card-head"><div><h3>优化内容追踪</h3>' +
        '<p>原站同页签：监测该任务导入的内容被 AI 引用多少次</p></div>' + S.tag('加载失败', 'red') + '</div>' +
        '<div class="notice"><div>优化内容追踪数据加载失败（data/opt.js 未加载）。请通过本地 HTTP 服务或线上页面重新打开。</div></div></div>';
    });

    Promise.all([
      S.loadCite().catch(function () { return null; }),
      S.loadQA().catch(function () { return null; })
    ]).then(function () {
      var host = document.getElementById('optOpp');
      if (!host) return;
      host.innerHTML = optOppHtml(t, d);
    });
  }

  /* 用引用结构 + 问答明细推导「内容优化机会」 */
  function optOppHtml(t, d) {
    var C = S.citeAll();
    var Q = S.qaAll();
    var rec = (C.tasks || {})[t.id] || null;
    var cur = rec ? (rec.t2 || rec.t1) : null;
    var selfMedia = {};
    (cur && cur.media || []).forEach(function (m) { if (m.n) selfMedia[m.n] = m.p || 0; });

    /* 品类内同批项目 */
    var peers = S.tasks.filter(function (x) { return x.cat === t.cat && x.id !== t.id; });
    var pm = {}, pOff = [], pTop3 = [], peerN = 0;
    peers.forEach(function (x) {
      var r = (C.tasks || {})[x.id];
      if (!r) return;
      var c = r.t2 || r.t1;
      if (!c) return;
      peerN++;
      (c.media || []).forEach(function (m) {
        if (!m.n) return;
        var g = pm[m.n] || (pm[m.n] = { n: m.n, s: 0, k: 0 });
        g.s += (m.p || 0); g.k++;
      });
      var o = (c.lvl || []).filter(function (y) { return y.n === '官网/百科/官媒'; })[0];
      if (o && o.p != null) pOff.push(o.p);
      var t3 = (c.media || []).slice(0, 3).reduce(function (a, b) { return a + (b.p || 0); }, 0);
      if (t3) pTop3.push(t3);
    });
    var catMedia = Object.keys(pm).map(function (k) {
      return { n: k, p: pm[k].s / Math.max(1, peerN), k: pm[k].k };
    }).sort(function (a, b) { return b.p - a.p; });
    var peerGate = Math.max(2, Math.round(peerN * 0.2));
    var gapMedia = peerN ? catMedia.filter(function (m) {
      return !selfMedia[m.n] && m.k >= peerGate;
    }).slice(0, 8) : [];

    var selfOff = (cur && (cur.lvl || []).filter(function (x) { return x.n === '官网/百科/官媒'; })[0] || {}).p;
    var selfTop3 = (cur && cur.media || []).slice(0, 3).reduce(function (a, b) { return a + (b.p || 0); }, 0);
    var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };

    /* 全平台零可见的问题 */
    var qrec = (Q.tasks || {})[t.id] || null;
    var blanks = [];
    if (qrec) {
      (qrec.qs || []).forEach(function (q, i) {
        var vs = (qrec.cells || []).filter(function (c) { return c[0] === i; }).map(function (c) { return c[2] || 0; });
        if (vs.length && vs.every(function (v) { return v === 0; })) blanks.push({ q: q.q, d: q.d });
      });
    }

    var catOff = avg(pOff), catTop3 = avg(pTop3);
    var noPeer = !peerN;
    var peerNote = noPeer
      ? '品类「' + S.esc(t.cat || '未分类') + '」下暂无同批可比项目'
      : '品类 ' + peerN + ' 个同批项目均值';

    var kpis = '<div class="kpis">' +
      S.kpi({ label: '待补内容问题', value: blanks.length, unit: ' 条',
        color: blanks.length ? '#d93b3b' : '#0f9d58', sub: '全部平台均未提及本品' }) +
      S.kpi({ label: '可抢占媒体缺口', value: noPeer ? '—' : gapMedia.length, unit: noPeer ? '' : ' 个',
        sub: noPeer ? '缺少同品类对比样本' : '品类高频引用、本品尚未进入' }) +
      S.kpi({ label: noPeer ? '官媒占比' : '官媒占比 vs 品类', value: S.fmt.pct(selfOff),
        sub: noPeer ? peerNote : '品类均值 ' + S.fmt.pct(catOff),
        color: selfOff != null && catOff != null && selfOff < catOff ? '#e8901a' : '#0f9d58' }) +
      S.kpi({ label: 'TOP3 媒体集中度', value: S.fmt.pct(selfTop3),
        sub: noPeer ? peerNote : '品类均值 ' + S.fmt.pct(catTop3) }) +
      '</div>';

    var qHtml = blanks.length
      ? blanks.slice(0, 10).map(function (x, i) {
        return '<div class="rankrow"><div class="no">' + (i + 1) + '</div>' +
          '<div class="nm" style="white-space:normal;line-height:1.5">' + S.esc(x.q) +
          '<em>' + S.esc((x.d || '').replace('维度', '')) + '</em></div>' +
          S.tag('零可见', 'red') + '</div>';
      }).join('')
      : '<div class="empty" style="padding:26px 8px">该项目没有全平台零可见的问题。</div>';

    var mHtml = gapMedia.length
      ? gapMedia.map(function (m, i) {
        return '<div class="rankrow"><div class="no">' + (i + 1) + '</div>' +
          '<div class="nm">' + S.esc(m.n) + '<em>品类 ' + m.k + ' 个项目引用 · 平均贡献 ' +
          (m.p * 100).toFixed(1) + '%</em></div>' +
          '<div class="val" style="flex:0 0 54px">' + (m.p * 100).toFixed(1) + '%</div></div>';
      }).join('')
      : (noPeer
        ? '<div class="empty" style="padding:26px 8px">品类「' + S.esc(t.cat || '未分类') +
          '」下没有其它已产出引用数据的项目，无法做媒体缺口横向对比。可在同品类下补充竞品监控项目后再看本项。</div>'
        : '<div class="empty" style="padding:26px 8px">本品已覆盖品类内主要被引媒体。</div>');

    return '<div class="card"><div class="card-head"><div><h3>内容优化机会（补充推导）</h3>' +
      '<p>问题缺口来自「AI 问答表现」，媒体缺口来自「引用分析」，均按同品类项目横向对比</p></div></div>' +
      kpis +
      '<div class="grid g2" style="margin-top:12px">' +
      '<div><div style="font-size:12.5px;font-weight:650;margin-bottom:6px">最该补的问题（全部平台零可见）</div>' +
      qHtml + '</div>' +
      '<div><div style="font-size:12.5px;font-weight:650;margin-bottom:6px">最该抢占的媒体（品类高频、本品缺失）</div>' +
      mHtml + '</div></div>' +
      ((selfOff != null && avg(pOff) != null) ? '<div class="notice blue" style="margin-top:12px"><div><b>信源结构判断</b>：' +
        '本品官媒/百科占比 <b>' + S.fmt.pct(selfOff) + '</b>，品类均值 <b>' + S.fmt.pct(avg(pOff)) + '</b>，' +
        (selfOff >= avg(pOff) + 0.05
          ? '权威信源已高于同品类，进一步投放官媒的边际收益下降，重点转向 UGC 与测评类内容的覆盖广度。'
          : selfOff <= avg(pOff) - 0.05
            ? '权威信源明显弱于同品类，应优先争取官媒、百科与官网收录，再补 UGC 铺量。'
            : '与同品类基本持平，可按「问题缺口优先」的顺序安排内容。') +
        '</div></div>' : '') +
      '<div class="hint" style="margin-top:10px">说明：本块为补充推导——从引用结构和问答矩阵反推「该补什么内容、投到哪些媒体」，' +
      '不等同于上方原站「优化内容追踪」的自有内容引用统计；所有数字均可回溯到对应模块。</div>' +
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
