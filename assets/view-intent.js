/* view-intent.js — 意图分析 */
(function () {
  'use strict';

  var DIMS = ['品类维度', '品牌维度', '场景维度'];
  var SCENES = ['功能/效果', '价格预算', '使用场景/条件', '人群身份', '风格/口碑'];

  var state = { taskId: null, filter: null, plats: [] };

  /* 按已选平台过滤后的平台明细 */
  function pArr(q) {
    return (q.p || []).filter(function (p) {
      return !state.plats.length || state.plats.indexOf(p.c) >= 0;
    });
  }

  function avgVis(q) {
    var vs = pArr(q).map(function (p) { return p.vis || 0; });
    return vs.length ? vs.reduce(function (a, b) { return a + b; }, 0) / vs.length : 0;
  }

  function sceneWeight(name) {
    var sc = S.meta.scenes || [];
    var total = sc.reduce(function (a, b) { return a + b.n; }, 0) || 1;
    var hit = sc.filter(function (s) { return s.name === name; })[0];
    return hit ? (hit.n / total) / 0.25 : 0.4; /* 0.25 为均匀分布基准 */
  }

  function render(root, params) {
    var brands = null;
    var tid = params.get('task') ? +params.get('task') : null;
    var bn = params.get('brand');
    if (!tid && bn) {
      var hit = S.brandOptions().filter(function (b) { return b.brand === bn; })[0];
      if (hit) tid = hit.id;
    }
    if (!tid) tid = (S.brandOptions()[0] || {}).id;
    state.taskId = tid;

    var t = S.task(tid);
    if (!t) { root.innerHTML = S.empty('未找到品牌', '请从左侧重新选择'); return; }
    brands = S.brandList(tid);

    root.innerHTML =
      '<div class="page-head fade"><div><h1>意图分析</h1>' +
      '<p>把品牌的监控问题还原成意图地图：哪些意图已被 AI 记住、哪些完全空白、空白里哪条最值得先做。</p></div>' +
      '<div class="head-actions" id="intHead">' +
      '<button class="btn" id="toInsight">查看品牌体检</button>' +
      '</div></div>' +
      '<div id="intentBody"><div class="loading"><div class="spin"></div>正在加载意图明细…</div></div>';

    var bf = S.oneFilter({
      icon: 'target', value: tid, all: '选择品牌', ph: '搜索品牌 / 品类…',
      options: brands.map(function (b) { return { v: b.id, l: b.brand, s: b.cat }; })
    }, function (v) { if (v) App.go('#/intent?task=' + v); });
    document.getElementById('intHead').insertAdjacentHTML('afterbegin', bf.html);
    bf.bind(root);
    document.getElementById('toInsight').onclick = function () {
      App.go('#/insight?task=' + tid);
    };

    S.loadDetail().then(function () {
      var d = S.detail(tid);
      if (!d) {
        document.getElementById('intentBody').innerHTML = S.empty('该项目暂无意图明细', '原站未返回问题级监测数据，无法做意图拆解。');
        return;
      }
      paint(document.getElementById('intentBody'), t, d);
    }).catch(function () {
      document.getElementById('intentBody').innerHTML = S.empty('明细数据加载失败', '请通过本地 HTTP 服务打开本页（python3 -m http.server）。');
    });
  }

  function paint(box, t, d) {
    var qs = d.questions || [];
    if (!qs.length) {
      box.innerHTML = S.empty('暂无意图数据', '该项目没有采集到监控问题明细。');
      return;
    }

    /* ---------- 矩阵 ---------- */
    var usedDims = DIMS.filter(function (x) { return qs.some(function (q) { return q.dim === x; }); });
    if (qs.some(function (q) { return !q.dim || DIMS.indexOf(q.dim) < 0; })) usedDims.push('其他维度');
    if (!usedDims.length) usedDims = ['未标注'];
    var usedScenes = SCENES.filter(function (x) { return qs.some(function (q) { return q.scene === x; }); });
    if (qs.some(function (q) { return !q.scene || SCENES.indexOf(q.scene) < 0; })) usedScenes.push('未标注场景');
    if (!usedScenes.length) usedScenes = ['未标注'];

    var dimOf = function (q) {
      return (q.dim && DIMS.indexOf(q.dim) >= 0) ? q.dim : '其他维度';
    };
    var sceneOf = function (q) {
      return (q.scene && SCENES.indexOf(q.scene) >= 0) ? q.scene : '未标注场景';
    };

    var cells = {};
    var maxCnt = 1;
    usedDims.forEach(function (dm) {
      usedScenes.forEach(function (sc) {
        var arr = qs.filter(function (q) { return dimOf(q) === dm && sceneOf(q) === sc; });
        var avg = arr.length ? arr.reduce(function (a, q) { return a + avgVis(q); }, 0) / arr.length : null;
        var hit = arr.length ? arr.filter(function (q) { return avgVis(q) > 0; }).length / arr.length : null;
        cells[dm + '|' + sc] = { n: arr.length, avg: avg, hit: hit };
        if (arr.length > maxCnt) maxCnt = arr.length;
      });
    });

    var mhtml = '<div class="matrix" style="grid-template-columns:76px repeat(' + usedScenes.length + ',minmax(0,1fr))">';
    mhtml += '<div></div>';
    usedScenes.forEach(function (sc) { mhtml += '<div class="mx-h">' + S.esc(sc.replace('场景', '')) + '</div>'; });
    usedDims.forEach(function (dm) {
      mhtml += '<div class="mx-rh">' + S.esc(dm.replace('维度', '')) + '</div>';
      usedScenes.forEach(function (sc) {
        var c = cells[dm + '|' + sc];
        if (!c.n) {
          mhtml += '<div class="mcell zero" data-dm="' + dm + '" data-sc="' + sc + '"><b>—</b><span>无意图</span></div>';
          return;
        }
        var tv = c.avg == null ? 0 : Math.min(1, c.avg / 0.6);
        var al = 0.07 + tv * 0.8;
        var fc = tv > 0.52 ? '#fff' : '#1f2329';
        mhtml += '<div class="mcell" data-dm="' + dm + '" data-sc="' + sc + '" ' +
          'style="background:rgba(43,108,240,' + al.toFixed(2) + ');color:' + fc + '">' +
          '<b>' + c.n + '</b><span>' + (c.avg == null ? '—' : (c.avg * 100).toFixed(1) + '%') +
          ' · 命中 ' + (c.hit * 100).toFixed(0) + '%</span></div>';
      });
    });
    mhtml += '</div>';

    var legend = '<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#8a94a6;margin-top:10px">' +
      '低 <span style="width:64px;height:6px;border-radius:4px;background:linear-gradient(90deg,rgba(43,108,240,.07),rgba(43,108,240,.87))"></span> 高' +
      '<span style="margin-left:auto">单元格 = 意图条数 · 平均可见度 · 命中率</span></div>';

    /* ---------- 机会 ---------- */
    var opps = qs.map(function (q) {
      var a = avgVis(q);
      var weight = sceneWeight(q.scene);
      var pn = pArr(q).length;
      return {
        q: q.q, dim: q.dim, scene: q.scene, vis: a, hit: a > 0,
        plats: pn, score: pn ? (1 - a) * pn * weight : 0, hot: q.hot,
        spread: spreadOf(q)
      };
    }).sort(function (a, b) { return b.score - a.score; });

    var realOpps = opps.filter(function (o) { return o.score > 0.005; });
    var maxScore = realOpps[0] ? realOpps[0].score : 1;
    var oppHtml = realOpps.length ? realOpps.slice(0, 8).map(function (o, i) {
      return '<div class="rankrow">' +
        '<div class="no' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</div>' +
        '<div class="nm" title="' + S.esc(o.q) + '">' + S.esc(o.q) +
        '<em>' + S.esc((o.dim || '').replace('维度', '')) + '·' + S.esc(o.scene || '—') + '</em></div>' +
        '<div class="track"><i style="width:' + Math.max(6, o.score / maxScore * 100).toFixed(0) + '%;background:' +
        (o.hit ? '#e8901a' : '#e8478b') + '"></i></div>' +
        '<div class="val" style="font-weight:700;color:' + (o.hit ? '#a9660a' : '#c22e6d') + '">' +
        o.score.toFixed(2) + '</div>' +
        '</div>';
    }).join('') : '<div class="empty" style="padding:26px 8px"><b>没有明显缺口</b>' +
      '该品牌的全部意图都已在至少一个平台获得露出，机会分均接近 0，重点应转向提升首位提及与排名。</div>';

    var oppNote = '<div class="hint" style="margin-top:8px">机会分 = (1 − 平均可见度) × 覆盖平台数 × 场景权重。' +
      '分数越高代表「需求存在但品牌完全没被提到」，优先级越高。</div>';

    /* ---------- 平台分歧 ---------- */
    var divs = opps.filter(function (o) { return o.spread && o.spread.gap >= 0.3; })
      .sort(function (a, b) { return b.spread.gap - a.spread.gap; }).slice(0, 5);

    var divHtml = divs.length ? divs.map(function (o) {
      return '<div class="quote-card" style="margin-bottom:8px">' +
        '<div class="qh">' + S.tag('极差 ' + (o.spread.gap * 100).toFixed(0) + 'pp', 'amber') +
        '<b style="font-weight:600;font-size:12.5px">' + S.esc(o.spread.hi.c) + ' ' + (o.spread.hi.vis * 100).toFixed(0) + '%' +
        ' <span style="color:#b6bfd0">vs</span> ' + S.esc(o.spread.lo.c) + ' ' + (o.spread.lo.vis * 100).toFixed(0) + '%</b></div>' +
        '<div class="qt">' + S.esc(o.q) + '</div></div>';
    }).join('') : '<div class="empty" style="padding:22px 8px">各平台对该品牌的判断基本一致，未发现极差 ≥ 30pp 的意图。</div>';

    /* ---------- 表格 ---------- */
    var filtered = qs;
    if (state.filter) {
      filtered = qs.filter(function (q) {
        return dimOf(q) === state.filter.dm && sceneOf(q) === state.filter.sc;
      });
    }

    var platsAll = S.allPlatforms().filter(function (p) {
      return qs.some(function (q) { return q.p.some(function (x) { return x.c === p; }); });
    });
    var plats = state.plats.length
      ? platsAll.filter(function (p) { return state.plats.indexOf(p) >= 0; })
      : platsAll;
    if (!plats.length) { plats = platsAll; state.plats = []; }

    var trs = filtered.map(function (q, i) {
      var pmap = {};
      pArr(q).forEach(function (p) { pmap[p.c] = p; });
      var a = avgVis(q);
      var lvTxt = a > 0 ? '<span class="tag green">命中</span>' : '<span class="tag grey">空白</span>';
      return '<tr>' +
        '<td class="num" style="color:#9aa5b8">' + (i + 1) + '</td>' +
        '<td style="max-width:330px">' + S.esc(q.q) + (q.hot ? ' <span class="tag pink" style="height:17px;font-size:10px">热门</span>' : '') + '</td>' +
        '<td>' + S.tag((q.dim || '—').replace('维度', ''), 'blue') + '</td>' +
        '<td style="color:#5c6675">' + S.esc(q.scene || '—') + '</td>' +
        plats.map(function (p) {
          var x = pmap[p];
          return '<td class="num" style="' + (x && x.vis > 0 ? 'color:#1f2329;font-weight:600' : 'color:#c3ccdb') + '">' +
            (x ? (x.vis * 100).toFixed(1) + '%' : '—') + '</td>';
        }).join('') +
        '<td class="num"><b>' + (a * 100).toFixed(1) + '%</b></td>' +
        '<td>' + lvTxt + '</td>' +
        '</tr>';
    }).join('');

    /* ---------- 结论 ---------- */
    var blankN = qs.filter(function (q) { return avgVis(q) === 0; }).length;
    var blankRate = blankN / qs.length;
    var dimCnt = {};
    qs.forEach(function (q) { dimCnt[q.dim] = (dimCnt[q.dim] || 0) + 1; });
    var mainDim = Object.keys(dimCnt).sort(function (a, b) { return dimCnt[b] - dimCnt[a]; })[0] || '—';
    var avgAll = qs.reduce(function (a, q) { return a + avgVis(q); }, 0) / qs.length;

    var concl = [];
    concl.push('「' + t.brand + '」共配置 <b>' + qs.length + '</b> 条监控意图，' +
      '平均可见度 <b>' + (avgAll * 100).toFixed(2) + '%</b>，完全空白 <b>' + blankN + '</b> 条（' +
      (blankRate * 100).toFixed(0) + '%）。' +
      (blankRate >= 0.6 ? '意图覆盖严重不足，AI 基本没有记住这个品牌。' :
        blankRate >= 0.3 ? '存在明显内容缺口，约三分之一意图无法被唤醒。' :
          '多数意图已有露出，重点应转向首位提及与排名提升。'));
    concl.push('意图结构以 <b>' + mainDim.replace('维度', '') + '</b> 为主' +
      (mainDim === '场景维度'
        ? '，说明用户在该品类下以场景化决策为主，场景内容优先级高于品牌词本身。'
        : '，说明该品类仍以品类词为决策入口，品牌词与场景词的补充空间有限。'));
    if (divs.length) {
      var worst = divs[0].spread;
      concl.push('平台间最大分歧出现在该意图上：<b>' + S.esc(worst.hi.c) + '</b> 给出 ' +
        (worst.hi.vis * 100).toFixed(0) + '%，而 <b>' + S.esc(worst.lo.c) + '</b> 仅为 ' +
        (worst.lo.vis * 100).toFixed(0) + '%，说明不同模型的信息源差异明显，单一平台的结论不足以代表整体认知。');
    } else {
      concl.push('各平台对该品牌的判断不存在 30pp 以上的极差，跨模型认知相对统一。');
    }
    if (realOpps.length) {
      concl.push('优先级最高的是「' + S.esc(realOpps[0].q) + '」（机会分 ' + realOpps[0].score.toFixed(2) +
        '），该意图平均可见度仅 ' + (realOpps[0].vis * 100).toFixed(0) + '%，且属于' +
        S.esc(realOpps[0].scene || '核心') + '场景，建议优先补齐内容。');
    } else {
      concl.push('全部意图均已有露出，机会分接近 0，当前不存在「需求存在但品牌完全没被提到」的空白意图。');
    }

    var pf = S.filters([{
      k: 'plat', t: 'multi', icon: 'module', value: state.plats, all: '全部平台',
      options: platsAll.map(function (p) { return { v: p, l: p }; }), ph: '搜索平台…'
    }], { bare: true });

    box.innerHTML =
      (platsAll.length > 1 ? '<div class="filterbar">' + pf.html +
        '<span class="fb-meta">' + (state.plats.length ? '仅统计 ' + plats.join(' / ') : '统计全部 ' + platsAll.length + ' 个平台') +
        '；均值、命中与机会分随平台选择重算</span></div>' : '') +
      '<div class="grid g2 fade">' +
      '<div class="card"><div class="card-head"><div><h3>意图矩阵</h3>' +
      '<p>行 = 意图维度，列 = 场景标签，颜色越深代表该格平均可见度越高</p></div>' +
      '<button class="btn sm ghost" id="clrF">重置筛选</button></div>' +
      mhtml + legend + '</div>' +

      '<div class="card"><div class="card-head"><div><h3>意图机会榜</h3>' +
      '<p>按「有需求但没被提到」的优先级排序</p></div></div>' +
      oppHtml + oppNote + '</div>' +
      '</div>' +

      '<div class="card" style="margin-top:14px"><div class="card-head"><div><h3>平台认知分歧</h3>' +
      '<p>同一条意图在各平台的可见度极差，≥ 30pp 判定为分歧</p></div></div>' +
      divHtml + '</div>' +

      '<div class="card" style="margin-top:14px;padding:0;overflow:hidden">' +
      '<div class="card-head" style="padding:16px 18px 10px;margin:0"><div><h3>意图清单</h3>' +
      '<p id="tblHint">共 ' + filtered.length + ' 条' + (state.filter ? '（已筛选：' + state.filter.dm.replace('维度', '') + ' · ' + state.filter.sc + '）' : '') +
      '</p></div></div>' +
      '<div class="tbl-scroll"><table><thead><tr>' +
      '<th class="num" style="width:46px">#</th><th>问题内容</th><th>意图维度</th><th>场景标签</th>' +
      plats.map(function (p) { return '<th class="num">' + S.esc(p) + '</th>'; }).join('') +
      '<th class="num">均值</th><th>状态</th></tr></thead><tbody>' + trs + '</tbody></table></div>' +
      '</div>' +

      '<div class="card" style="margin-top:14px">' +
      '<div class="card-head"><div><h3>分析结论</h3><p>以下结论由规则引擎基于本题数据自动生成，不含主观判断</p></div></div>' +
      '<div class="callout">' + concl.map(function (c) { return '<div style="margin-bottom:6px">· ' + c + '</div>'; }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px"><div><b>口径说明</b>：意图可见度为「问题 × 平台」矩阵中该问题在全部平台的平均值；' +
      '场景权重取全库该场景意图占比相对均匀分布的倍数，用于修正不同场景的竞争密度差异。</div></div>' +
      '</div>';

    /* ---------- 交互 ---------- */
    if (platsAll.length > 1) {
      pf.bind(box, function (k, v) {
        state.plats = v || [];
        paint(box, t, d);
      });
    }
    box.querySelectorAll('.mcell').forEach(function (c) {
      c.onclick = function () {
        var dm = c.dataset.dm, sc = c.dataset.sc;
        if (state.filter && state.filter.dm === dm && state.filter.sc === sc) state.filter = null;
        else state.filter = { dm: dm, sc: sc };
        App.go('#/intent?task=' + t.id + (state.filter ? '&dm=' + encodeURIComponent(dm) + '&sc=' + encodeURIComponent(sc) : ''));
      };
    });
    var clr = box.querySelector('#clrF');
    if (clr) clr.onclick = function () { state.filter = null; App.go('#/intent?task=' + t.id); };
  }

  function spreadOf(q) {
    var arr = pArr(q).filter(function (p) { return p.vis != null; });
    if (arr.length < 2) return null;
    var hi = arr[0], lo = arr[0];
    arr.forEach(function (p) { if (p.vis > hi.vis) hi = p; if (p.vis < lo.vis) lo = p; });
    return { hi: hi, lo: lo, gap: hi.vis - lo.vis };
  }

  function setFilter(params) {
    var dm = params.get('dm'), sc = params.get('sc');
    state.filter = (dm && sc) ? { dm: dm, sc: sc } : null;
  }

  window.ViewIntent = {
    render: function (root, params) { setFilter(params); render(root, params); }
  };
})();
