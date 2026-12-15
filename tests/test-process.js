/* tests/test-process.js — AG.process（分析过程引擎）回归测试
 *
 * 运行：node tests/test-process.js [实时取数 JSON 文件，可选]
 *   可选参数传入 /api/collect 返回的 JSON（{ok,data} 或 data 本体），会额外做 706 实测断言。
 *
 * 覆盖：
 *  1) 全量 288 个站内快照任务：8 步结构完整、判断非空、退化步骤有 miss 标记、文本无 NaN/undefined、证据编号全部可解析、表格列数对齐；
 *  2) 代表性快照：无趋势 / 无竞品味次 / 无信源 / 单题单平台 / 不可见品牌 / 空项目；
 *  3) target 目标线可配置；AG.markdown 导出包含分析过程；AG.validate 对引用过程结论的文本放行；
 *  4) 可选：实时取数（706）与周报对齐的关键数值。
 */
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');
var ctx = { console: console };
ctx.window = ctx;
vm.createContext(ctx);

['data/core.js', 'assets/agent-core.js', 'data/detail.js', 'data/qa.js', 'data/cite.js', 'data/ai.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
});

var A = ctx.AG;
var C = ctx.__CORE__;
var D = ctx.__DETAIL__;
var Q = ctx.__QA__ || {};
var CT = ctx.__CITE__ || {};
var AI = ctx.__AI__ || {};

function qaOf(id) {
  if (Q[id]) return Q[id];
  if (Q.tasks && Q.tasks[id]) return Q.tasks[id];
  return null;
}
function citeOf(id) {
  if (CT[id]) return CT[id];
  if (CT.tasks && CT.tasks[id]) return CT.tasks[id];
  return null;
}
A.mount({
  tasks: C.tasks,
  task: function (id) { return C.tasks.filter(function (t) { return t.id === +id; })[0]; },
  detail: function (id) { return D[id]; },
  qa: qaOf,
  cite: citeOf,
  ai: function (brand) { return AI.brands ? AI.brands[brand] : null; },
  load: function () { return Promise.resolve(); },
  meta: C.meta
});

var fails = [];
var passes = 0;
function ok(cond, msg) {
  if (cond) { passes++; return; }
  fails.push(msg);
}
function walkStrings(x, fn) {
  if (x == null) return;
  if (typeof x === 'string') { fn(x); return; }
  if (Array.isArray(x)) { x.forEach(function (y) { walkStrings(y, fn); }); return; }
  if (typeof x === 'object') Object.keys(x).forEach(function (k) { walkStrings(x[k], fn); });
}
var BAD_LIT = /\bNaN\b|\bundefined\b|\bnull\b|Infinity/;
var CHART_TYPES = { weekly: 1, weekday: 1, cite: 1 };

/* 单份分析过程的结构断言 */
function checkProc(tag, E, P) {
  ok(P && typeof P === 'object', tag + ': 未返回分析过程');
  if (!P) return;
  var ids = {};
  E.facts.forEach(function (f) { ids[f.id] = f; });
  ok(Array.isArray(P.steps) && P.steps.length === 8, tag + ': steps 应恒为 8 步，实际 ' + (P.steps || []).length);
  ok(/^\d+%$/.test(P.tgtTxt || ''), tag + ': tgtTxt 格式异常 ' + P.tgtTxt);
  ok(P.window && (P.window.f || P.window.days === 0) && (P.window.t || P.window.days === 0), tag + ': window 缺失');

  function checkEv(ev, where) {
    (ev || []).forEach(function (id) { ok(!!ids[id], where + ' 引用不存在的证据编号 ' + id); });
  }
  function checkTable(tb, where) {
    ok(Array.isArray(tb.cols) && tb.cols.length > 0, where + ': 表头为空');
    ok(Array.isArray(tb.rows), where + ': rows 不是数组');
    (tb.rows || []).forEach(function (r, ri) {
      ok(Array.isArray(r.c) && r.c.length === tb.cols.length,
        where + ' 第 ' + (ri + 1) + ' 行列数 ' + (r.c || []).length + ' ≠ 表头 ' + tb.cols.length);
      ok(['', 'ok', 'bad', 'part', 'sum'].indexOf(r.cls || '') >= 0, where + ' 未知行样式 ' + r.cls);
    });
    if (tb.chart) ok(!!CHART_TYPES[tb.chart], where + ': 未知图表类型 ' + tb.chart);
  }

  (P.steps || []).forEach(function (s, i) {
    var w = tag + ' 步骤' + s.no + '(' + s.k + ')';
    ok(s.no === i + 1, w + ': 步骤编号不连续');
    ok(!!s.title && !!s.how && !!s.judge, w + ': title/how/judge 不能为空');
    ok(s.k === ['weekly', 'structure', 'weekday', 'cond', 'cite', 'platform', 'questions', 'cross'][i], w + ': 步骤顺序异常');
    var hasRows = false;
    if (s.tables && s.tables.length) {
      s.tables.forEach(function (t, ti) {
        checkTable(t, w + ' 表' + (ti + 1));
        if (t.rows && t.rows.length) hasRows = true;
      });
    } else if (s.cols && s.rows) {
      checkTable({ cols: s.cols, rows: s.rows, chart: s.chart }, w);
      if (s.rows.length) hasRows = true;
    }
    if (!hasRows) ok(s.miss && s.miss.length > 0, w + ': 无表格数据时必须有 miss 标记');
    checkEv(s.ev, w);
  });

  ok(Array.isArray(P.dx) && Array.isArray(P.causes) && Array.isArray(P.hyps) && Array.isArray(P.acts) && Array.isArray(P.gaps),
    tag + ': dx/causes/hyps/acts/gaps 必须为数组');
  (P.dx || []).forEach(function (x, i) {
    ok(x.id === 'D' + (i + 1), tag + ': 诊断编号应为 D' + (i + 1) + '，实际 ' + x.id);
    ok(!!x.title && !!x.evid && !!x.impact && !!x.levelTxt, tag + ' ' + x.id + ': 字段不完整');
    ok(['high', 'mh', 'mid', 'low', 'info'].indexOf(x.level) >= 0, tag + ' ' + x.id + ': 未知级别 ' + x.level);
    checkEv(x.ev, tag + ' ' + x.id);
  });
  (P.causes || []).forEach(function (x, i) {
    ok(x.id === 'A' + (i + 1), tag + ': 归因编号应为 A' + (i + 1) + '，实际 ' + x.id);
    ok(!!x.title && !!x.body && !!x.tag, tag + ' ' + x.id + ': 字段不完整');
    checkEv(x.ev, tag + ' ' + x.id);
  });
  (P.hyps || []).forEach(function (x, i) {
    ok(x.id === 'H' + (i + 1), tag + ': 假设编号应为 H' + (i + 1) + '，实际 ' + x.id);
    ok(!!x.title && !!x.clue && !!x.why && !!x.how, tag + ' ' + x.id + ': 字段不完整');
  });
  (P.acts || []).forEach(function (x, i) {
    ok(x.id === 'P' + (i + 1), tag + ': 建议编号应为 P' + (i + 1) + '，实际 ' + x.id);
    ok(!!x.action && !!x.detail && !!x.verify && /^P[0-2]$/.test(x.pri || ''), tag + ' ' + x.id + ': 字段不完整或优先级异常');
    ok(Array.isArray(x.dx) && x.dx.length > 0, tag + ' ' + x.id + ': 必须关联至少 1 条诊断');
    (x.dx || []).forEach(function (d) { ok(P.dx.some(function (y) { return y.id === d; }), tag + ' ' + x.id + ' 关联了不存在的诊断 ' + d); });
    checkEv(x.ev, tag + ' ' + x.id);
  });
  (P.gaps || []).forEach(function (g) {
    ok(!!g.item && !!g.text && /缺失|口径提示/.test(g.status || ''), tag + ': 缺口条目字段异常');
  });

  /* 文本中不得残留异常字面量 */
  var badTxt = [];
  walkStrings(P, function (s) { if (BAD_LIT.test(s)) badTxt.push(s.slice(0, 100)); });
  ok(badTxt.length === 0, tag + ': 输出文本含 NaN/undefined/null：' + badTxt.slice(0, 3).join(' | '));

  /* 派生事实与数值索引必须已登记到 E */
  ok(!!(P.derived && P.derived.indexId) && !!ids[P.derived.indexId], tag + ': 数值索引事实未登记');
}

function runSnapshot(id, target) {
  return A.snapshot(id).then(function (N) {
    var E = A.evidence(N, {});
    E.findings = A.anomalies(E);
    var base = E.facts.length;
    var P = A.process(N, E, target ? { target: target } : {});
    return { N: N, E: E, P: P, base: base };
  });
}

/* ---------------- 1) 全量快照扫一遍 ---------------- */
function sweep() {
  var ids = Object.keys(D).map(Number).filter(function (x) { return !isNaN(x); });
  var uniq = ids.filter(function (x, i) { return ids.indexOf(x) === i; });
  var chain = Promise.resolve();
  var cases = {
    rich: null, noTrend: null, singleQ: null, multiQ: null, noComp: null, noCite: null, zeroVis: null
  };
  uniq.forEach(function (id) {
    chain = chain.then(function () {
      return runSnapshot(id).then(function (r) {
        checkProc('快照 ' + id, r.E, r.P);
        var d = r.N.detail || {};
        var tr = (d.trends && d.trends.vis) || [];
        var qs = d.questions || [];
        if (!cases.rich && tr.length >= 40 && (d.cite && (d.cite.rate || []).length >= 5) && qs.length >= 3) cases.rich = id;
        if (!cases.noTrend && tr.length === 0 && qs.length > 0) cases.noTrend = id;
        if (!cases.singleQ && qs.length === 1) cases.singleQ = id;
        if (!cases.multiQ && tr.length >= 10 && qs.length >= 4 && r.P.steps[6].tables && r.P.steps[6].tables[0] && (r.P.steps[6].tables[0].rows || []).length >= 3) cases.multiQ = id;
        if (!cases.noComp && (d.comp || []).length === 0) cases.noComp = id;
        if (!cases.noCite && tr.length >= 10 && (!d.cite || !(d.cite.rate || []).length)) cases.noCite = id;
        if (!cases.zeroVis && r.N.vis === 0) cases.zeroVis = id;
      }).catch(function (e) {
        fails.push('快照 ' + id + ' 抛错：' + (e && e.stack || e));
      });
    });
  });
  return chain.then(function () { return { total: uniq.length, cases: cases }; });
}

/* ---------------- 2) 代表性快照 + 目标线 + Markdown ---------------- */
function reps(cases) {
  var chain = Promise.resolve();
  console.log('代表性样本：' + JSON.stringify(cases));
  Object.keys(cases).forEach(function (k) {
    var id = cases[k];
    if (!id) return;
    chain = chain.then(function () {
      return runSnapshot(id).then(function (r) {
        var P = r.P;
        var md = A.markdown({ overview: 'x', metrics: [], trend: {}, risks: [], causes: [], actions: [] }, r.E, null, null, P);
        ok(md.indexOf('## 四、分析过程') >= 0, k + '(' + id + '): Markdown 缺少分析过程章节');
        ok(md.indexOf('### 4.9 问题诊断') >= 0 || P.dx.length === 0, k + '(' + id + '): Markdown 缺少问题诊断');
        ok(md.indexOf('## 五、异常与风险点（模型研判）') >= 0, k + '(' + id + '): Markdown 章节编号未顺延');
        var md0 = A.markdown({ overview: 'x', metrics: [], trend: {}, risks: [], causes: [], actions: [] }, r.E, null, null, null);
        ok(md0.indexOf('## 四、异常与风险点') >= 0 && md0.indexOf('## 四、分析过程') < 0, k + '(' + id + '): 无 proc 时 Markdown 应保持原章节');
        /* 模型失败降级：r 为空 / null 时仍应导出规则引擎报告 */
        var mdD = A.markdown(null, r.E, null, null, P);
        ok(mdD.indexOf('## 四、分析过程') >= 0 && mdD.indexOf('未调用模型') >= 0, k + '(' + id + '): 降级 Markdown 应保留分析过程并写明未调用模型');
        ok(mdD.indexOf('### 4.9 问题诊断') >= 0 || P.dx.length === 0, k + '(' + id + '): 降级 Markdown 缺少问题诊断');
        ok(mdD.indexOf('### 4.12 可执行建议') >= 0 || P.acts.length === 0, k + '(' + id + '): 降级 Markdown 缺少可执行建议');
        ok(!/\bNaN\b|\bundefined\b/.test(mdD), k + '(' + id + '): 降级 Markdown 含 NaN/undefined');
      });
    });
  });
  return chain;
}

/* ---------------- 3) 目标线可配置 ---------------- */
function targetCase(cases) {
  var id = cases.rich || cases.singleQ;
  if (!id) return Promise.resolve();
  return runSnapshot(id, 0.5).then(function (r) {
    ok(r.P.tgtTxt === '50%' && r.P.target === 0.5, 'target=0.5 时 tgtTxt 应为 50%');
    ok(r.P.steps[0].how.indexOf('50%') >= 0, 'target=0.5 时步骤1 how 应写 50%');
    return runSnapshot(id, 1.5).then(function (r2) {
      ok(r2.P.tgtTxt === '65%', '非法 target 应回退 65%');
    });
  });
}

/* ---------------- 4) 实时取数（可选）与 706 对齐 ---------------- */
function liveCase(file) {
  var raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  var data = raw.data || raw;
  var N = A.fromLive(data);
  var E = A.evidence(N, {});
  E.findings = A.anomalies(E);
  var base = E.facts.length;
  var P = A.process(N, E, {});
  checkProc('实时 706', E, P);
  var w = {};
  (P.steps[0].rows || []).forEach(function (r) { w[r.c[0]] = r.c; });
  ok(w.W1 && w.W1[4] === '48.57%' && w.W1[5] === '1/7', '706 W1 应为 48.57% · 1/7，实际 ' + JSON.stringify(w.W1));
  ok(w.W2 && w.W2[4] === '57.14%' && w.W2[5] === '3/7', '706 W2 应为 57.14% · 3/7，实际 ' + JSON.stringify(w.W2));
  ok(w.W3 && w.W3[4] === '78.57%' && w.W3[5] === '6/7', '706 W3 应为 78.57% · 6/7，实际 ' + JSON.stringify(w.W3));
  ok(w.W4 && w.W4[4] === '76.19%' && w.W4[5] === '6/7', '706 W4 应为 76.19% · 6/7，实际 ' + JSON.stringify(w.W4));
  ok(w.W5 && w.W5[4] === '69.23%' && w.W5[5] === '4/7', '706 W5 应为 69.23% · 4/7，实际 ' + JSON.stringify(w.W5));
  ok(w.W6 && w.W6[4] === '88.10%' && w.W6[5] === '7/7', '706 W6 应为 88.10% · 7/7，实际 ' + JSON.stringify(w.W6));
  ok(P.derived.gap1 === 12 && P.derived.failDays === 18, '706 缺口=1 应为 12/18');
  ok(P.derived.streak && P.derived.streak.max === 11 && P.derived.streak.tail === 11, '706 最长/当前连续应为 11 天');
  ok(P.derived.fullDays && P.derived.fullDays.length === 10, '706 满分日应为 10 天');
  ok(P.derived.weekdayWeak && P.derived.weekdayWeak.join('、') === '周二、周三、周日', '706 薄弱星期应为 周二、周三、周日');
  var self = (P.derived.cond && P.derived.cond.rows || []).filter(function (x) { return x.self; })[0] || {};
  ok(Math.abs(self.condT3 - 0.2737) < 0.0001, '706 条件 TOP3 应为 27.37%');
  ok(Math.abs(self.condT1 - 0.1955) < 0.0001, '706 条件首位应为 19.55%');
  ok(Math.abs(P.derived.cond.meanC3 - 0.4589) < 0.0001, '706 条件 TOP3 均值应为 45.89%');
  ok(Math.abs(P.derived.cond.meanC1 - 0.1771) < 0.0001, '706 条件首位均值应为 17.71%');
  ok(Math.abs(P.derived.cite.top1 - 0.2355) < 0.0001, '706 信源 Top1 应为 23.55%');
  ok(Math.abs(P.derived.cite.top3 - 0.5258) < 0.0001, '706 信源 Top3 应为 52.58%');
  ok(Math.abs(P.derived.cite.hhi - 1183.29) < 0.5, '706 HHI 应约 1183');
  ok(P.dx.length === 6 && P.causes.length === 5 && P.hyps.length === 4 && P.acts.length === 6, '706 D/A/H/P 数量应为 6/5/4/6，实际 ' +
    P.dx.length + '/' + P.causes.length + '/' + P.hyps.length + '/' + P.acts.length);
  /* 缺失与口径：随取数完整度变化——高引用内容全量取回后不再列为缺口；回答原文取回后「逐条引用归属」由缺失转为口径提示 */
  var ansN = (data.qa && data.qa.ans || []).length;
  var topMeta = (data.cite && data.cite.topMeta) || null;
  var topFull = !!(topMeta && (topMeta.full != null ? topMeta.full : (topMeta.total != null && (data.cite.top || []).length >= topMeta.total)));
  var gapOf = function (it) { return P.gaps.filter(function (g) { return g.item === it; })[0] || null; };
  ok(P.gaps.length === (topFull ? 4 : 5), '706 缺失与口径应为 ' + (topFull ? 4 : 5) + ' 项（高引用内容' + (topFull ? '已全量' : '未全量') + '），实际 ' + P.gaps.length);
  ok(!topFull || !gapOf('高引用内容'), '706 高引用内容全量取回后不应再列为缺口');
  ok(!!gapOf('投放 / 发文排期') && gapOf('投放 / 发文排期').status === '缺失', '706 投放 / 发文排期应保持缺失');
  var gCite = gapOf('逐条引用归属');
  ok(!!gCite && gCite.status === (ansN ? '口径提示' : '缺失'), '706 逐条引用归属状态应随回答原文是否取回变化，实际 ' + (gCite && gCite.status));
  if (ansN) {
    ok(P.derived.ansCite && P.derived.ansCite.n === ansN, '706 取回回答原文后步骤5应产出回答级引用统计（n=' + ansN + '）');
    ok(P.steps[4].tables && P.steps[4].tables.length === 3, '706 步骤5应包含回答级引用交叉表（3 张表），实际 ' + ((P.steps[4].tables || []).length));
    ok(P.steps[4].tables[2].rows.length > 0 && P.steps[4].tables[2].rows[0].c.length === 6, '706 回答级引用交叉表应有数据且列数对齐');
  }
  ok(P.acts[0].pri === 'P0' && P.acts[0].dx.indexOf('D1') >= 0, '706 P1 应为 P0 且关联 D1');
  ok(E.facts.length > base, '过程应追加派生事实');
  ok(Math.abs(P.derived.cond.rows.filter(function (x) { return x.self; })[0].mid - 0.0782) < 0.0005, '706 mid 应为 7.82pp');

  /* 引用过程结论的模型文本必须通过数字校验 */
  var rep = {
    overview: P.steps.map(function (s) { return s.judge; }).join(' ') + ' ' + P.dx.map(function (x) { return x.evid; }).join(' '),
    metrics: [{ label: 'AI 可见度', value: '68.58%', evidence: ['E02'] }],
    trend: { summary: '', evidence: [] },
    risks: [{ title: P.dx[0].title, severity: 'high', detail: P.dx[0].evid + ' ' + P.dx[0].impact, evidence: P.dx[0].ev.length ? P.dx[0].ev : ['E01'] }],
    causes: [{ point: P.causes[0].title, basis: P.causes[0].body, evidence: P.causes[0].ev.length ? P.causes[0].ev : ['E01'] }],
    actions: [{ action: P.acts[0].action, why: P.acts[0].detail, owner: '内容', horizon: '30天', evidence: P.acts[0].ev.length ? P.acts[0].ev : ['E01'] }]
  };
  var v = A.validate(rep, E);
  var numIssues = v.issues.filter(function (x) { return x.type === 'number'; });
  ok(numIssues.length === 0, '引用分析过程文本时数字校验不应报错，实际：' + numIssues.slice(0, 8).map(function (x) { return x.msg; }).join('；'));
  return P;
}

/* ---------------- 执行 ---------------- */
var liveFile = process.argv[2];
Promise.resolve()
  .then(sweep)
  .then(function (sw) {
    console.log('全量快照：' + sw.total + ' 个任务');
    return reps(sw.cases).then(function () { return targetCase(sw.cases); });
  })
  .then(function () {
    if (liveFile && fs.existsSync(liveFile)) return liveCase(liveFile);
    if (fs.existsSync('/tmp/live706_full.json')) return liveCase('/tmp/live706_full.json');
    if (fs.existsSync('/tmp/collect706_new.json')) return liveCase('/tmp/collect706_new.json');
    console.log('（未提供实时取数 JSON，跳过 706 实测断言）');
  })
  .then(function () {
    console.log('\n断言通过 ' + passes + ' 项，失败 ' + fails.length + ' 项');
    if (fails.length) {
      fails.slice(0, 40).forEach(function (f) { console.log('  ✗ ' + f); });
      if (fails.length > 40) console.log('  … 其余 ' + (fails.length - 40) + ' 项省略');
      process.exit(1);
    }
    console.log('全部通过 ✓');
  })
  .catch(function (e) {
    console.error('测试异常：', e && e.stack || e);
    process.exit(2);
  });
