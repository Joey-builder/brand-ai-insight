/* normalize.js — 把及木原站返回加工成前端 AG.fromLive 需要的结构
 * 口径与站内快照（app/data/*.js）保持一致，这样两条链路出的证据编号含义相同。
 */
'use strict';

const PLAT_CN = {
  'DeepSeek': 'DeepSeek', 'DOUBAO_NEW': '豆包', 'QWEN': '通义千问',
  'TENGXUN_YUANBAO': '元宝', 'WENXIN_YIYAN': '文心一言', 'KIMI': 'Kimi',
  '豆包': '豆包', '千问': '通义千问', '元宝': '元宝', '文心': '文心一言'
};
const PLAT_ORDER = ['DeepSeek', '豆包', '通义千问', '元宝', '文心一言', 'Kimi'];

function r4(x) { return x == null || isNaN(x) ? null : Math.round(Number(x) * 1e4) / 1e4; }
function cn(code) { return PLAT_CN[code] || code || ''; }

/* 原站「提及品牌 / 产品」是 Java List.toString 拼出来的字符串：
 *   "'诺和诺德 司美格鲁肽', '礼来 替尔泊肽'"、""、或数组；统一拆成字符串数组 */
function parseList(v) {
  if (Array.isArray(v)) return v.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
  if (v == null) return [];
  const s = String(v).trim();
  if (!s || s === '[]' || s === 'null') return [];
  const out = [];
  const re = /'([^']*)'|"([^"]*)"/g;
  let m;
  while ((m = re.exec(s))) {
    const t = (m[1] != null ? m[1] : m[2]).trim();
    if (t) out.push(t);
  }
  if (!out.length) {
    s.replace(/^\[|\]$/g, '').split(/[,，、]/).forEach(function (x) { x = x.trim(); if (x) out.push(x); });
  }
  return out;
}

/* 回答原文截断口径与站内快照 data/qa.js 对齐：tx 取前 600 字 + 省略号，ln 为原始长度 */
function truncTx(s) {
  const t = String(s == null ? '' : s);
  return { tx: t.length > 600 ? t.slice(0, 600) + '…' : t, ln: t.length };
}

/* 原始序列 [{date,value,answerCnt}] → [{d,v,n}]；answerCnt=0 表示当天没采到样本，v 置 null。
 * v1.6 起默认不再抽稀：分析过程要做周度加权、达标缺口（每条回答 ≈ 1/n 个百分点）与连续达标，
 * 抽到 40 点会悄悄丢日期（46 天 → 丢 6 天）。只有显式传 cap 才抽样。 */
function thin(trends, cap) {
  const t = [];
  (trends || []).forEach(function (p) {
    const d = p.date || p.d;
    let v = p.value;
    if (v == null) v = p.currentValue;
    if (v == null) v = p.v;
    const n = p.answerCnt;
    if (n === 0) v = null;
    if (d) t.push({ d: String(d).slice(0, 10), v: r4(v), n: n });
  });
  if (!cap || t.length <= cap || cap < 2) return t;
  const step = (t.length - 1) / (cap - 1);
  const idx = {};
  for (let i = 0; i < cap; i++) idx[Math.round(i * step)] = 1;
  idx[0] = 1; idx[t.length - 1] = 1;
  return Object.keys(idx).map(Number).sort(function (a, b) { return a - b; }).map(function (i) { return t[i]; });
}

function build(raw, taskId) {
  const task = raw.task || {};
  const av = raw.av || {};
  const br = raw.br || {};
  const qd = raw.qd || [];
  const cr = raw.cr || {};
  const cp = raw.cp || {};

  const meta = {};
  (task.questions || []).forEach(function (q) { meta[q.content] = q; });

  /* 问题 × 平台 */
  const questions = [];
  const qIndex = {};   // questionUid / questionId / content → 问题序号（与 questions 数组一致，0 起）
  (Array.isArray(qd) ? qd : []).forEach(function (q) {
    const m = meta[q.content] || {};
    const qi = questions.length;
    if (q.questionUid != null) qIndex[String(q.questionUid)] = qi;
    if (m.questionId != null) qIndex[String(m.questionId)] = qi;
    if (q.content != null) qIndex['c:' + q.content] = qi;
    const plats = (q.platform || []).map(function (p) {
      return {
        c: cn(p.platformCode),
        vis: r4(p.aiVisibility),
        top1: r4(p.top1MentionRate),
        top3: r4(p.top3MentionRate)
      };
    }).sort(function (a, b) {
      const ia = PLAT_ORDER.indexOf(a.c), ib = PLAT_ORDER.indexOf(b.c);
      return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib);
    });
    questions.push({
      q: q.content,
      dim: m.dimension || q.dimension || '',
      scene: m.sceneLabel || q.sceneLabel || '',
      hot: !!m.isHot,
      hl: m.hotLevel || 0,
      p: plats
    });
  });

  /* 平台均值 */
  const per = {};
  questions.forEach(function (q) {
    (q.p || []).forEach(function (p) { (per[p.c] = per[p.c] || []).push(p.vis || 0); });
  });
  const platStats = PLAT_ORDER.filter(function (c) { return per[c]; }).map(function (c) {
    const v = per[c];
    return { p: c, avg: r4(v.reduce(function (a, b) { return a + b; }, 0) / v.length), n: v.length };
  });

  /* 竞品 */
  const comp = (br.rankings || []).map(function (c) {
    return {
      rank: c.rank,
      brand: c.brandName,
      score: r4(c.score),
      top1: r4(c.topMentionRate),
      top3: r4(c.top3MentionRate),
      self: !!c.isCurrentBrand,
      watched: !!c.isWatchedCompetitor,
      product: c.productName || ''
    };
  }).sort(function (a, b) { return (a.rank || 999) - (b.rank || 999); });

  /* 趋势 */
  const series = function (s) {
    const o = s || {};
    return thin(o.trends || []);
  };
  const trends = {
    vis: series(av.aiVisibility),
    rank: series(av.aiVisibilityRank),
    top3: series(av.top3MentionRateTrends),
    top1: series(av.topMentionRateTrends),
    pos: series(av.mentionTrends)
  };

  /* 引用 */
  const rate = ((cr.citationRate) || []).map(function (c) {
    return { name: c.platformName, pct: r4(c.contributionRate), rank: c.rank };
  });
  const level = ((cp.platformLevel) || []).map(function (c) {
    return { name: c.citationPlatformLevel, pct: r4(c.contributionRate) };
  });
  const levelDetail = ((cp.platformLevelDetail) || []).map(function (l) {
    return {
      name: l.citationPlatformLevel,
      pct: null,
      tops: (l.topPlatforms || []).map(function (x) {
        return { name: x.platformName || x.name || '', pct: r4(x.contributionRate) };
      })
    };
  });
  /* 高引用内容：接口 pageSize=20，pagination.total 为榜内总量（最多 100），server/jimugem.js 已按 totalPages 翻页取全
     字段与站内快照 detail.cite.top 对齐：{title, url, media, n} */
  const ct = raw.ct || {};
  const top = (ct.topContent || []).map(function (x) {
    return { title: x.title || '', url: x.contentUrl || '', media: x.mediaPlatform || '', n: x.citationCount || 0 };
  });
  const pg = ct.pagination || null;
  const topFull = ct.full != null ? !!ct.full : !!(pg && pg.total != null && top.length >= pg.total);
  const topMeta = pg ? {
    total: pg.total, page: pg.page, size: pg.size,
    pagesFetched: ct.pagesFetched != null ? ct.pagesFetched : 1,
    totalPages: ct.totalPages != null ? ct.totalPages : (pg.totalPages || 1),
    full: topFull
  } : null;

  /* 回答原文（含每条 citationContents 引用明细）→ qa.ans，字段与站内快照 data/qa.js 对齐：
     {i:问题序号(0起), p:平台, d:日期, h:是否提及(1/0), pos:提及位次, br:[提及品牌], tx:前600字, ln:全文长度, pic:截图, ci:[[平台,url],…]} */
  const ansRaw = raw.ans || {};
  const ansList = (ansRaw.answerList || []).map(function (a) {
    let qi = qIndex[String(a.questionUid)];
    if (qi == null && a.question != null) qi = qIndex['c:' + a.question];
    if (qi == null) return null;
    const tr = truncTx(a.answer);
    return {
      i: qi,
      p: cn(a.aiModelType),
      d: String(a.date || '').slice(0, 10),
      h: a.isMentioned ? 1 : 0,
      pos: Number(a.mentionPosition) || 0,
      br: parseList(a.mentionedBrands),
      tx: tr.tx,
      ln: tr.ln,
      pic: a.answerPicUrl || '',
      ci: (a.citationContents || []).map(function (c) { return [c.platform || '', c.url || '']; })
    };
  }).filter(Boolean).sort(function (x, y) {
    return x.d < y.d ? -1 : x.d > y.d ? 1 : (x.i - y.i) || (x.p < y.p ? -1 : x.p > y.p ? 1 : 0);
  });
  const ansMeta = {
    total: ansRaw.pagination ? ansRaw.pagination.total : ansList.length,
    fetched: ansList.length,
    pagesFetched: ansRaw.pagesFetched != null ? ansRaw.pagesFetched : 0,
    totalPages: ansRaw.totalPages != null ? ansRaw.totalPages : 0,
    full: !!ansRaw.full,
    error: ansRaw.error || ''
  };

  /* 问答格子数 + 派生指标 */
  let cells = 0;
  const cellVals = [];
  questions.forEach(function (q) {
    (q.p || []).forEach(function (p) { cells += 1; cellVals.push(p.vis || 0); });
  });
  const hitN = cellVals.filter(function (v) { return v > 0; }).length;
  const blankN = questions.filter(function (q) {
    return !(q.p || []).some(function (p) { return (p.vis || 0) > 0; });
  }).length;
  const selfRow = comp.filter(function (c) { return c.self; })[0] || null;
  const leader = comp[0] || null;

  const avVis = ((av.aiVisibility || {}).summary) || {};
  const avRank = ((av.aiVisibilityRank || {}).summary) || {};
  const avTop1 = ((av.topMentionRateTrends || {}).summary) || {};
  const avTop3 = ((av.top3MentionRateTrends || {}).summary) || {};

  const platforms = (task.platformLabels || []).map(cn);
  const platAvgs = platStats.map(function (p) { return p.avg; });
  let cons = null;
  if (platAvgs.length >= 2) {
    const mean = platAvgs.reduce(function (a, b) { return a + b; }, 0) / platAvgs.length;
    const sd = Math.sqrt(platAvgs.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / platAvgs.length);
    cons = Math.round(Math.max(0, 100 - sd * 100 * 2.2) * 100) / 100;
  }

  /* 优化内容追踪（原站任务级 opt-contents） */
  let opt = null;
  if (raw.opt && raw.opt.overview) {
    const ro = raw.opt;
    const olist = ro.list || [];
    opt = {
      overview: ro.overview,
      metrics: ro.metrics || null,
      listCount: olist.length,
      pagination: ro.pagination || null,
      pagesFetched: ro.pagesFetched || 0,
      totalPages: ro.totalPages || 0,
      full: !!ro.full,
      error: ro.error || null,
      top: olist.slice().sort(function (a, b) { return (b.totalCiteCnt || 0) - (a.totalCiteCnt || 0); }).slice(0, 10).map(function (x) {
        return { title: x.title || '', url: x.url || '', site: x.sourceSite || '', today: x.todayCiteCnt || 0, total: x.totalCiteCnt || 0 };
      })
    };
  }

  return {
    mode: 'live',
    task: {
      id: task.taskId || +taskId,
      brand: task.brandName || '',
      name: task.projectName || '',
      cat: task.categoryName || '',
      status: task.status || '',
      statusLabel: task.statusLabel || '',
      platforms: platforms,
      created: task.createdAt || '',
      s: raw.startDate || (task.monitorStartAt || '').slice(0, 10),
      e: raw.endDate || (task.monitorEndAt || '').slice(0, 10),
      /* 与原站 core 同口径的聚合指标，证据链直接取用 */
      vis: r4(avVis.currentValue),
      visPop: r4(avVis.periodOverPeriod),
      rank: r4(avRank.currentValue),
      top1: r4(avTop1.currentValue),
      top3: r4(avTop3.currentValue),
      qn: questions.length,
      hit: cells ? r4(hitN / cells) : null,
      blank: blankN,
      cons: cons,
      selfRank: selfRow ? selfRow.rank : null,
      gap: (leader && selfRow) ? r4((leader.score || 0) - (selfRow.score || 0)) : null,
      ncomp: comp.length
    },
    detail: {
      website: task.officialWebsite || '',
      products: task.productName || []
    },
    questions: questions,
    platStats: platStats,
    comp: comp,
    compTrends: null,
    trends: trends,
    cite: { rate: rate, level: level, levelDetail: levelDetail, top: top, topMeta: topMeta },
    qa: { cells: cells, ans: ansList, ansMeta: ansMeta },
    opt: opt,
    ai: null,
    sources: [
      { name: '任务详情', path: '/api/v1/brand-monitor/tasks/' + taskId },
      { name: '可筛选日期', path: '/api/v1/brand-monitor/tasks/' + taskId + '/date-filter-options' },
      { name: 'AI 可见度', path: '/api/v1/insights/aiVisibility' },
      { name: '品牌排名', path: '/api/v1/insights/brandRanking' },
      { name: '问题明细', path: '/api/v1/brand-monitor/tasks/' + taskId + '/question-details' },
      { name: '引用率', path: '/api/v1/insights/citationRate' },
      { name: '引用平台层级', path: '/api/v1/insights/citationPlatformLevel' },
      { name: '高引用内容（全量分页）', path: '/api/v1/insights/citation-top-content' },
      { name: '回答原文与逐条引用明细（全量分页）', path: '/api/v1/admin/brand-monitor/tasks/' + taskId + '/answers' },
      { name: '优化内容追踪（任务级 opt-contents）', path: '/api/v1/brand-monitor/tasks/' + taskId + '/opt-contents' }
    ],
    collectedAt: new Date().toLocaleString('zh-CN', { hour12: false })
  };
}

module.exports = { build: build, thin: thin, PLAT_ORDER: PLAT_ORDER };
