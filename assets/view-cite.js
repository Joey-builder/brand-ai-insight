/* view-cite.js — 引用分析：AI 到底在引用谁的内容 */
(function () {
  'use strict';

  var state = { taskId: 0, scope: '2', q: '', page: 1, mpage: 1, cpage: 1, sscope: 0, date: { p: 'all', f: '', t: '' } };

  function pct(v, d) {
    if (v == null) return '—';
    return (v * 100).toFixed(d == null ? 1 : d) + '%';
  }

  function host(u) {
    if (!u) return '';
    var m = String(u).match(/^https?:\/\/([^/]+)/i);
    return m ? m[1].replace(/^www\./, '') : '';
  }

  function clip(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /* ---------------- 入口 ---------------- */
  function render(root, params) {
    var tid = params.get('task') ? +params.get('task') : 0;
    /* ?len=N 直达：把时长换算成区间，非法值回落「不限」 */
    state.date = S.dateFromParams(params);
    root.innerHTML = '<div class="page-head fade"><div><h1>引用分析</h1>' +
      '<p>正在加载引用明细…</p></div></div>' +
      '<div class="loading"><div class="spin"></div>读取引用数据</div>';

    S.loadCite().then(function (C) {
      var meta = C.meta || {};
      if (!meta.tasks) {
        root.innerHTML = '<div class="page-head"><div><h1>引用分析</h1></div></div>' +
          S.empty('暂无引用数据', '本次抓取未取回引用内容明细。');
        return;
      }
      state.taskId = tid && C.tasks[tid] ? tid : 0;
      paint(root, params);
    }).catch(function () {
      root.innerHTML = S.empty('引用数据加载失败', '请通过本地 HTTP 服务打开本页。');
    });
  }

  /* ---------------- 页面骨架 ---------------- */
  function scopeIds(C) {
    var ids = [];
    S.tasks.forEach(function (t) {
      if (!C.tasks[t.id]) return;
      if (!S.inRange(t, state.date.f, state.date.t)) return;
      ids.push(t.id);
    });
    return ids;
  }

  function paint(root, params) {
    var C = S.citeAll();
    var meta = C.meta || {};
    var list = S.tasks.filter(function (t) {
      return C.tasks[t.id] && S.inRange(t, state.date.f, state.date.t);
    });
    var cur = state.taskId ? S.task(state.taskId) : null;

    var taskOpts = [{ v: 0, l: '全库视图 · ' + Object.keys(C.tasks).length + ' 个项目', s: '跨项目汇总' }].concat(
      list.map(function (t) { return { v: t.id, l: t.brand, s: t.cat }; }));

    var f = S.filters([
      { k: 'task', t: 'select', icon: 'scale', value: state.taskId, options: taskOpts, ph: '搜索品牌 / 品类…', width: 190 },
      { k: 'date', t: 'date', value: state.date }
    ]);

    root.innerHTML =
      '<div class="page-head fade"><div><h1>引用分析</h1>' +
      '<p>AI 在回答里到底参考了哪些内容、来自哪些站点。' +
      '引用口径分两级：<b>行业引用</b>（回答整个品类问题时的参考源）与<b>品牌引用</b>（回答中提到本品时的参考源）。</p></div>' +
      '<div class="head-actions">' +
      (cur ? '<button class="btn" id="toMon">查看监控看板</button>' : '') +
      '</div></div>' +
      f.html +
      '<div id="citeBody"></div>';

    f.bind(root, function (k, v) {
      if (k === 'task') { App.go('#/cite' + (+v ? '?task=' + v : '')); return; }
      if (k === 'date') {
        state.date = S.normalizeDate(v);
        if (state.taskId && !S.inRange(S.task(state.taskId), state.date.f, state.date.t)) state.taskId = 0;
        paint(root);
      }
    });

    var tm = document.getElementById('toMon');
    if (tm) tm.onclick = function () { App.go('#/monitor/' + state.taskId); };

    var body = document.getElementById('citeBody');
    if (state.taskId) paintBrand(body, C, cur);
    else paintGlobal(body, C);
  }

  /* ---------------- 范围重算（时间筛选时） ---------------- */
  function aggCite(C, ids) {
    var arts = 0, cs = 0, tasks = 0;
    var media = {}, lvl = {};
    ids.forEach(function (id) {
      var r = C.tasks[id];
      if (!r) return;
      var c2 = r.t2 || r.t1;
      if (!c2) return;
      tasks++;
      arts += (c2.n || 0);
      cs += (c2.cs || 0);
      (c2.media || []).forEach(function (x) {
        if (!x.n) return;
        var g = media[x.n] || (media[x.n] = { n: x.n, s: 0, k: 0 });
        g.s += (x.p || 0); g.k++;
      });
      (c2.lvl || []).forEach(function (x) {
        if (!x.n) return;
        var g = lvl[x.n] || (lvl[x.n] = { n: x.n, s: 0, k: 0 });
        g.s += (x.p || 0); g.k++;
      });
    });
    var den = Math.max(1, tasks);
    var ml = Object.keys(media).map(function (k) {
      return { n: k, p: media[k].s / den, k: media[k].k };
    }).sort(function (a, b) { return b.p - a.p; });
    var lv = Object.keys(lvl).map(function (k) {
      return { n: k, p: lvl[k].s / den };
    }).sort(function (a, b) { return b.p - a.p; });
    var top10 = ml.slice(0, 10).reduce(function (a, b) { return a + b.p; }, 0);
    return { tasks: tasks, arts: arts, cs: cs, media: ml, lv: lv, top10: top10, avgArt: arts / den };
  }

  /* ---------------- 全库视图 ---------------- */
  function paintGlobal(box, C) {
    var m = C.meta;
    var scoped = S.dateActive(state.date);
    var A = scoped ? aggCite(C, scopeIds(C)) : null;
    var media = A ? A.media : (C.media || []);
    var arts = C.arts || [];
    var cats = C.cats || [];
    var lv = A ? A.lv : (m.levels || []);
    var official = (lv.filter(function (x) { return x.n === '官网/百科/官媒'; })[0] || {}).p;
    var ugc = (lv.filter(function (x) { return x.n === '社区/自媒体/门户'; })[0] || {}).p;
    var other = (lv.filter(function (x) { return x.n === '其他站点'; })[0] || {}).p;
    var k = {
      tasks: A ? A.tasks : (m.tasks || 0),
      cite: A ? A.cs : (m.citeTotal || 0),
      arts: A ? A.arts : (m.articles || 0),
      media: A ? A.media.length : (m.media || 0),
      top10: A ? A.top10 : (m.top10 || 0),
      avgArt: A ? A.avgArt : (m.avgArt || 0)
    };
    var tail = 1 - k.top10;

    if (scoped && !A.tasks) {
      box.innerHTML = '<div class="card">' + S.empty('该时间范围内没有引用数据',
        '当前筛选下没有项目落在所选区间，请放宽时间范围或选择「全部时间」。') + '</div>';
      return;
    }

    box.innerHTML =
      (scoped ? '<div class="notice blue fade" style="margin-bottom:12px"><div>' +
        '<b>时间筛选已生效</b>：按项目监测窗口圈定 <b>' + k.tasks + '</b> 个项目，下方「引用总人次 / 引用文章 / 媒体平台 / ' +
        '集中度 / 官媒占比 / 单项目文章」与站点分类、媒体贡献均按所选项目重算（口径：各项目贡献率取平均）；' +
        '文章资产库与品类结构仍为全库口径，标题已标注。</div></div>' : '') +
      '<div class="kpis fade">' +
      S.kpi({ label: scoped ? '引用条目合计' : '引用总人次', value: (k.cite || 0).toLocaleString(), unit: ' 次',
        sub: scoped ? '所选项目口径合计' : 'AI 回答中采纳的内容条目累计', info: '同一篇文章被多次引用会重复计数' }) +
      S.kpi({ label: scoped ? '引用文章合计' : '去重文章', value: (k.arts || 0).toLocaleString(), unit: ' 篇',
        sub: scoped ? '项目口径合计（跨项目未去重）' : '全部项目合并后的内容资产总量' }) +
      S.kpi({ label: '媒体平台', value: (k.media || 0).toLocaleString(), unit: ' 个',
        sub: scoped ? '所选项目 TOP15 媒体并集' : '出现过引用的站点域名 / 平台' }) +
      S.kpi({ label: 'TOP10 媒体集中度', value: pct(k.top10), color: '#2b6cf0',
        sub: '前 10 个平台占全部引用', info: '越低说明信源越分散，越依赖长尾' }) +
      S.kpi({ label: '官媒/百科占比', value: pct(official), color: official >= 0.45 ? '#0f9d58' : '#e8901a',
        sub: '权威信源占全部引用' }) +
      S.kpi({ label: '单项目引用文章', value: (k.avgArt || 0).toFixed(1), unit: ' 篇',
        sub: '平均每个项目的引用文章总数' }) +
      '</div>' +

      '<div class="grid g2 fade" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>站点分类结构</h3>' +
      '<p>AI 采信的内容来自哪一类站点（全库合并，品牌口径）</p></div></div>' +
      '<div style="display:flex;align-items:center;gap:18px">' +
      '<div id="lvDonut" style="flex:0 0 auto"></div>' +
      '<div style="flex:1">' +
      lv.map(function (x, i) {
        var col = ['#2b6cf0', '#e8901a', '#9aa5b8'][i] || '#9aa5b8';
        return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
          col + ';margin-right:6px"></i>' + S.esc(x.n) + '</span><b>' + pct(x.p) + '</b></div>';
      }).join('') +
      '<div class="hint" style="margin-top:8px">' +
      (ugc >= official
        ? '社区/自媒体占比高于官媒，说明该批品类的 AI 答案更依赖可投放的 UGC 内容，改写空间较大。'
        : '官媒/百科占比更高，说明 AI 更依赖权威信源，内容建设应优先争取背书型媒体。') +
      '</div></div></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>媒体平台贡献</h3>' +
      '<p>按被引用次数排序，右侧为该平台覆盖的项目数</p></div></div>' +
      '<div id="mediaBars"></div>' +
      '<div class="hint" style="margin-top:8px">TOP10 媒体合计 <b>' + pct(k.top10) + '</b>，' +
      '剩余 <b>' + pct(tail) + '</b> 由 ' + Math.max(0, (k.media || 0) - 10) + ' 个长尾站点分摊，' +
      (scoped ? 'HHI 集中度指数需在全库口径下计算，暂不随筛选变化。'
        : 'HHI 集中度指数 <b>' + (m.hhi == null ? '—' : m.hhi.toFixed(4)) + '</b>' +
        (m.hhi != null && m.hhi < 0.1 ? '（< 0.1，高度分散）' : m.hhi != null && m.hhi < 0.18 ? '（0.1–0.18，中度集中）' : '（≥ 0.18，高度集中）') +
        '。') +
      '</div></div>' +
      '</div>' +

      '<div class="grid g2 fade" style="margin-top:14px">' +
      '<div class="card"><div class="card-head"><div><h3>媒体选择性</h3>' +
      '<p>' + (scoped
        ? '所选项目里被反复采信的站点：覆盖项目数 + 各项目贡献率均值'
        : '哪些站点被 AI 反复采信：引用次数 ÷ 覆盖项目数 = 单项目平均引用') + '</p></div></div>' +
      '<div class="tbl-scroll" id="mediaTbl"></div></div>' +

      '<div class="card"><div class="card-head"><div><h3>反复被引用的内容</h3>' +
      '<p>跨项目出现次数最多的文章，代表 AI 在该批品类里的「固定参考物」</p></div></div>' +
      '<div id="artRank"></div></div>' +
      '</div>' +

      '<div class="card fade" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 8px;margin:0"><div><h3>引用内容资产库</h3>' +
      '<p>可搜索标题 / 媒体，按覆盖项目数与引用次数排序 · 共 ' + (m.articles || 0).toLocaleString() +
        ' 篇去重文章，此处展示覆盖最广的前 ' + (C.arts || []).length + ' 篇</p></div>' +
      '<div style="display:flex;gap:10px;align-items:center">' +
      '<div class="seg" id="scopeSeg">' +
      '<button data-s="0" class="' + (state.sscope === 0 ? 'on' : '') + '">全部</button>' +
      '<button data-s="1" class="' + (state.sscope === 1 ? 'on' : '') + '">行业口径</button>' +
      '<button data-s="2" class="' + (state.sscope === 2 ? 'on' : '') + '">品牌口径</button></div>' +
      '<div class="field" style="width:200px"><span class="ico">' + S.icon('doc', 13) + '</span>' +
      '<input id="artQ" placeholder="搜索标题或媒体…" value="' + S.esc(state.q) + '"></div></div></div>' +
      '<div class="tbl-scroll" id="artTbl"></div>' +
      '<div id="artPager" style="padding:0 18px 16px"></div></div>' +

      '<div class="card fade" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 8px;margin:0"><div><h3>品类引用结构</h3>' +
      '<p>不同品类的信源结构差异，官媒占比越高越依赖权威背书</p></div></div>' +
      '<div class="tbl-scroll" id="catTbl"></div></div>' +

      '<div class="card fade" style="margin-top:14px"><div class="card-head"><div><h3>分析结论</h3>' +
      '<p>由规则引擎基于本次抓取的引用明细自动生成</p></div></div>' +
      '<div class="callout">' + conclGlobal(C, A).map(function (c) {
        return '<div style="margin-bottom:6px">· ' + c + '</div>';
      }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px"><div><b>口径说明</b>：' +
      '① 引用明细取自及木「监控看板 → 引用分析」，按项目 × 口径取全部引用内容（单口径最多 100 条），全库合并后去重 ' + (m.articles || 0).toLocaleString() + ' 篇；' +
      (scoped ? '筛选范围下的「引用文章合计」为项目口径求和，未跨项目去重，两者不可直接比较；' : '') +
      '② 站点分类由平台自身给出（官网/百科/官媒、社区/自媒体/门户、其他站点）；' +
      '③ 引用次数为 AI 回答实际采纳次数，同一文章被多次采纳重复计数；' +
      '④ 覆盖项目数 = 该文章出现在多少个项目的引用内容里，用于衡量跨品牌通用性。</div></div>' +
      '</div>';

    Chart.donut(document.getElementById('lvDonut'),
      lv.map(function (x, i) {
        return { label: x.n, value: (x.p || 0) * 100, color: ['#2b6cf0', '#e8901a', '#9aa5b8'][i] || '#9aa5b8' };
      }),
      { size: 168, center: pct(official, 0), centerSub: '官媒占比', fmt: function (v) { return v.toFixed(1) + '%'; } });

    Chart.bars(document.getElementById('mediaBars'),
      media.slice(0, 15).map(function (x) { return { label: x.n, value: (x.p || 0) * 100 }; }),
      { fmt: function (v) { return v.toFixed(1) + '%'; } });

    /* 媒体选择性表 */
    var mt = media.slice(0, 18);
    document.getElementById('mediaTbl').innerHTML = scoped
      ? '<table><thead><tr><th class="num" style="width:38px">#</th><th>媒体平台</th>' +
        '<th class="num">覆盖项目</th><th class="num">平均贡献率</th><th style="width:110px">占比</th></tr></thead><tbody>' +
        mt.map(function (x, i) {
          return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
            '<td><b>' + S.esc(x.n) + '</b></td>' +
            '<td class="num">' + (x.k || 0) + ' / ' + k.tasks + '</td>' +
            '<td class="num" style="color:#5c6675">' + pct(x.p) + '</td>' +
            '<td><div style="height:7px;border-radius:4px;background:#eef1f7;overflow:hidden;width:100%">' +
            '<i style="display:block;height:100%;border-radius:4px;background:#2b6cf0;width:' +
            Math.min(100, (x.p || 0) / (media[0].p || 1) * 100).toFixed(0) + '%"></i></div></td></tr>';
        }).join('') + '</tbody></table>'
      : '<table><thead><tr>' +
        '<th class="num" style="width:38px">#</th><th>媒体平台</th><th class="num">引用次数</th>' +
        '<th class="num">覆盖项目</th><th class="num">单项目均值</th><th style="width:110px">占比</th></tr></thead><tbody>' +
        mt.map(function (x, i) {
          var per = x.tasks ? (x.cit / x.tasks) : 0;
          return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
            '<td><b>' + S.esc(x.n) + '</b></td>' +
            '<td class="num">' + x.cit.toLocaleString() + '</td>' +
            '<td class="num">' + x.tasks + '</td>' +
            '<td class="num" style="color:' + (per >= 60 ? '#c22e6d' : '#5c6675') + '">' + per.toFixed(1) + '</td>' +
            '<td><div style="height:7px;border-radius:4px;background:#eef1f7;overflow:hidden;width:100%">' +
            '<i style="display:block;height:100%;border-radius:4px;background:#2b6cf0;width:' +
            Math.min(100, (x.p || 0) / (media[0].p || 1) * 100).toFixed(0) + '%"></i></div></td></tr>';
        }).join('') + '</tbody></table>';

    /* 文章榜 */
    document.getElementById('artRank').innerHTML = arts.slice(0, 10).map(function (a, i) {
      return '<div class="rankrow">' +
        '<div class="no' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</div>' +
        '<div class="nm" style="white-space:normal;line-height:1.45">' +
        '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        (a.u ? '<a href="' + S.esc(a.u) + '" target="_blank" rel="noopener" class="tlink">' + S.esc(a.t) + '</a>'
          : S.esc(a.t)) + '</div>' +
        '<div style="font-size:11px;color:#8a94a6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        S.esc(a.m || host(a.u) || '—') + ' · 引用 ' + (a.n || 0) + ' 次 · ' +
        S.esc((a.cats || []).slice(0, 2).join('/')) + '</div></div>' +
        '<div class="val" style="flex:0 0 58px"><b>' + a.tasks + '</b> 项目</div>' +
        '</div>';
    }).join('');

    /* 资产库表 */
    paintArts();

    /* 品类表 */
    document.getElementById('catTbl').innerHTML = '<table><thead><tr>' +
      '<th>品类</th><th class="num">项目数</th><th class="num">引用文章</th><th class="num">媒体数</th>' +
      '<th class="num">官媒占比</th><th class="num">集中度 HHI</th><th style="width:120px">信源偏向</th></tr></thead><tbody>' +
      cats.slice(0, 24).map(function (c) {
        var off = c.off;
        var bias = off == null ? '<span class="tag grey">—</span>' :
          off >= 0.5 ? '<span class="tag green">权威型</span>' :
            off >= 0.35 ? '<span class="tag blue">混合型</span>' : '<span class="tag amber">UGC 型</span>';
        return '<tr><td><b>' + S.esc(c.n) + '</b></td>' +
          '<td class="num">' + c.tasks + '</td><td class="num">' + c.arts + '</td>' +
          '<td class="num">' + c.media + '</td>' +
          '<td class="num" style="font-weight:600;color:' + (off >= 0.5 ? '#0f9d58' : off >= 0.35 ? '#2b6cf0' : '#a9660a') + '">' + pct(off) + '</td>' +
          '<td class="num" style="color:#8a94a6">' + (c.hhi == null ? '—' : c.hhi.toFixed(4)) + '</td>' +
          '<td>' + bias + '</td></tr>';
      }).join('') + '</tbody></table>';

    /* 搜索 */
    var input = document.getElementById('artQ');
    var timer;
    input.oninput = function () {
      clearTimeout(timer);
      var v = this.value;
      timer = setTimeout(function () { state.q = v; state.page = 1; paintArts(); }, 220);
    };
    box.querySelectorAll('#scopeSeg button').forEach(function (b) {
      b.onclick = function () {
        state.sscope = +b.dataset.s;
        state.page = 1;
        box.querySelectorAll('#scopeSeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        paintArts();
      };
    });
  }

  function paintArts() {
    var C = S.citeAll();
    var arts = C.arts || [];
    var q = state.q.trim().toLowerCase();
    var list = arts;
    if (state.sscope) {
      var bit = state.sscope;
      list = list.filter(function (a) { return ((a.s || 3) & bit) === bit; });
    }
    if (q) {
      list = list.filter(function (a) {
        return (a.t || '').toLowerCase().indexOf(q) >= 0 || (a.m || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    var size = 15;
    var pages = Math.max(1, Math.ceil(list.length / size));
    if (state.page > pages) state.page = pages;
    var page = list.slice((state.page - 1) * size, state.page * size);

    var box = document.getElementById('artTbl');
    if (!box) return;
    box.innerHTML = '<table><thead><tr>' +
      '<th class="num" style="width:42px">#</th><th>标题</th><th>媒体</th>' +
      '<th class="num">引用</th><th class="num">覆盖</th><th>口径</th><th>涉及品类</th></tr></thead><tbody>' +
      page.map(function (a, i) {
        var n = (state.page - 1) * size + i + 1;
        var sc = (a.s || 3) === 3 ? '<span class="tag green">双口径</span>' :
          (a.s === 1 ? '<span class="tag blue">行业</span>' : '<span class="tag grey">品牌</span>');
        return '<tr><td class="num" style="color:#9aa5b8">' + n + '</td>' +
          '<td style="max-width:400px">' +
          (a.u ? '<a href="' + S.esc(a.u) + '" target="_blank" rel="noopener" class="tlink" title="' + S.esc(a.t) + '">' +
            S.esc(clip(a.t, 58)) + '</a>' : S.esc(clip(a.t, 58))) +
          '<div style="font-size:11px;color:#a9b5c8">' + S.esc(host(a.u) || '') + '</div></td>' +
          '<td><span class="tag grey">' + S.esc(a.m || '—') + '</span></td>' +
          '<td class="num"><b>' + (a.n || 0) + '</b></td>' +
          '<td class="num">' + a.tasks + '</td>' +
          '<td>' + sc + '</td>' +
          '<td style="font-size:11.5px;color:#5c6675">' + S.esc((a.cats || []).join('、')) + '</td></tr>';
      }).join('') + '</tbody></table>';

    var pg = S.pager(list.length, state.page, size, function (p) {
      state.page = p; paintArts();
    });
    var pbox = document.getElementById('artPager');
    pbox.innerHTML = pg.html;
    pg.bind(pbox);
  }

  /* ---------------- 单品牌视图 ---------------- */
  function paintBrand(box, C, t) {
    var rec = C.tasks[state.taskId];
    if (!rec) {
      box.innerHTML = S.empty('该项目暂无引用明细', '原站未返回该项目的引用内容数据。');
      return;
    }
    if (S.dateActive(state.date) && !S.inRange(t, state.date.f, state.date.t)) {
      box.innerHTML = '<div class="card">' + S.empty('该项目在所选时间范围内没有引用数据',
        '「' + S.esc(t.brand) + '」的监测窗口为 ' + S.rangeText(t.s, t.e) +
        '，与当前所选时间（' + S.rangeMeta(state.date) + '）没有交集。') +
        '<div style="margin-top:10px"><button class="btn sm" id="clrDate2">改回全部时间</button></div></div>';
      var b2 = document.getElementById('clrDate2');
      if (b2) b2.onclick = function () {
        state.date = { p: 'all', f: '', t: '' };
        App.go('#/cite?task=' + state.taskId + '&r=' + Date.now());
      };
      return;
    }
    var scope = state.scope;           // '1' 行业 / '2' 品牌
    var cur = rec['t' + scope] || rec.t2 || rec.t1 || {};
    var other = rec['t' + (scope === '2' ? '1' : '2')] || null;
    var arts = cur.arts || [];
    var media = cur.media || [];
    var lvl = cur.lvl || [];
    var off = (lvl.filter(function (x) { return x.n === '官网/百科/官媒'; })[0] || {}).p;
    var ugc = (lvl.filter(function (x) { return x.n === '社区/自媒体/门户'; })[0] || {}).p;

    var catPeers = (C.cats || []).filter(function (c) { return c.n === rec.c; })[0] || {};
    var mediaSum = media.reduce(function (a, b) { return a + (b.p || 0); }, 0);

    var kpis =
      '<div class="kpis">' +
      S.kpi({ label: '引用文章', value: (cur.n || arts.length).toLocaleString(), unit: ' 篇',
        sub: '该项目被 AI 采信的文章总数（榜内列 TOP ' + arts.length + '）' }) +
      S.kpi({ label: '引用媒体', value: media.length, unit: ' 个', sub: '为品牌提供背书/参考的站点' }) +
      S.kpi({ label: '官媒/百科', value: pct(off), color: off >= 0.5 ? '#0f9d58' : '#e8901a',
        sub: '品类均值 ' + pct(catPeers.off) }) +
      S.kpi({ label: '社区/自媒体', value: pct(ugc), sub: '可改写、可投放的部分' }) +
      S.kpi({ label: 'TOP3 媒体占比', value: pct(media.slice(0, 3).reduce(function (a, b) { return a + (b.p || 0); }, 0)),
        sub: '信源集中度' }) +
      S.kpi({ label: '监测区间', value: (rec.r || []).join(' ~ ').replace(/-/g, '/').slice(5), sub: '引用明细统计窗口' }) +
      '</div>';

    var tabs = '<div class="tabs" style="margin-top:16px">' +
      '<div class="tab' + (scope === '2' ? ' on' : '') + '" data-s="2">品牌口径 · 提到本品时</div>' +
      '<div class="tab' + (scope === '1' ? ' on' : '') + '" data-s="1">行业口径 · 回答品类问题时</div>' +
      '</div>';

    var lvHtml = lvl.length ? lvl.map(function (x, i) {
      var col = ['#2b6cf0', '#e8901a', '#9aa5b8'][i] || '#9aa5b8';
      return '<div class="stat-line"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
        col + ';margin-right:6px"></i>' + S.esc(x.n) + '</span><b>' + pct(x.p) + '</b></div>';
    }).join('') : '<div class="hint">该口径没有返回站点分类数据。</div>';

    var detHtml = (cur.det || []).map(function (d) {
      return '<div style="margin-top:10px"><div style="font-size:12px;color:#5c6675;font-weight:600;margin-bottom:5px">' +
        S.esc(d.n) + '</div>' +
        '<div class="taglist" style="margin:0">' + (d.tops || []).map(function (x) {
          return '<span class="chip">' + S.esc(x.n) + ' <b style="color:#2b6cf0">' + pct(x.p) + '</b></span>';
        }).join('') + '</div></div>';
    }).join('');

    var artRows = arts.length ? arts.map(function (a, i) {
      return '<tr><td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
        '<td style="max-width:400px">' +
        (a.u ? '<a href="' + S.esc(a.u) + '" target="_blank" rel="noopener" class="tlink" title="' + S.esc(a.t) + '">' +
          S.esc(clip(a.t, 58)) + '</a>' : S.esc(clip(a.t, 58))) +
        '<div style="font-size:11px;color:#a9b5c8">' + S.esc(host(a.u)) + '</div></td>' +
        '<td><span class="tag grey">' + S.esc(a.m || '—') + '</span></td>' +
        '<td class="num"><b>' + (a.n || 0) + '</b></td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:#9aa5b8;padding:26px">该口径下没有取回引用内容</td></tr>';

    box.innerHTML = '<div class="fade">' + kpis + tabs +
      '<div class="grid g2">' +
      '<div class="card"><div class="card-head"><div><h3>站点分类与头部平台</h3>' +
      '<p>' + (scope === '2' ? 'AI 提到本品时参考的站点结构' : 'AI 回答品类问题时参考的站点结构') + '</p></div></div>' +
      lvHtml + detHtml + '</div>' +

      '<div class="card"><div class="card-head"><div><h3>媒体贡献</h3>' +
      '<p>合计 ' + pct(mediaSum) + '，前 12 个平台如下</p></div></div>' +
      '<div id="bMedia"></div></div></div>' +

      '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 8px;margin:0"><div><h3>引用内容 TOP ' + arts.length + '</h3>' +
      '<p>按 AI 实际采纳次数排序，点击标题可跳转原文</p></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr>' +
      '<th class="num" style="width:44px">#</th><th>标题</th><th>媒体</th><th class="num">引用次数</th>' +
      '</tr></thead><tbody>' + artRows + '</tbody></table></div></div>' +

      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>分析结论</h3>' +
      '<p>与同品类基准对比后由规则引擎生成</p></div></div>' +
      '<div class="callout">' + conclBrand(rec, cur, catPeers, scope).map(function (c) {
        return '<div style="margin-bottom:6px">· ' + c + '</div>';
      }).join('') + '</div>' +
      (other ? '<div class="notice" style="margin-top:12px"><div><b>双口径对比</b>：' +
        cmpScope(rec) + '</div></div>' : '') +
      '</div></div>';

    Chart.bars(document.getElementById('bMedia'),
      media.slice(0, 12).map(function (x) { return { label: x.n, value: (x.p || 0) * 100 }; }),
      { fmt: function (v) { return v.toFixed(1) + '%'; } });

    box.querySelectorAll('.tab').forEach(function (el) {
      el.onclick = function () {
        state.scope = el.dataset.s;
        paintBrand(box, C, t);
      };
    });
  }

  function cmpScope(rec) {
    var a = rec.t1 || {}, b = rec.t2 || {};
    var fa = function (x) {
      return ((x.lvl || []).filter(function (y) { return y.n === '官网/百科/官媒'; })[0] || {}).p;
    };
    var o1 = fa(a), o2 = fa(b);
    var m1 = (a.media || [])[0] || {}, m2 = (b.media || [])[0] || {};
    if (o1 == null || o2 == null) return '两个口径的站点分类数据不完整，无法对比。';
    var diff = (o2 - o1) * 100;
    return '行业口径官媒占比 <b>' + pct(o1) + '</b>，品牌口径 <b>' + pct(o2) + '</b>，' +
      (Math.abs(diff) < 2 ? '两者几乎一致，说明品牌被提及时沿用了品类问题里的同一批信源。'
        : diff > 0 ? '品牌口径高 <b>' + diff.toFixed(1) + 'pp</b>，说明提到本品时 AI 更依赖品牌官方/权威渠道。'
          : '品牌口径低 <b>' + Math.abs(diff).toFixed(1) + 'pp</b>，说明提到本品时 AI 更多转向测评、社区与电商页面。') +
      ' 首位媒体也由 <b>' + S.esc(m1.n || '—') + '</b>（' + pct(m1.p) + '）变为 <b>' + S.esc(m2.n || '—') + '</b>（' + pct(m2.p) + '）。';
  }

  /* ---------------- 结论 ---------------- */
  function conclGlobal(C, A) {
    var m = C.meta, out = [];
    var lv = A ? A.lv : (m.levels || []);
    var official = (lv.filter(function (x) { return x.n === '官网/百科/官媒'; })[0] || {}).p || 0;
    var ugc = (lv.filter(function (x) { return x.n === '社区/自媒体/门户'; })[0] || {}).p || 0;
    var media = C.media || [];
    var arts = C.arts || [];
    var cats = C.cats || [];

    out.push(A
      ? '当前筛选范围共 <b>' + A.tasks + '</b> 个项目，引用条目合计 <b>' + A.cs.toLocaleString() +
        '</b> 次、引用文章合计 <b>' + A.arts.toLocaleString() + '</b> 篇（项目口径未去重）、涉及 <b>' +
        A.media.length + '</b> 个媒体平台，平均每个项目被采信 <b>' + A.avgArt.toFixed(1) + '</b> 篇。'
      : '本次共解析 <b>' + (m.tasks || 0) + '</b> 个项目的引用明细，累计 <b>' +
        (m.citeTotal || 0).toLocaleString() + '</b> 次采纳、去重后 <b>' + (m.articles || 0) +
        '</b> 篇内容、<b>' + (m.media || 0) + '</b> 个媒体平台，平均每个项目被采信 <b>' +
        (m.avgArt || 0).toFixed(1) + '</b> 篇。');

    out.push('信源结构上，社区/自媒体/门户占 <b>' + pct(ugc) + '</b>，官网/百科/官媒占 <b>' + pct(official) + '</b>。' +
      (ugc > official
        ? 'UGC 已经超过权威信源，意味着 AI 对该批品类的判断更容易被测评、种草、问答类内容改写，内容投放的边际收益更高。'
        : '权威信源仍是主流，说明 AI 更看重可核验的信息，内容建设应优先争取官媒、百科与品牌官网的收录。'));

    out.push(A
      ? '所选范围内 TOP10 媒体平均贡献 <b>' + pct(A.top10) + '</b>，' +
        (A.top10 >= 0.6 ? '信源相对集中，头部平台的收录情况会直接决定 AI 的表述，应优先攻下排名前 10 的媒体。'
          : '信源较分散，长尾站点合计贡献 <b>' + pct(1 - A.top10) + '</b>，铺量比押注单一媒体更有效。') +
        '（HHI 需全库口径，不随筛选变化。）'
      : '媒体集中度 HHI 为 <b>' + (m.hhi == null ? '—' : m.hhi.toFixed(4)) + '</b>，TOP10 媒体占 <b>' +
        pct(m.top10) + '</b>。' +
        (m.hhi != null && m.hhi < 0.1
          ? '信源高度分散，没有任何平台能垄断 AI 的答案，长尾站点合计贡献了 ' + pct(1 - (m.top10 || 0)) + '，铺量比押注单一媒体更有效。'
          : '信源相对集中，头部平台的收录情况会直接决定 AI 的表述，应优先攻下排名前 10 的媒体。'));

    if (media.length) {
      var top1 = media[0];
      out.push(A
        ? '单个平台中，<b>' + S.esc(top1.n) + '</b> 的平均贡献率最高（<b>' + pct(top1.p) +
          '</b>），进入了 <b>' + top1.k + ' / ' + A.tasks + '</b> 个项目的媒体榜，是当前最稳定的信源。'
        : '单个平台中，<b>' + S.esc(top1.n) + '</b> 贡献了 <b>' + pct(top1.p) +
          '</b> 的引用、覆盖 <b>' + top1.tasks + '</b> 个项目，是当前最稳定的信源。');
    }

    if (arts.length) {
      var a0 = arts[0];
      out.push('跨项目复用最多的是《' + S.esc(clip(a0.t, 30)) + '》（' + S.esc(a0.m || '') + '），' +
        '出现在 <b>' + a0.tasks + '</b> 个项目的内容榜里，属于该批品类的「标准参考物」——' +
        '这类内容一旦被竞品占据，会在多个品牌的答案里同时生效。');
    }

    if (cats.length) {
      var maxOff = cats.slice().sort(function (a, b) { return (b.off || 0) - (a.off || 0); })[0];
      var minOff = cats.slice().sort(function (a, b) { return (a.off || 0) - (b.off || 0); })[0];
      if (maxOff && minOff && maxOff.n !== minOff.n) {
        out.push('品类差异明显：<b>' + S.esc(maxOff.n) + '</b> 的官媒占比达 <b>' + pct(maxOff.off) +
          '</b>，而 <b>' + S.esc(minOff.n) + '</b> 仅 <b>' + pct(minOff.off) +
          '</b>。前者必须靠权威背书，后者可以靠内容铺量取胜。');
      }
    }
    return out;
  }

  function conclBrand(rec, cur, catPeers, scope) {
    var out = [];
    var arts = cur.arts || [];
    var media = cur.media || [];
    var lvl = cur.lvl || [];
    var off = (lvl.filter(function (x) { return x.n === '官网/百科/官媒'; })[0] || {}).p;
    var ugc = (lvl.filter(function (x) { return x.n === '社区/自媒体/门户'; })[0] || {}).p;
    var top3 = media.slice(0, 3).reduce(function (a, b) { return a + (b.p || 0); }, 0);

    out.push('「' + S.esc(rec.b) + '」在' + (scope === '2' ? '品牌口径' : '行业口径') + '下共取回 <b>' +
      arts.length + '</b> 篇引用内容、<b>' + media.length + '</b> 个媒体平台，' +
      '前 3 个平台合计占 <b>' + pct(top3) + '</b>。');

    if (off != null) {
      var cOff = catPeers.off;
      out.push('官媒/百科占比 <b>' + pct(off) + '</b>' +
        (cOff != null ? '，同品类均值 <b>' + pct(cOff) + '</b>，' +
          (off - cOff > 0.03 ? '高出 <b>' + ((off - cOff) * 100).toFixed(1) + 'pp</b>，权威背书强于同类品牌。'
            : off - cOff < -0.03 ? '低于均值 <b>' + ((cOff - off) * 100).toFixed(1) + 'pp</b>，信源更偏 UGC，权威背书是短板。'
              : '与品类均值基本持平。') : '（该品类样本不足，无基准）。'));
    }
    if (ugc != null && ugc >= 0.5) {
      out.push('社区/自媒体占 <b>' + pct(ugc) + '</b>，说明 AI 对本品的描述大量来自测评与种草内容，' +
        '这类信源可被内容运营直接影响，但也意味着表述不稳定、易被竞品对比稿带偏。');
    }
    if (media.length) {
      var m0 = media[0];
      out.push('贡献最高的信源是 <b>' + S.esc(m0.n) + '</b>（' + pct(m0.p) + '），' +
        (m0.p > 0.2 ? '占比超过两成，属于必须长期维护的核心阵地。' : '份额不高，信源较为分散。'));
    }
    if (arts.length) {
      var a0 = arts[0];
      out.push('被采纳最多的是《' + S.esc(clip(a0.t, 28)) + '》（' + S.esc(a0.m || '') + '，引用 <b>' +
        (a0.n || 0) + '</b> 次）。' + (a0.n >= 10 ? '该内容已是 AI 回答本品时的默认参考，需确认其表述是否对品牌有利。'
        : '单篇采纳次数有限，尚未形成固定参考物。'));
    }
    return out;
  }

  window.ViewCite = { render: render };
})();
