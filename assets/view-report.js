/* view-report.js — 研究报告生成 / 洞察报告输出 / 原站样例 */
(function () {
  'use strict';

  var SECS = [
    ['01', '报告简述', 'Executive Summary', '监测平台、项目信息与核心结论摘要'],
    ['02', '意图列表', 'List of Intents', '监控问题及其在 AI 中的表现'],
    ['03', 'AI 眼中的你', 'Through the Lens of AI', '分平台表现、一致性、竞品认知与缺口'],
    ['04', 'AI 引用分析', 'Brand AI Citation Analysis', '曝光现状、排名与引用结构'],
    ['05', '内容覆盖', 'Content Asset Coverage', '意图覆盖、信源覆盖与缺口']
  ];

  var build = { id: null, secs: ['01', '02', '03', '04', '05'], step: 1 };
  /* 报告输出页的时间长度状态：null = 不限（整段监测窗口） */
  var RPT = { win: null, bad: '', clamped: false };

  /* 把时间长度换算成趋势口径：返回 {win, trend, days, note} */
  function winTrend(t, d, win) {
    if (!win || !win.f) return { win: null, trend: null, days: null, note: '' };
    var pts = S.sliceTrend((d.trends || {}).vis, win);
    var slope = S.slopeOf(pts);
    var vol = S.pstdev(pts);
    var valid = pts.filter(function (p) { return p.v != null; }).length;
    return {
      win: win, days: win.d || S.daysBetween(win.f, win.t), slope: slope, vol: vol, valid: valid,
      pts: pts,
      note: valid < 4
        ? '所选时间长度内只有 ' + valid + ' 天采到样本，不足 4 天无法判定趋势'
        : ''
    };
  }

  /* ===================== 生成器 ===================== */
  function renderBuild(root, params) {
    var fromTask = params.get('task') ? +params.get('task') : null;
    if (fromTask) build.id = fromTask;
    if (!build.id) build.id = (S.brandOptions()[0] || {}).id;

    root.innerHTML =
      '<div class="page-head fade"><div><h1>研究报告生成</h1>' +
      '<p>选品牌 → 配章节 → 生成。报告由规则引擎基于已采集的真实指标装配，数字可追溯、结论可复算，不需要等待大模型跑批。</p></div>' +
      '<div class="head-actions"><button class="btn" id="toSample">查看原站样例</button></div></div>' +
      '<div class="steps" id="bsteps">' +
      '<div class="step on"><span class="sn">1</span>选择品牌</div>' +
      '<div class="step"><span class="sn">2</span>配置章节</div>' +
      '<div class="step"><span class="sn">3</span>生成报告</div>' +
      '</div>' +
      '<div id="bwrap"></div>';

    document.getElementById('toSample').onclick = function () { App.go('#/sample'); };

    /* 从品牌体检/监控看板带着 task 进来时, 品牌已确定, 直接跳到章节配置 */
    if (fromTask && S.task(fromTask)) {
      S.loadDetail().then(function () {
        if (S.detail(fromTask)) paintStep2();
        else paintStep1();
      });
      return;
    }
    paintStep1();
  }

  function stepState(n) {
    var els = document.querySelectorAll('#bsteps .step');
    els.forEach(function (e, i) {
      e.className = 'step' + (i + 1 < n ? ' done' : i + 1 === n ? ' on' : '');
    });
  }

  function paintStep1() {
    stepState(1);
    var wrap = document.getElementById('bwrap');
    wrap.innerHTML =
      '<div class="card"><div class="card-head"><div><h3>选择要生成报告的品牌</h3>' +
      '<p>共 ' + S.brandOptions().length + ' 个品牌可选，按 AI 可见度降序</p></div></div>' +
      '<div class="filterbar"><div class="field grow"><span class="ico">' + S.icon('target', 13) + '</span>' +
      '<input id="bs" placeholder="搜索品牌或品类"></div></div>' +
      '<div id="bgrid" class="grid g4" style="gap:10px"></div></div>';

    function paint() {
      var q = (document.getElementById('bs').value || '').toLowerCase();
      var arr = S.brandOptions().filter(function (b) {
        return !q || (b.brand + b.cat).toLowerCase().indexOf(q) >= 0;
      }).slice(0, 120);

      document.getElementById('bgrid').innerHTML = arr.map(function (b) {
        var lv = S.level(b.vis);
        var on = b.id === build.id;
        return '<div class="card tight" data-id="' + b.id + '" style="cursor:pointer;border:1.5px solid ' +
          (on ? '#2b6cf0' : '#eef1f6') + ';background:' + (on ? '#f5f8ff' : '#fff') + ';box-shadow:none">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
          '<b style="font-size:13px">' + S.esc(b.brand) + '</b>' + S.tag(lv.label, lv.cls) + '</div>' +
          '<div style="font-size:11.5px;color:#8a94a6;margin-top:3px">' + S.esc(b.cat) + '</div>' +
          '<div style="display:flex;justify-content:space-between;margin-top:7px;font-size:11.5px">' +
          '<span style="color:#8a94a6">可见度</span><b>' + S.fmt.pct(b.vis) + '</b></div>' +
          '<div style="display:flex;justify-content:space-between;font-size:11.5px">' +
          '<span style="color:#8a94a6">健康度</span><b style="color:' + S.healthColor(b.health) + '">' +
          S.fmt.num(b.health, 0) + '</b></div></div>';
      }).join('') || '<div class="empty" style="grid-column:1/-1">没有匹配的品牌</div>';

      document.querySelectorAll('#bgrid .card').forEach(function (c) {
        c.onclick = function () {
          build.id = +c.dataset.id;
          paintStep2();
        };
      });
    }
    document.getElementById('bs').oninput = paint;
    paint();
  }

  function paintStep2() {
    stepState(2);
    var t = S.task(build.id);
    var wrap = document.getElementById('bwrap');
    var d = S.detail(build.id);

    wrap.innerHTML =
      '<div class="card"><div class="card-head"><div><h3>配置报告「' + S.esc(t.brand) + '」</h3>' +
      '<p>' + S.esc(t.cat) + ' · ' + S.esc(t.name) + ' · 数据区间 ' + (d ? d.range[0] + ' ~ ' + d.range[1] : '—') + '</p></div>' +
      '<button class="btn sm ghost" id="back1">重新选择品牌</button></div>' +
      '<div class="form-row"><label>报告章节</label><div class="ctl">' +
      '<div class="grid g3" style="gap:8px" id="secBox">' +
      SECS.map(function (s) {
        var on = build.secs.indexOf(s[0]) >= 0;
        return '<label class="check' + (on ? ' on' : '') + '" data-s="' + s[0] + '">' +
          '<input type="checkbox"' + (on ? ' checked' : '') + '>' +
          '<span><b style="font-size:12.5px">' + s[0] + ' ' + s[1] + '</b>' +
          '<span style="display:block;color:#8a94a6;font-size:11px">' + s[3] + '</span></span></label>';
      }).join('') + '</div></div></div>' +

      '<div class="form-row"><label>监测平台</label><div class="ctl" style="padding-top:8px">' +
      (t.platforms || []).map(function (p) { return '<span class="chip self">' + S.esc(p) + '</span>'; }).join('') +
      '<span class="hint" style="display:block">平台范围由原站监控任务决定，不可在报告层裁剪。</span></div></div>' +

      '<div class="form-row"><label>竞品数量</label><div class="ctl"><div class="seg" id="cseg">' +
      [3, 5, 10].map(function (n) {
        return '<button data-n="' + n + '"' + (n === 5 ? ' class="on"' : '') + '>' + n + ' 个</button>';
      }).join('') + '</div>' +
      '<div class="hint">控制报告第 03、04 章竞品对比表展示的行数。</div></div></div>' +

      '<div class="notice blue" style="margin-top:4px"><div><b>将要引用</b>：' +
      (d ? (d.questions || []).length : 0) + ' 条意图 · ' +
      (d ? Math.max(0, (d.comp || []).length - 1) : 0) + ' 个竞品 · ' +
      (d ? (d.cite.top || []).length : 0) + ' 条引用内容 · ' +
      (d ? (d.platStats || []).length : 0) + ' 个平台。' +
      '定性描述（消费者画像 / 口碑印象 / 购买场景）取自平台「洞察报告 · AI 章节」，' +
      (S.aiBrand(t.brand) ? '该品牌已有对应章节。' : '该品牌暂无对应章节，报告中会说明缺口。') + '</div></div>' +

      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">' +
      '<button class="btn" id="back1b">上一步</button>' +
      '<button class="btn primary" id="gen">生成报告</button></div></div>';

    document.getElementById('back1').onclick = paintStep1;
    document.getElementById('back1b').onclick = paintStep1;
    wrap.querySelectorAll('#secBox .check').forEach(function (l) {
      l.onclick = function (e) {
        e.preventDefault();
        var s = l.dataset.s;
        var i = build.secs.indexOf(s);
        if (i >= 0) build.secs.splice(i, 1); else build.secs.push(s);
        l.classList.toggle('on');
        l.querySelector('input').checked = i < 0;
      };
    });
    wrap.querySelectorAll('#cseg button').forEach(function (b) {
      b.onclick = function () {
        wrap.querySelectorAll('#cseg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
    });
    document.getElementById('gen').onclick = function () {
      if (!build.secs.length) { App.toast('请至少选择一个章节'); return; }
      runGenerate();
    };
  }

  function runGenerate() {
    stepState(3);
    var wrap = document.getElementById('bwrap');
    var secs = build.secs.slice().sort();
    wrap.innerHTML = '<div class="card"><div class="card-head"><div><h3>正在生成报告</h3>' +
      '<p>按章节装配真实指标，本地计算，无需等待</p></div></div>' +
      '<div id="prog" style="display:flex;flex-direction:column;gap:8px"></div></div>';

    var box = document.getElementById('prog');
    var i = 0;
    function tick() {
      if (i >= secs.length) {
        setTimeout(function () {
          App.go('#/report?task=' + build.id + '&sec=' + secs.join(','));
        }, 420);
        return;
      }
      var s = SECS.filter(function (x) { return x[0] === secs[i]; })[0];
      var row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12.5px;color:#5c6675';
      row.innerHTML = '<span style="color:#0f9d58">✓</span> 已装配第 ' + s[0] + ' 章 ' + s[1] +
        ' <span style="color:#b6bfd0">' + s[2] + '</span>';
      box.appendChild(row);
      i++;
      setTimeout(tick, 230);
    }
    tick();
  }

  /* ===================== 报告输出 ===================== */
  function renderReport(root, params) {
    var tid = params.get('task') ? +params.get('task') : null;
    if (!tid) tid = (S.brandOptions()[0] || {}).id;
    var secs = (params.get('sec') || '01,02,03,04,05').split(',');
    var t = S.task(tid);
    if (!t) { root.innerHTML = S.empty('未找到报告'); return; }

    /* 时间长度：?len=30 直达；非法值忽略并回落「不限」 */
    var qlen = S.parseDays(params.get('len') || '');
    var win = qlen.ok ? S.rangeByDays(qlen.n) : null;
    RPT.win = win;
    RPT.clamped = !!(win && win.clamped);
    RPT.bad = (params.get('len') && !qlen.ok) ? qlen.msg : '';

    var f = S.filters([{ k: 'win', t: 'date', value: RPT.win }], { id: 'repWin', bare: true });

    root.innerHTML =
      '<div class="page-head fade"><div><h1>洞察报告输出</h1>' +
      '<p>「' + S.esc(t.brand) + '」品牌 AI 洞察报告 · 共 ' + secs.length + ' 章</p></div>' +
      '<div class="head-actions">' +
      '<button class="btn" id="toBuild">重新生成</button>' +
      '<button class="btn" id="expMd">下载 Markdown</button>' +
      '<button class="btn primary" id="expPdf">打印 / PDF</button></div></div>' +
      '<div class="filterbar" id="repBar"><span class="fbar-cap">输出时间长度</span>' + f.html +
      '<span class="fb-meta" id="repMeta"></span></div>' +
      '<div id="rbody"><div class="loading"><div class="spin"></div>装配报告…</div></div>';

    document.getElementById('toBuild').onclick = function () { App.go('#/build?task=' + tid); };
    document.getElementById('expPdf').onclick = function () { window.print(); };
    f.bind(document.getElementById('repBar'), function (k, v) {
      RPT.win = S.normalizeDate(v).p === 'all' ? null : S.normalizeDate(v);
      RPT.bad = ''; RPT.clamped = false;
      paintBody(t, secs);
    });

    Promise.all([S.loadDetail(), S.loadAI().catch(function () { return null; })]).then(function () {
      var d = S.detail(tid);
      if (!d) { document.getElementById('rbody').innerHTML = S.empty('该品牌暂无数据', '无法生成报告。'); return; }
      paintBody(t, secs);
    }).catch(function (e) {
      if (window.console && console.error) console.error('report build failed:', e && (e.stack || e.message || e));
      document.getElementById('rbody').innerHTML = S.empty('报告装配失败', '请刷新重试；若持续出现，请查看浏览器控制台。');
    });
  }

  /* 按当前时间长度装配报告正文（切换时长时只重绘这里，不重新导航） */
  function paintBody(t, secs) {
    var d = S.detail(t.id);
    var box = document.getElementById('rbody');
    if (!d || !box) return;
    var win = RPT.win ? S.clipWin(RPT.win, t) : null;
    var noOverlap = !!(RPT.win && !win);
    var meta = document.getElementById('repMeta');
    if (meta) {
      var warn = '';
      if (RPT.bad) warn = '<span class="fb-warn">时间长度无效：' + S.esc(RPT.bad) + '，已回落为不限</span> · ';
      else if (RPT.clamped && win) warn = '<span class="fb-warn">数据仅覆盖 ' + win.d + ' 天，已按实际区间计算</span> · ';
      /* 条形区只放一行短标签，完整口径放 title，避免长句把筛选条挤成两行 */
      var short = noOverlap
        ? '所选『' + S.dateLabel(RPT.win) + '』与监测窗口无交集，按整段输出'
        : (win
          ? (win.clipped
            ? (RPT.win.d ? '所选 ' + RPT.win.d + ' 天 → ' : '') + '实际 ' + win.f + ' ~ ' + win.t +
              '（' + win.d + ' 天，受监测窗口限制）'
            : S.rangeMeta(win) + '（' + win.f + ' ~ ' + win.t + '）') + ' · 趋势按此重算'
          : '不限（整段监测窗口）· 趋势按完整窗口计算');
      meta.innerHTML = warn + short;
      meta.title = noOverlap
        ? '所选『' + S.dateLabel(RPT.win) + '』与该项目监测窗口（' + S.rangeText(t.s, t.e) + '）没有交集，已按整段窗口输出'
        : (win
          ? S.rangeMeta(win) + '（' + win.f + ' ~ ' + win.t + '）· 趋势与数据区间按此时长截取，其余指标仍为该任务完整监测窗口口径'
          : '不限 · 趋势按项目完整监测窗口计算，其余指标同为完整窗口口径');
    }
    var html = buildReport(t, d, secs, win);
    box.innerHTML = '<div class="doc">' +
      '<div class="doc-nav" id="dnav">' + SECS.filter(function (s) { return secs.indexOf(s[0]) >= 0; })
        .map(function (s, i) { return '<div class="dtab' + (i === 0 ? ' on' : '') + '" data-a="sec-' + s[0] + '">' + s[1] + '</div>'; })
        .join('') + '</div>' + html + '</div>';

    box.querySelectorAll('.dtab').forEach(function (el) {
      el.onclick = function () {
        box.querySelectorAll('.dtab').forEach(function (x) { x.classList.remove('on'); });
        el.classList.add('on');
        var target = document.getElementById(el.dataset.a);
        if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - 60, behavior: 'smooth' });
      };
    });
    document.getElementById('expMd').onclick = function () {
      dl(mdReport(t, d, secs, win), t.brand + '-AI洞察报告.md', 'text/markdown');
    };
    paintReportCharts(t, d);
  }

  function buildReport(t, d, secs, win) {
    var qs = d.questions || [];
    var avgOf = function (arr) { return arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : 0; };
    var tr = d.trends || {};
    var plat = d.platStats || [];
    var comp = d.comp || [];
    var cite = d.cite || {};
    var out = '';
    var W = winTrend(t, d, win);

    var has = function (k) { return secs.indexOf(k) >= 0; };

    /* ---------- 01 ---------- */
    if (has('01')) {
      var concl = S.diagnose(t, d, W.win ? { slope: W.slope, vol: W.vol, days: W.days } : null);
      out += hero('01', '「' + t.brand + '」品牌 AI 洞察报告概览', 'Executive Summary of AI Brand Insight Report', 'sec-01') +
        (W.win ? '<div class="notice blue sec"><div><b>输出时间长度：' +
          S.esc(S.dateLabel(W.win)) + '</b>（' + W.win.f + ' ~ ' + W.win.t + '）' +
          (W.win.clipped ? '（受该项目监测窗口限制，已按交集截取）' : '') +
          (W.note ? '。' + S.esc(W.note) : '') +
          '。趋势与数据区间按此时长截取，其余指标仍为该任务完整监测窗口口径。</div></div>' : '') +
        '<div class="grid g2 sec">' +
        '<div class="card"><div class="card-head"><div><h3>监测 AI 大模型平台</h3><p>覆盖主流生成式 AI 大模型平台</p></div>' +
        '<span class="tag blue">共 ' + (t.platforms || []).length + ' 个</span></div>' +
        '<div>' + (t.platforms || []).map(function (p) {
          return '<span class="chip self" style="padding:5px 11px;font-size:12px">' + S.esc(p) + '</span>';
        }).join('') + '</div>' +
        '<div class="hint" style="margin-top:8px">平台由原站监控任务配置，报告不做增减。</div></div>' +

        '<div class="card"><div class="card-head"><div><h3>洞察报告详情</h3>' +
        '<p>基于真实监控数据的量化评估，覆盖品牌在大模型时代的内容现状与竞争缺口</p></div></div>' +
        '<div class="kv-grid">' +
        '<div class="kv"><span>洞察项目名称</span><b>' + S.esc(t.name) + '</b></div>' +
        '<div class="kv"><span>类目</span><b>' + S.esc(t.cat) + '</b></div>' +
        '<div class="kv"><span>品牌名称</span><b>' + S.esc(t.brand) + '</b></div>' +
        '<div class="kv"><span>创建日期</span><b>' + S.esc(t.created) + '</b></div>' +
        '<div class="kv"><span>数据区间</span><b>' + (W.win
          ? W.win.f + ' ~ ' + W.win.t + '（' + S.esc(S.dateLabel(W.win)) + '）'
          : (d.range ? d.range[0] + ' ~ ' + d.range[1] : '—')) + '</b></div>' +
        '<div class="kv"><span>官网地址</span><b>' + (d.website ? S.esc(d.website) : '—') + '</b></div>' +
        '</div></div></div>' +

        '<div class="card sec"><div class="card-head"><div><h3>核心结论摘要</h3>' +
        '<p>由本报告数据自动提炼，不含主观判断</p></div></div>' +
        '<div class="callout">' + concl.map(function (c) { return '<div style="margin-bottom:6px">· ' + c + '</div>'; }).join('') + '</div></div>';
    }

    /* ---------- 02 ---------- */
    if (has('02')) {
      var plats = S.allPlatforms().filter(function (p) {
        return qs.some(function (q) { return q.p.some(function (x) { return x.c === p; }); });
      });
      out += hero('02', '「' + t.brand + '」意图列表', 'List of Intents', 'sec-02') +
        '<div class="sec"><h4>监控问题详情（共 ' + qs.length + ' 条）</h4>' +
        '<p>本报告基于以下用户问题与 Prompt 生成洞察分析</p>' +
        '<div class="card" style="padding:0;overflow:hidden"><div class="tbl-scroll"><table><thead><tr>' +
        '<th class="num" style="width:46px">序号</th><th>问题内容</th><th class="num">AI 可见度</th>' +
        '<th class="num">首位提及率</th><th class="num">Top3 提及率</th><th>意图维度</th><th>场景标签</th>' +
        '</tr></thead><tbody>' +
        qs.map(function (q, i) {
          var vs = q.p.map(function (p) { return p.vis || 0; });
          var a = vs.length ? vs.reduce(function (x, y) { return x + y; }, 0) / vs.length : 0;
          var t1 = q.p.map(function (p) { return p.top1 || 0; });
          var a1 = t1.length ? t1.reduce(function (x, y) { return x + y; }, 0) / t1.length : 0;
          var t3 = q.p.map(function (p) { return p.top3 || 0; });
          var a3 = t3.length ? t3.reduce(function (x, y) { return x + y; }, 0) / t3.length : 0;
          return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
            '<td>' + S.esc(q.q) + '</td>' +
            '<td class="num"><b>' + (a * 100).toFixed(2) + '%</b></td>' +
            '<td class="num">' + (a1 * 100).toFixed(2) + '%</td>' +
            '<td class="num">' + (a3 * 100).toFixed(2) + '%</td>' +
            '<td>' + S.tag((q.dim || '—').replace('维度', ''), 'blue') + '</td>' +
            '<td style="color:#5c6675">' + S.esc(q.scene || '—') + '</td></tr>';
        }).join('') + '</tbody></table></div></div></div>';
    }

    /* ---------- 03 ---------- */
    if (has('03')) {
      var platRows = plat.slice().sort(function (a, b) { return b.avg - a.avg; });
      var agree = [], diverge = [];
      qs.forEach(function (q) {
        var arr = q.p.filter(function (p) { return p.vis != null; });
        if (arr.length < 2) return;
        var hi = arr[0], lo = arr[0];
        arr.forEach(function (p) { if (p.vis > hi.vis) hi = p; if (p.vis < lo.vis) lo = p; });
        var gap = hi.vis - lo.vis;
        if (gap >= 0.3) diverge.push({ q: q.q, hi: hi, lo: lo, gap: gap });
        else if (arr.every(function (p) { return p.vis >= 0.3; })) agree.push({ q: q.q, avg: arr.reduce(function (a, b) { return a + b.vis; }, 0) / arr.length });
        else if (arr.every(function (p) { return p.vis === 0; })) agree.push({ q: q.q, avg: 0 });
      });

      out += hero('03', 'AI 平台眼中的「' + t.brand + '」', 'Through the Lens of AI Platforms', 'sec-03') +
        '<div class="sec"><h4>各平台对该品牌的量化画像</h4>' +
        '<p>用可见度与意图命中率刻画「不同大模型如何看待这个品牌」，非自然语言评价</p>' +
        '<div class="grid g2"><div class="card"><div class="card-head"><div><h3>平台平均可见度</h3>' +
        '<p>同一品牌在不同模型中的露出差异</p></div></div><div id="rp-plat"></div></div>' +
        '<div class="card"><div class="card-head"><div><h3>一致性判断</h3>' +
        '<p>一致性指数 = 100 − 2.2 × 平台标准差 × 100</p></div>' +
        (t.cons != null ? '<span class="tag ' + (t.cons >= 75 ? 'green' : t.cons >= 50 ? 'blue' : 'amber') + '">' + Math.round(t.cons) + '</span>' : '') +
        '</div>' +
        '<div class="stat-line"><span>平台标准差</span><b>' + (t.sd != null ? (t.sd * 100).toFixed(2) + 'pp' : '—') + '</b></div>' +
        '<div class="stat-line"><span>最高平台</span><b>' + (platRows[0] ? platRows[0].p + ' ' + (platRows[0].avg * 100).toFixed(1) + '%' : '—') + '</b></div>' +
        '<div class="stat-line"><span>最低平台</span><b>' + (platRows.length ? platRows[platRows.length - 1].p + ' ' + (platRows[platRows.length - 1].avg * 100).toFixed(1) + '%' : '—') + '</b></div>' +
        '<div class="stat-line"><span>共识意图</span><b>' + agree.length + ' 条</b></div>' +
        '<div class="stat-line"><span>分歧意图</span><b>' + diverge.length + ' 条</b></div>' +
        '<div class="callout" style="margin-top:10px">' +
        (t.cons == null ? '平台数量不足，无法计算一致性。' :
          t.cons >= 75 ? '各平台对品牌的判断高度一致，品牌在 AI 世界的认知相对稳定。' :
            t.cons >= 50 ? '平台间存在一定分歧，建议检查不同模型的信息源覆盖差异。' :
              '平台间分歧显著，同一品牌在不同模型中被描述成不同程度的样子，认知稳定性差。') +
        '</div></div></div></div>' +

        '<div class="sec"><h4>各 AI 平台认知一致 / 分歧</h4>' +
        '<p>极差 ≥ 30pp 判定为分歧；全部 ≥ 30% 或全部为 0 判定为共识</p>' +
        '<div class="grid g2">' +
        '<div class="card"><div class="card-head"><div><h3>共识意图</h3>' +
        '<p>' + agree.length + ' 条</p></div><span class="tag green">一致</span></div>' +
        (agree.length ? agree.slice(0, 8).map(function (a) {
          return '<div class="rankrow"><div class="nm">' + S.esc(a.q) + '</div>' +
            '<div class="val" style="color:' + (a.avg >= 0.3 ? '#0f9d58' : '#c22e6d') + '">' +
            (a.avg * 100).toFixed(0) + '%</div></div>';
        }).join('') : '<div class="empty" style="padding:22px 6px">未识别到全平台一致的意图</div>') + '</div>' +
        '<div class="card"><div class="card-head"><div><h3>分歧意图</h3>' +
        '<p>' + diverge.length + ' 条</p></div><span class="tag amber">分歧</span></div>' +
        (diverge.length ? diverge.sort(function (a, b) { return b.gap - a.gap; }).slice(0, 6).map(function (x) {
          return '<div class="quote-card"><div class="qh">' + S.tag('极差 ' + (x.gap * 100).toFixed(0) + 'pp', 'amber') +
            '<b style="font-size:12px">' + S.esc(x.hi.c) + ' ' + (x.hi.vis * 100).toFixed(0) + '% vs ' +
            S.esc(x.lo.c) + ' ' + (x.lo.vis * 100).toFixed(0) + '%</b></div>' +
            '<div class="qt">' + S.esc(x.q) + '</div></div>';
        }).join('') : '<div class="empty" style="padding:22px 6px">各平台判断一致，无显著分歧</div>') + '</div>' +
        '</div></div>' +

        '<div class="sec"><h4>主要竞品 AI 认知横向对比</h4>' +
        '<p>各品牌在 AI 平台上的综合引用质量与提及表现</p>' +
        '<div class="card" style="padding:0;overflow:hidden"><div class="tbl-scroll"><table><thead><tr>' +
        '<th class="num">排名</th><th>品牌名称</th><th class="num">综合质量分</th>' +
        '<th class="num">首位提及率</th><th class="num">Top3 提及率</th><th>定位</th></tr></thead><tbody>' +
        (comp.length ? comp.slice(0, 10).map(function (c) {
          return '<tr' + (c.self ? ' style="background:#f2f7ff"' : '') + '>' +
            '<td class="num">' + c.rank + '</td><td>' + S.esc(c.brand) +
            (c.self ? ' <span class="tag blue" style="height:17px;font-size:10px">本品</span>' : '') + '</td>' +
            '<td class="num">' + (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + '</td>' +
            '<td class="num">' + (c.top1 == null ? '—' : (c.top1 * 100).toFixed(1) + '%') + '</td>' +
            '<td class="num">' + (c.top3 == null ? '—' : (c.top3 * 100).toFixed(1) + '%') + '</td>' +
            '<td>' + (c.self ? S.tag('本品', 'blue') : c.watched ? S.tag('关注竞品', 'grey') : S.tag('同品类', 'grey')) + '</td></tr>';
        }).join('') : '<tr><td colspan="6"><div class="empty" style="padding:26px">该任务未采集竞品数据</div></td></tr>') +
        '</tbody></table></div></div></div>' +

        '<div class="sec"><h4>认知缺口</h4>' +
        '<p>在全部平台均无露出的意图，即 AI 完全没有把品牌和该需求关联起来</p>' +
        '<div class="card">' + (function () {
          var blank = qs.filter(function (q) { return !q.p.some(function (p) { return (p.vis || 0) > 0; }); });
          if (!blank.length) return '<div class="empty" style="padding:22px 6px">所有意图均有露出，不存在完全空白</div>';
          return blank.map(function (q) {
            return '<div class="rankrow"><div class="nm">' + S.esc(q.q) + '<em>' +
              (q.dim || '').replace('维度', '') + ' · ' + (q.scene || '—') + '</em></div>' +
              S.tag('空白', 'red') + '</div>';
          }).join('');
        })() + '</div></div>' +

        portraitSec(t);
    }

    /* ---------- 04 ---------- */
    if (has('04')) {
      var byDim = {};
      qs.forEach(function (q) {
        var k = (q.dim || '未标注').replace('维度', '');
        if (!byDim[k]) byDim[k] = [];
        q.p.forEach(function (p) { if (p.vis != null) byDim[k].push(p.vis); });
      });

      out += hero('04', '「' + t.brand + '」AI 引用分析', 'Brand AI Citation Analysis', 'sec-04') +
        '<div class="sec"><h4>在 AI 决策链路中的曝光现状</h4>' +
        '<p>AI 推荐场景下，不同决策链路节点被直接推荐的概率</p>' +
        '<div class="grid g2">' +
        '<div class="card"><div class="card-head"><div><h3>品类意图可见度</h3><p>泛品类竞争中的推荐表现</p></div></div>' +
        '<div style="font-size:30px;font-weight:800;color:' + (avgOf(byDim['品类'] || []) >= 0.3 ? '#0f9d58' : '#e8901a') + '">' +
        (avgOf(byDim['品类'] || []) * 100).toFixed(2) + '%</div>' +
        '<div class="hint">基于 ' + (byDim['品类'] || []).length + ' 个「问题 × 平台」样本</div></div>' +
        '<div class="card"><div class="card-head"><div><h3>场景意图可见度</h3><p>具体决策场景中的渗透表现</p></div></div>' +
        '<div style="font-size:30px;font-weight:800;color:' + (avgOf(byDim['场景'] || []) >= 0.3 ? '#0f9d58' : '#e8901a') + '">' +
        (avgOf(byDim['场景'] || []) * 100).toFixed(2) + '%</div>' +
        '<div class="hint">基于 ' + (byDim['场景'] || []).length + ' 个「问题 × 平台」样本</div></div>' +
        '</div></div>' +

        '<div class="sec"><h4>AI 可见度排名</h4>' +
        '<p>基于品类与场景问题，在同行业中的 AI 可见度排名</p>' +
        '<div class="card"><div id="rp-rank"></div></div></div>' +

        (cite.rate && cite.rate.length ?
          '<div class="sec"><h4>引用率 · 行业分析</h4>' +
          '<p>AI 生成行业问题回答时参考的背景信息来源分布</p>' +
          '<div class="card"><div style="display:flex;gap:20px;flex-wrap:wrap;align-items:center">' +
          '<div id="rp-donut" style="flex:0 0 180px"></div><div style="flex:1;min-width:200px">' +
          cite.rate.slice(0, 10).map(function (r, i) {
            return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
              Chart.palette[i % Chart.palette.length] + ';margin-right:6px"></i>' + S.esc(r.name) + '</span>' +
              '<b>' + (r.pct * 100).toFixed(1) + '%</b></div>';
          }).join('') + '</div></div></div></div>' : '') +

        (cite.level && cite.level.length ?
          '<div class="sec"><h4>引用站点分类</h4><p>AI 引用内容按信源层级归类</p>' +
          '<div class="card">' + cite.level.map(function (l, i) {
            return '<div class="barrow"><div class="lbl">' + S.esc(l.name) + '</div>' +
              '<div class="track"><i style="width:' + (l.pct * 100).toFixed(0) + '%;background:' +
              Chart.palette[i % Chart.palette.length] + '"></i></div>' +
              '<div class="val">' + (l.pct * 100).toFixed(1) + '%</div></div>';
          }).join('') + '</div></div>' : '');
    }

    /* ---------- 05 ---------- */
    if (has('05')) {
      var sceneAgg = {};
      qs.forEach(function (q) {
        var k = q.scene || '未标注';
        if (!sceneAgg[k]) sceneAgg[k] = { n: 0, vis: [] };
        sceneAgg[k].n++;
        q.p.forEach(function (p) { if (p.vis != null) sceneAgg[k].vis.push(p.vis); });
      });
      var dimAgg = {};
      qs.forEach(function (q) {
        var k = (q.dim || '未标注').replace('维度', '');
        if (!dimAgg[k]) dimAgg[k] = { n: 0, hit: 0 };
        dimAgg[k].n++;
        if (q.p.some(function (p) { return (p.vis || 0) > 0; })) dimAgg[k].hit++;
      });

      out += hero('05', '「' + t.brand + '」内容资产覆盖分析', 'Brand Content Asset Coverage Analysis', 'sec-05') +
        '<div class="sec"><h4>意图 × 场景 覆盖现状</h4>' +
        '<p>基于监控问题结构，拆解品牌在各类意图上的内容覆盖强度</p>' +
        '<div class="grid g2">' +
        '<div class="card"><div class="card-head"><div><h3>意图维度覆盖</h3>' +
        '<p>已命中意图占该维度总意图的比例</p></div></div>' +
        Object.keys(dimAgg).map(function (k) {
          var o = dimAgg[k], hp = o.n ? o.hit / o.n * 100 : 0;
          return '<div class="barrow"><div class="lbl">' + k + '（' + o.n + ' 条）</div>' +
            '<div class="track"><i style="width:' + hp.toFixed(0) + '%;background:#2b6cf0"></i></div>' +
            '<div class="val">' + hp.toFixed(0) + '%</div></div>';
        }).join('') + '</div>' +
        '<div class="card"><div class="card-head"><div><h3>场景标签覆盖</h3>' +
        '<p>各场景下的意图条数与平均可见度</p></div></div>' +
        Object.keys(sceneAgg).map(function (k) {
          var o = sceneAgg[k];
          var a = avgOf(o.vis);
          return '<div class="barrow"><div class="lbl">' + S.esc(k) + '（' + o.n + '）</div>' +
            '<div class="track"><i style="width:' + Math.min(100, a / 0.8 * 100).toFixed(0) + '%;background:#0f9d58"></i></div>' +
            '<div class="val">' + (a * 100).toFixed(1) + '%</div></div>';
        }).join('') + '</div>' +
        '</div></div>' +

        (cite.level && cite.level.length ?
          '<div class="sec"><h4>信源维度覆盖</h4>' +
          '<p>AI 引用的内容来自哪一层信源，官方 / 专家 / UGC 的结构决定认知的稳定性</p>' +
          '<div class="card">' + cite.level.map(function (l, i) {
            return '<div class="barrow"><div class="lbl">' + S.esc(l.name) + '</div>' +
              '<div class="track"><i style="width:' + (l.pct * 100).toFixed(0) + '%;background:' +
              Chart.palette[i % Chart.palette.length] + '"></i></div>' +
              '<div class="val">' + (l.pct * 100).toFixed(1) + '%</div></div>';
          }).join('') +
          '<div class="hint" style="margin-top:8px">原站把信源分为三级：官网/百科/官媒（最高权重）、行业媒体/门户（中等权重）、社交/论坛/博客（最低权重）。' +
          '本站仅采到该三级的占比，未采到「意图 × 身份 × 信源」的交叉计数，因此不做三维交叉展示。</div></div></div>' : '') +

        '<div class="sec"><h4>内容缺口清单</h4><p>优先补齐这些意图对应的内容</p>' +
        '<div class="card" style="padding:0;overflow:hidden"><div class="tbl-scroll"><table><thead><tr>' +
        '<th class="num" style="width:46px">#</th><th>意图</th><th>维度</th><th>场景</th><th>状态</th></tr></thead><tbody>' +
        (function () {
          var blank = qs.filter(function (q) { return !q.p.some(function (p) { return (p.vis || 0) > 0; }); });
          if (!blank.length) return '<tr><td colspan="5"><div class="empty" style="padding:26px">无缺口</div></td></tr>';
          return blank.map(function (q, i) {
            return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
              '<td>' + S.esc(q.q) + '</td>' +
              '<td>' + S.tag((q.dim || '—').replace('维度', ''), 'blue') + '</td>' +
              '<td style="color:#5c6675">' + S.esc(q.scene || '—') + '</td>' +
              '<td>' + S.tag('完全空白', 'red') + '</td></tr>';
          }).join('');
        })() + '</tbody></table></div></div></div>';
    }

    out += '<div class="notice blue" style="margin-top:16px"><div>' +
      '<b>数据口径</b>：数据区间 ' + (W.win
        ? W.win.f + ' ~ ' + W.win.t + '（输出时间长度 ' + S.dateLabel(W.win) + '；趋势按此时长截取）'
        : (d.range ? d.range[0] + ' ~ ' + d.range[1] : '—')) +
      '；监测平台 ' + (t.platforms || []).join('、') + '；共 ' + qs.length + ' 条意图、' +
      Math.max(0, comp.length - 1) + ' 个竞品。报告由本站规则引擎基于原站真实接口数据装配，' +
      '所有指标可回溯至「品牌监控 · 监控看板」。第 03 章的消费者画像、口碑印象与购买场景' +
      (S.aiBrand(t.brand) ? '取自平台「洞察报告 · AI 章节」，为原站大模型归纳结果。' : '该品牌尚未生成 AI 洞察章节，报告中已说明缺口。') +
      '采集时间 2026-12-11。</div></div>';

    return out;
  }

  /* ---- 第 03 章：消费者画像 / 口碑印象 / 购买场景（AI 章节） ---- */
  function portraitSec(t) {
    var p = S.aiBrand(t.brand);
    if (!p) {
      return '<div class="card sec"><div class="card-head"><div><h3>消费者画像与口碑印象</h3>' +
        '<p>取自平台「洞察报告 · AI 章节」的大模型归纳结果</p></div>' + S.tag('该品牌无章节', 'grey') + '</div>' +
        '<div class="notice"><div><b>为什么这一节是空的</b>：截至采集日，平台只为 <b>' + S.aiCount() +
        '</b> 个品牌生成过「AI 章节」，本报告对应的品牌不在其中。该章节需要原站大模型对回答原文做归纳，' +
        '本站不做模板文填充；如需补齐，需要在原站对该品牌跑一次洞察报告。</div></div></div>';
    }
    var cp = p.cp || {}, rp = p.rp || {}, ps = p.ps || {};
    var dims = cp.dim || [];
    var po = rp.po || [], ne = rp.ne || [];
    var sc = ps.sc || [];

    var repCard = function (title, arr, color, bg, sign) {
      return '<div style="font-size:12px;font-weight:650;color:' + color + ';margin:2px 0 6px">' +
        title + '（' + arr.length + '）</div>' +
        (arr.length ? arr.map(function (x) {
          return '<div class="quote-card" style="margin-bottom:6px">' +
            '<div class="qt" style="color:#1f2329">' + sign + S.esc(x.t) + '</div>' +
            ((x.g || []).length ? '<div class="taglist">' + x.g.map(function (g) {
              return '<span class="chip" style="background:' + bg + ';color:' + color + '">' + S.esc(g) + '</span>';
            }).join('') + '</div>' : '') + '</div>';
        }).join('') : '<div class="hint">该章节未列出</div>');
    };

    return '<div class="sec"><h4>消费者画像与口碑印象</h4>' +
      '<p>来自平台「洞察报告 · AI 章节」的大模型归纳结果（洞察任务 #' + p.t +
      (p.d ? ' · ' + S.esc(p.d) : '') + '），非本站生成</p>' +
      '<div class="grid g2">' +
      '<div class="card"><div class="card-head"><div><h3>消费者画像</h3>' +
      '<p>受众结构判断，共 ' + dims.length + ' 个维度</p></div>' +
      ((cp.tags || []).length ? '<span class="tag blue">' + S.esc(cp.tags.join(' / ')) + '</span>' : '') + '</div>' +
      (dims.length ? dims.map(function (x) {
        return '<div class="stat-line"><span>' + S.esc(x.l) + '</span><b>' + S.esc(x.v) + '</b></div>';
      }).join('') : '<div class="empty" style="padding:20px 6px">该章节未给出画像维度</div>') +
      (cp.s ? '<div class="callout" style="margin-top:10px">' + S.esc(cp.s) + '</div>' : '') +
      '</div>' +
      '<div class="card"><div class="card-head"><div><h3>口碑印象</h3>' +
      '<p>正面 ' + po.length + ' 条 · 负面 ' + ne.length + ' 条，按原始表述保留</p></div></div>' +
      repCard('正面', po, '#0f7a44', '#e8f6ee', '+ ') +
      '<div style="height:8px"></div>' +
      repCard('负面', ne, '#c0392b', '#fdecec', '− ') +
      '</div></div>' +

      (sc.length ? '<div class="card sec"><div class="card-head"><div><h3>购买场景分布</h3>' +
        '<p>AI 认为该品类被购买的真实触发场景，可与意图维度交叉看</p></div>' +
        ((ps.tags || []).length ? '<span class="tag grey">' + S.esc(ps.tags.join(' / ')) + '</span>' : '') + '</div>' +
        '<div class="grid g3" style="gap:8px">' + sc.map(function (x) {
          return '<div class="card tight" style="box-shadow:none;border:1px solid #eef1f6">' +
            '<b style="font-size:12.5px">' + S.esc(x.t) + '</b>' +
            '<div style="font-size:11.5px;color:#5c6675;line-height:1.65;margin-top:4px">' + S.esc(x.s) + '</div></div>';
        }).join('') + '</div></div>' : '') +
      '</div>';
  }

  function hero(num, title, en, id) {
    return '<div class="hero-sec" id="' + id + '">' +
      '<div class="num">' + num + '</div>' +
      '<h2>' + title.replace(/「([^」]+)」/, '「<em>$1</em>」') + '</h2>' +
      '<div class="en">' + en + '</div></div>';
  }

  function paintReportCharts(t, d) {
    var plat = (d.platStats || []).slice().sort(function (a, b) { return b.avg - a.avg; });
    var pl = document.getElementById('rp-plat');
    if (pl && plat.length) {
      Chart.bars(pl, plat.map(function (p) { return { label: p.p, value: p.avg * 100 }; }),
        { fmt: function (v) { return v.toFixed(1) + '%'; }, max: 60 });
    }
    var rk = document.getElementById('rp-rank');
    if (rk) {
      var comp = (d.comp || []).slice(0, 10);
      if (comp.length) {
        rk.innerHTML = comp.map(function (c) {
          return '<div class="rankrow' + (c.self ? ' self' : '') + '">' +
            '<div class="no' + (c.rank <= 3 ? ' t' + c.rank : '') + '">' + c.rank + '</div>' +
            '<div class="nm">' + S.esc(c.brand) + (c.self ? ' <span class="tag blue" style="height:17px;font-size:10px">本品</span>' : '') + '</div>' +
            '<div class="track"><i style="width:' + Math.min(100, (c.score || 0) * 100).toFixed(0) + '%"></i></div>' +
            '<div class="val">' + (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + '</div></div>';
        }).join('');
      } else {
        rk.innerHTML = '<div class="empty" style="padding:26px 8px">该任务未采集竞品排名</div>';
      }
    }
    var dn = document.getElementById('rp-donut');
    if (dn && d.cite && d.cite.rate && d.cite.rate.length) {
      Chart.donut(dn, d.cite.rate.filter(function (r) { return r.pct; })
        .map(function (r) { return { label: r.name, value: r.pct }; }), {
        size: 176,
        center: (d.cite.rate[0].pct * 100).toFixed(2) + '%',
        centerSub: '第一信源',
        fmt: function (v) { return (v * 100).toFixed(1) + '%'; }
      });
    }
  }

  /* ---------- Markdown ---------- */
  function mdReport(t, d, secs, win) {
    var qs = d.questions || [];
    var L = [];
    L.push('# 「' + t.brand + '」品牌 AI 洞察报告\n');
    var W2 = winTrend(t, d, win);
    L.push('> 数据区间：' + (W2.win
        ? W2.win.f + ' ~ ' + W2.win.t + '（输出时间长度 ' + S.dateLabel(W2.win) + '）'
        : (d.range ? d.range[0] + ' ~ ' + d.range[1] : '—')) +
      ' ｜ 监测平台：' + (t.platforms || []).join('、') +
      ' ｜ 采集时间：2026-12-11\n');

    if (secs.indexOf('01') >= 0) {
      L.push('\n## 01 报告简述\n');
      L.push('**监测 AI 大模型平台**：' + (t.platforms || []).join('、') + '\n');
      L.push('| 项目 | 内容 |\n| --- | --- |');
      L.push('| 洞察项目名称 | ' + t.name + ' |');
      L.push('| 类目 | ' + t.cat + ' |');
      L.push('| 品牌名称 | ' + t.brand + ' |');
      L.push('| 创建日期 | ' + t.created + ' |');
      L.push('| 官网地址 | ' + (d.website || '—') + ' |');
      L.push('\n**核心结论**\n');
      S.diagnose(t, d, W2.win ? { slope: W2.slope, vol: W2.vol, days: W2.days } : null).forEach(function (c) {
        L.push('- ' + c.replace(/<[^>]+>/g, ''));
      });
    }
    if (secs.indexOf('02') >= 0) {
      L.push('\n## 02 意图列表\n');
      L.push('| # | 问题 | AI 可见度 | 首位提及率 | Top3 提及率 | 意图维度 | 场景标签 |');
      L.push('| --- | --- | --- | --- | --- | --- | --- |');
      qs.forEach(function (q, i) {
        var a = function (k) {
          var v = q.p.map(function (p) { return p[k] || 0; });
          return v.length ? v.reduce(function (x, y) { return x + y; }, 0) / v.length : 0;
        };
        L.push('| ' + (i + 1) + ' | ' + q.q + ' | ' + (a('vis') * 100).toFixed(2) + '% | ' +
          (a('top1') * 100).toFixed(2) + '% | ' + (a('top3') * 100).toFixed(2) + '% | ' +
          q.dim + ' | ' + (q.scene || '—') + ' |');
      });
    }
    if (secs.indexOf('03') >= 0) {
      L.push('\n## 03 AI 眼中的你\n');
      L.push('| 平台 | 平均可见度 |');
      L.push('| --- | --- |');
      (d.platStats || []).slice().sort(function (a, b) { return b.avg - a.avg; })
        .forEach(function (p) { L.push('| ' + p.p + ' | ' + (p.avg * 100).toFixed(2) + '% |'); });
      L.push('\n跨平台一致性指数：**' + (t.cons == null ? '—' : Math.round(t.cons)) + '**（标准差 ' +
        (t.sd == null ? '—' : (t.sd * 100).toFixed(2) + 'pp') + '）\n');
      if ((d.comp || []).length) {
        L.push('### 主要竞品横向对比\n');
        L.push('| 排名 | 品牌 | 综合质量分 | 首位提及率 | Top3 提及率 |');
        L.push('| --- | --- | --- | --- | --- |');
        d.comp.slice(0, 10).forEach(function (c) {
          L.push('| ' + c.rank + ' | ' + c.brand + (c.self ? '（本品）' : '') + ' | ' +
            (c.score == null ? '—' : (c.score * 100).toFixed(1) + '%') + ' | ' +
            (c.top1 == null ? '—' : (c.top1 * 100).toFixed(1) + '%') + ' | ' +
            (c.top3 == null ? '—' : (c.top3 * 100).toFixed(1) + '%') + ' |');
        });
      }
      var ap = S.aiBrand(t.brand);
      if (ap) {
        if ((ap.cp.dim || []).length) {
          L.push('\n### 消费者画像\n');
          L.push('| 维度 | 结论 |');
          L.push('| --- | --- |');
          ap.cp.dim.forEach(function (x) { L.push('| ' + x.l + ' | ' + x.v + ' |'); });
          if ((ap.cp.tags || []).length) L.push('\n标签：' + ap.cp.tags.join('、') + '\n');
        }
        if ((ap.rp.po || []).length || (ap.rp.ne || []).length) {
          L.push('\n### 口碑印象\n');
          L.push('**正面**');
          (ap.rp.po || []).forEach(function (x) { L.push('- ' + x.t + '（' + (x.g || []).join('/') + '）'); });
          L.push('\n**负面**');
          (ap.rp.ne || []).forEach(function (x) { L.push('- ' + x.t + '（' + (x.g || []).join('/') + '）'); });
        }
        if ((ap.ps.sc || []).length) {
          L.push('\n### 购买场景\n');
          ap.ps.sc.forEach(function (x) { L.push('- ' + x.t + '：' + x.s); });
        }
        L.push('\n> 以上定性内容来自平台「洞察报告 · AI 章节」（洞察任务 #' + ap.t + '），为原站大模型归纳结果。\n');
      } else {
        L.push('\n> **无 AI 洞察章节**：该品牌尚未在原站生成 AI 定性章节，消费者画像与口碑印象暂缺。\n');
      }
    }
    if (secs.indexOf('04') >= 0) {
      L.push('\n## 04 AI 引用分析\n');
      if ((d.cite.rate || []).length) {
        L.push('| 媒体平台 | 引用贡献率 |');
        L.push('| --- | --- |');
        d.cite.rate.slice(0, 10).forEach(function (r) {
          L.push('| ' + r.name + ' | ' + (r.pct * 100).toFixed(2) + '% |');
        });
      }
      if ((d.cite.level || []).length) {
        L.push('\n### 引用站点分类\n');
        d.cite.level.forEach(function (l) { L.push('- ' + l.name + '：' + (l.pct * 100).toFixed(1) + '%'); });
      }
    }
    if (secs.indexOf('05') >= 0) {
      L.push('\n## 05 内容覆盖\n');
      var blank = qs.filter(function (q) { return !q.p.some(function (p) { return (p.vis || 0) > 0; }); });
      L.push('完全空白意图：**' + blank.length + ' / ' + qs.length + '**\n');
      blank.forEach(function (q) { L.push('- ' + q.q + '（' + q.dim + ' / ' + (q.scene || '—') + '）'); });
    }
    L.push('\n---\n\n本报告由品牌 AI 洞察分析平台基于原站真实接口数据装配生成。');
    return L.join('\n');
  }

  function dl(content, name, mime) {
    var b = new Blob([content], { type: mime + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* ===================== 原站样例 ===================== */
  function renderSample(root) {
    var s = window.__SAMPLE__;
    if (!s) { root.innerHTML = S.empty('样例未加载'); return; }
    var map = { '报告简述': '01', '意图列表': '02', 'AI 眼中的你': '03', 'AI 引用分析': '04', '内容覆盖': '05' };
    var keys = ['报告简述', '意图列表', 'AI 眼中的你', 'AI 引用分析', '内容覆盖'];

    root.innerHTML =
      '<div class="page-head fade"><div><h1>原站真实生成报告样例</h1>' +
      '<p>这份报告是原站用大模型对「' + s.brand + '」真实跑出来的结果，原文抓取、未做改写，用于对照本站在缺少 LLM 环节时的产出边界。</p></div>' +
      '<div class="head-actions"><button class="btn" id="back">返回生成器</button></div></div>' +
      '<div class="notice blue" style="margin-bottom:14px"><div>' +
      '<b>对照点</b>：原站报告的第 03 章包含大模型逐平台的自然语言评价（如「大王GOO.N是一个被天使系列撑起口碑…」）、' +
      '共识/分歧标签、消费者画像与口碑印象。本站已把「洞察报告 · AI 章节」的结构化结果接入' +
      '（覆盖 ' + S.aiCount() + ' 个品牌），报告第 03 章可直接呈现；本页保留原文，方便逐句对照。</div></div>' +
      '<div class="doc" id="sdoc">' +
      '<div class="hero-sec"><div class="num">00</div>' +
      '<h2>「<em>' + S.esc(s.brand) + '</em>」原站报告 · 原文</h2>' +
      '<div class="en">项目 ' + S.esc(s.project) + ' ｜ ' + S.esc(s.category) + ' ｜ ' + S.esc(s.created) + '</div></div>' +
      keys.map(function (k) {
        return '<div class="card sec"><div class="card-head"><div><h3>' + map[k] + ' ' + k + '</h3></div>' +
          S.tag('原文抓取', 'grey') + '</div>' +
          '<pre style="white-space:pre-wrap;font-family:inherit;font-size:12.6px;line-height:1.85;color:#3d4759;margin:0">' +
          S.esc(s.sections[k] || '（未抓取到）') + '</pre></div>';
      }).join('') + '</div>';

    document.getElementById('back').onclick = function () { App.go('#/build'); };
  }

  window.ViewReport = {
    build: renderBuild,
    report: renderReport,
    sample: renderSample
  };
})();
