/* view-agent.js — Agent 品牌分析：输入解析 → 取数 → 模型摘要 → 模型研判 → 数字校验 → 报告 */
(function () {
  'use strict';

  var A = window.AG;
  var ST = {
    phase: 'idle',
    err: null, errKind: '',
    parsed: null, taskId: null, N: null, E: null,
    digest: null, report: null, vres: null, findings: [], proc: null,
    degrade: false, modelErr: null,
    steps: [], started: 0, abort: null, note: ''
  };
  var FILTERS = { days: null, range: null, platforms: [] };

  /* ---------------- 基础工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pct(v, d) { return v == null ? '—' : (v * 100).toFixed(d == null ? 2 : d) + '%'; }
  function fix(v, d) { return v == null ? '—' : Number(v).toFixed(d == null ? 2 : d); }
  function nowMs() { return (window.performance || Date).now ? performance.now() : Date.now(); }
  function md() { return new Date().toLocaleString('zh-CN', { hour12: false }); }

  /* ---------------- 配置 ---------------- */
  var CFG_KEY = 'ag.cfg.v1';
  function isLocalHost() { return /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname); }
  function isLoopbackUrl(u) { return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(u || '').trim()); }
  function cfg() {
    /* 如果页面本身就是本地代理托管的（node server/index.js 会在 8787 同时托管前端），
       默认就把代理指向当前源，本地开箱即用；线上静态页则留空，走站内快照。 */
    var local = isLocalHost() ? location.origin : '';
    var d = { mode: 'auto', proxy: local, model: '', key: '', base: '', stub: false, target: 65 };
    var saved = null;
    try {
      var s = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
      saved = s;
      for (var k in s) if (s[k] !== undefined) d[k] = s[k];
    } catch (e) {}
    if (localStorage.getItem('ag.stub') === '1') d.stub = true;
    /* 自愈：页面就由本机代理托管时，历史配置里代理地址被清空/丢失也不能退回「纯前端直连」——
       否则会拿浏览器里残留的网关 Key 去请求官方 api.deepseek.com（401），数据也退回旧快照。 */
    if (local && saved && Object.prototype.hasOwnProperty.call(saved, 'proxy') && !String(saved.proxy || '').trim()) {
      d.proxy = local;
      /* 没有代理地址的「纯前端（快照）」在本地页面上只可能是历史残留（或取数失败时点的降级），
         一并恢复为自动：实时取数 + 服务端 .env 的模型 */
      if (saved.mode === 'snapshot') d.mode = 'auto';
    }
    return d;
  }
  function saveCfg(patch) {
    var c = cfg();
    for (var k in patch) c[k] = patch[k];
    localStorage.setItem(CFG_KEY, JSON.stringify(c));
    if (patch.stub === false) localStorage.removeItem('ag.stub');
    if (patch.stub === true) localStorage.setItem('ag.stub', '1');
    return c;
  }

  /* ---------------- 步骤 ---------------- */
  function step(k, label) {
    var s = ST.steps.filter(function (x) { return x.k === k; })[0];
    if (!s) { s = { k: k, label: label, state: 'wait', ms: 0, t0: 0 }; ST.steps.push(s); }
    return s;
  }
  function begin(k, label) {
    var s = step(k, label);
    s.state = 'run'; s.t0 = nowMs();
    paintSteps();
  }
  function end(k, state, note) {
    var s = step(k);
    if (!s) return;
    s.state = state || 'done';
    s.ms = Math.round(nowMs() - (s.t0 || nowMs()));
    if (note) s.note = note;
    paintSteps();
  }

  function paintSteps() {
    var box = $('agsteps');
    if (!box) return;
    if (!ST.steps.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
    box.style.display = '';
    var icon = { wait: '○', run: '◍', done: '✓', fail: '✕', skip: '–' };
    box.innerHTML = '<div class="ag-steps">' + ST.steps.map(function (s) {
      return '<div class="ag-step ' + s.state + '"><span class="ico">' + (icon[s.state] || '○') + '</span>' +
        '<span class="lb">' + esc(s.label) + '</span>' +
        (s.note ? '<span class="nt">' + esc(s.note) + '</span>' : '') +
        (s.ms ? '<span class="ms">' + s.ms + 'ms</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  /* ---------------- 模型调用 ---------------- */
  function parseJSON(txt) {
    var s = String(txt || '').trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(s); } catch (e) {}
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) {}
    }
    return null;
  }

  /* 模型走哪条通道：
   *  - 页面由本机代理托管且代理是回环地址：优先走代理（服务端 .env 里的 Key / 网关 / 模型一定配套），
   *    浏览器里残留的直连 Key 不会再把请求带去官方 api.deepseek.com 撞 401；
   *  - 其余情况：自动模式有 Key 就直连、没 Key 走代理；单通道按已有配置兜底。 */
  function llmRoute(c) {
    var px = String(c.proxy || '').replace(/\/+$/, '');
    if (px && c.mode === 'proxy') return 'proxy';
    if (px && isLocalHost() && isLoopbackUrl(px)) return 'proxy';
    if (px && c.mode === 'auto' && !c.key) return 'proxy';
    if (c.key) return 'direct';
    return px ? 'proxy' : 'none';
  }
  function llm(messages, opt) {
    opt = opt || {};
    var c = cfg();
    if (c.stub) return stubLLM(messages, opt);
    var route = llmRoute(c);
    var px = String(c.proxy || '').replace(/\/+$/, '');
    function tag(p, via) {
      return p.catch(function (e) { if (e && !e.via) e.via = via; throw e; });
    }
    if (route === 'proxy') {
      return tag(proxyLLM(messages, opt, c), 'proxy').catch(function (e) {
        /* 代理没配 Key（或服务端 401）而浏览器里恰好有直连 Key 时，再试一次直连 */
        if (c.key && px && !mixedWith(px) && e && (e.kind === 'nokey' || e.kind === 'auth')) {
          return tag(directLLM(messages, opt, c), 'direct').catch(function () { throw e; });
        }
        throw e;
      });
    }
    if (route === 'direct') {
      return tag(directLLM(messages, opt, c), 'direct').catch(function (e) {
        /* 直连 401 / 连不上（典型：把内网网关 Key 发给了官方）且本机有可用的回环代理：
           自动改走代理重试，不让一次配置错位把整份报告降级成纯规则引擎 */
        if (px && !mixedWith(px) && e && (e.kind === 'auth' || e.kind === 'net')) {
          return tag(proxyLLM(messages, opt, c), 'proxy').catch(function () { throw e; });
        }
        throw e;
      });
    }
    return Promise.reject(errOf('nokey', '还没有配置 API Key，也没有可连的本机代理'));
  }

  function readStream(res, onDelta) {
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '', out = '', reason = '', finish = '';
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return { content: out, reasoning: reason, finish: finish };
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split('\n\n');
        buf = parts.pop();
        parts.forEach(function (blk) {
          blk.split('\n').forEach(function (line) {
            line = line.trim();
            if (line.indexOf('data:') !== 0) return;
            var data = line.slice(5).trim();
            if (!data || data === '[DONE]') return;
            var j = null;
            try { j = JSON.parse(data); } catch (e) { return; }
            if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
            var ch = j.choices && j.choices[0];
            if (ch && ch.finish_reason) finish = ch.finish_reason;
            var d = ch && (ch.delta || ch.message);
            if (!d) return;
            if (d.reasoning_content) { reason += d.reasoning_content; onDelta({ reasoning: d.reasoning_content }); }
            if (d.content) { out += d.content; onDelta({ delta: d.content }); }
          });
        });
        return pump();
      });
    }
    return pump();
  }

  /* 纯前端直连时的接口地址：留空走官方，填了就按填的拼（已带 /vN 不再重复拼） */
  function chatUrl(base) {
    var b = String(base || '').trim().replace(/\/+$/, '') || 'https://api.deepseek.com';
    return /\/v\d+$/.test(b) ? b + '/chat/completions' : b + '/v1/chat/completions';
  }
  /* 只有官方地址 + 非推理模型才带 response_format：网关（api.in.zhihu.com 等）与
     flash / reasoner 类模型会直接 400，靠提示词约束 + parseJSON 容错更稳 */
  function allowJsonMode(base, model) {
    var official = !String(base || '').trim() || /api\.deepseek\.com/i.test(base);
    return official && !/(reason|flash)/i.test(model || '');
  }

  function directLLM(messages, opt, c) {
    if (!c.key) return Promise.reject(errOf('nokey', '还没有配置 API Key'));
    var url = chatUrl(c.base);
    var body = { model: c.model || 'deepseek-chat', messages: messages, stream: true, max_tokens: opt.maxTokens || 4096 };
    if (opt.json && allowJsonMode(c.base, body.model)) body.response_format = { type: 'json_object' };
    var ac = new AbortController();
    ST.abort = ac;
    var to = setTimeout(function () { ac.abort(); }, opt.timeout || 240000);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.key },
      body: JSON.stringify(body),
      signal: ac.signal
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) {
        var m = t;
        try { m = JSON.parse(t).error.message; } catch (e) {}
        throw errOf(r.status === 401 ? 'auth' : (r.status === 402 ? 'quota' : 'http'), url.replace(/^https?:\/\//, '').split('/')[0] + ' ' + r.status + '：' + m);
      });
      return readStream(r, function (d) { if (opt.onDelta) opt.onDelta(d); });
    }).then(function (r) {
      clearTimeout(to);
      return r;
    }).catch(function (e) {
      clearTimeout(to);
      if (e && e.name === 'AbortError') throw errOf('timeout', '调用超时（' + Math.round((opt.timeout || 240000) / 1000) + 's），可重试');
      /* fetch 在网络层被掐只会抛 TypeError: Failed to fetch，浏览器不给原因，
         这里按最常见三种情况给可执行的话，而不是把原文丢给用户 */
      if (e && /Failed to fetch|NetworkError|Load failed/i.test(e.message || '')) {
        var host = url.replace(/^https?:\/\//, '').split('/')[0];
        throw errOf('net', '连不上 ' + host + '。常见原因：① 该网关不允许浏览器直连（响应缺 Access-Control-Allow-Origin）；' +
          '② 这个域名解析到内网地址（10./172./192.168. 开头），浏览器禁止公网页面访问内网，只能走本机代理；' +
          '③ 本机网络或 VPN 断了。');
      }
      throw e;
    });
  }

  function proxyLLM(messages, opt, c) {
    var base = String(c.proxy || '').replace(/\/$/, '');
    if (!base) return Promise.reject(errOf('nokey', '还没有配置代理地址'));
    var ac = new AbortController();
    ST.abort = ac;
    var to = setTimeout(function () { ac.abort(); }, opt.timeout || 240000);
    return fetch(base + '/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      /* 回环地址上的本机代理一律用服务端 .env 的 MODEL（浏览器里残留的旧模型名可能网关不认）；
         其它远程代理才允许前端指定模型 */
      body: JSON.stringify({ model: isLoopbackUrl(base) ? '' : (c.model || ''), messages: messages, json: !!opt.json, maxTokens: opt.maxTokens || 4096 }),
      signal: ac.signal
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) {
        var m = t, code = '';
        try { var j = JSON.parse(t); m = j.error || t; code = j.code || ''; } catch (e) {}
        var kind = code === 'NO_KEY' ? 'nokey'
          : (r.status === 401 || code === 'AUTH') ? 'auth'
          : (r.status === 402 || code === 'QUOTA') ? 'quota' : 'http';
        throw errOf(kind, m);
      });
      return readStream(r, function (d) { if (opt.onDelta) opt.onDelta(d); });
    }).then(function (r) { clearTimeout(to); return r; }).catch(function (e) {
      clearTimeout(to);
      if (e && e.name === 'AbortError') throw errOf('timeout', '调用超时，可重试');
      if (e && e.message === 'Failed to fetch') throw errOf(mixedWith(base) ? 'mixed' : 'proxy', proxyFailMsg(base));
      throw e;
    });
  }

  function errOf(kind, msg) { var e = new Error(msg); e.kind = kind; return e; }

  /* HTTPS 页面请求 http://127.0.0.1 会被浏览器当「混合内容」拦掉，fetch 只给 Failed to fetch。
     实测线上站（github.io，https）连本机代理必失败，但本地 http 页面开就正常，
     所以这里必须把原因说清，不能让用户去查 node 进程。 */
  function mixedWith(base) {
    return location.protocol === 'https:' && /^http:\/\//i.test(String(base || ''));
  }
  function proxyFailMsg(base) {
    if (mixedWith(base)) {
      return '当前页面是 ' + location.origin + '（公网 HTTPS），浏览器不让它直接访问本机地址 ' + base +
        '（混合内容 / 本地网络访问限制），代理本身是好的。请用 ' + base + ' 打开页面再分析；' +
        '或在浏览器地址栏左侧的站点设置里允许该站「本地网络访问」后重试。';
    }
    return '连不上代理 ' + base + '，确认已运行 node server/index.js，且端口一致。';
  }

  /* 本地桩：只用于界面自测，界面上会明确标注「未调用模型」 */
  function stubLLM(messages, opt) {
    var sys = messages[0] && messages[0].content || '';
    var isDigest = /只做归纳/.test(sys);
    return new Promise(function (res) {
      setTimeout(function () {
        if (isDigest) {
          res({ content: JSON.stringify({ digest: '（本地桩）品牌在所选窗口内可见度中等偏上，平台之间存在明显分化，趋势平稳。', notable: [], dataGaps: [] }), reasoning: '', stub: true });
        } else {
          var user = (messages[1] && messages[1].content) || '';
          var ids = (user.match(/E\d{2}/g) || []).slice(0, 6);
          res({ content: JSON.stringify({
            overview: '（本地桩输出，未调用模型）该品牌在所选区间内的表现已按证据表列示，详见关键指标与趋势。',
            metrics: [{ label: 'AI 可见度', value: '见证据表', evidence: ids.slice(0, 1) }],
            trend: { summary: '趋势以证据表中的斜率与波动率为准。', evidence: ids.slice(1, 2) },
            risks: [{ title: '示例风险项', severity: 'mid', detail: '仅用于验证渲染，不代表真实结论。', evidence: ids.slice(0, 1) }],
            causes: [{ point: '示例归因', basis: '示例依据', evidence: ids.slice(0, 1) }],
            actions: [{ action: '示例建议', why: '示例理由', owner: '内容', horizon: '30 天', evidence: ids.slice(0, 1) }]
          }), reasoning: '', stub: true });
        }
      }, 260);
    });
  }

  /* ---------------- 提示词 ---------------- */
  function factLines(E) {
    return E.facts.filter(function (f) { return f.kind !== 'meta'; }).map(function (f) {
      return f.id + '｜' + f.label + '｜' + f.value + '｜来源：' + f.src + '｜口径：' + (f.scope || '—');
    }).join('\n');
  }
  function metaLines(E) {
    return E.facts.filter(function (f) { return f.kind === 'meta'; }).map(function (f) {
      return f.id + '｜' + f.label + '｜' + f.value;
    }).join('\n');
  }
  function questionLines(E, n) {
    var sel = (E.derived && E.derived.platSel) || [];
    var qs = (E.N.questions || []).map(function (q) {
      var arr = (q.p || []).filter(function (x) { return !sel.length || sel.indexOf(x.c) >= 0; })
        .map(function (x) { return x.vis == null ? 0 : x.vis; });
      var avg = arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : 0;
      return { q: q.q, dim: q.dim || '', avg: avg, n: arr.length };
    }).sort(function (a, b) { return a.avg - b.avg; });
    var low = qs.slice(0, 8).map(function (x) { return '· ' + (x.q || '').slice(0, 60) + '（' + pct(x.avg, 1) + '，' + x.dim + '）'; });
    var high = qs.slice(-4).reverse().map(function (x) { return '· ' + (x.q || '').slice(0, 60) + '（' + pct(x.avg, 1) + '，' + x.dim + '）'; });
    return { low: low.slice(0, n || 8), high: high.slice(0, 4), total: qs.length };
  }

  /* 平台切片时给模型的额外口径约束：哪些数是被切过的，哪些仍是全平台 */
  function platRule(E, no) {
    var sel = (E && E.derived && E.derived.platSel) || [];
    if (!sel.length) return '';
    return '\n' + (no || 7) + ') 本次是平台切片：只统计「' + sel.join('、') + '」。可见度、首位/Top3 提及率、命中率、零可见问题、跨平台一致性都按该平台重算，' +
      '可以当作该平台的表现直接引用；但趋势斜率、平均排名、竞品得分、健康分、引用与信源结构仍是全平台口径，' +
      '写到这些数字时必须带「全平台」字样，不能让人误读成单平台值。';
  }

  function stage1Messages(E) {
    var ql = questionLines(E);
    var sys = '你是品牌 AI 可见度分析助手。你的任务是把结构化事实压缩成「分析用摘要」，只做归纳，不新增事实、不改动数字。' +
      '所有数字必须来自给定事实，并在引用处标注证据编号（如 E07）。输出必须是严格 JSON，不要输出任何解释文字。' +
      platRule(E);
    var user = [
      '## 项目元信息', metaLines(E),
      '\n## 事实清单（编号｜指标｜数值｜来源｜口径）', factLines(E),
      '\n## 平台分解', (E.N.platStats || []).map(function (p) { return p.p + '：' + pct(p.avg) + '（' + p.n + ' 条）'; }).join('；') || '无',
      '\n## 竞品', (E.N.comp || []).map(function (c) { return (c.self ? '★' : '') + c.brand + '：' + fix(c.score * 100, 2) + '（第 ' + c.rank + '）'; }).join('；') || '无',
      '\n## 引用结构', ((E.N.cite || {}).rate || []).slice(0, 5).map(function (r) { return r.name + ' ' + pct(r.pct, 1); }).join('；') || '无',
      '\n## 可见度最低的 ' + ql.low.length + ' 个问题', ql.low.join('\n') || '无',
      '\n## 可见度最高的 4 个问题', ql.high.join('\n') || '无',
      '\n## 输出格式',
      '{"digest":"200 字以内的整体判断，须含具体数值与证据编号","notable":[{"text":"值得注意的点","evidence":["E07"]}],"dataGaps":["数据缺口或不可比之处"]}',
      'notable 给 3–6 条；dataGaps 只写真实存在的缺口（如某平台无样本、趋势采样不足），没有就给空数组。'
    ].join('\n');
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }

  /* 把规则引擎的分析过程结论（确定性演算）压成可引用的编号清单，
     模型在 risks / causes / actions 里可以直接写「见 D1」「对应 A2」「按 P1」，但数值不得改写 */
  function procBrief(P) {
    if (!P) return '（分析过程未生成）';
    var L = [];
    L.push('口径：目标线 ' + P.tgtTxt + '；窗口 ' + (P.window ? P.window.f + ' ~ ' + P.window.t + '（' + P.window.days + ' 天）' : (P.scope || '—')));
    (P.steps || []).forEach(function (s) {
      L.push('步骤' + s.no + ' ' + s.title + '（' + s.k + '）：' + (s.judge || '—'));
    });
    if ((P.dx || []).length) {
      L.push('【问题诊断】编号｜级别｜标题｜实测证据｜证据编号');
      P.dx.forEach(function (x) { L.push(x.id + '｜' + (x.levelTxt || x.level) + '｜' + x.title + '｜' + x.evid + '｜' + (x.ev || []).join(' ')); });
    }
    if ((P.causes || []).length) {
      L.push('【原因分析】编号｜性质｜标题｜说明｜证据编号');
      P.causes.forEach(function (x) { L.push(x.id + '｜' + (x.tag || '—') + '｜' + x.title + '｜' + x.body + '｜' + (x.ev || []).join(' ')); });
    }
    if ((P.hyps || []).length) {
      L.push('【待验证假设】编号｜假设｜线索｜为何不能定论｜如何验证');
      P.hyps.forEach(function (x) { L.push(x.id + '｜' + x.title + '｜' + x.clue + '｜' + x.why + '｜' + x.how); });
    }
    if ((P.acts || []).length) {
      L.push('【可执行建议】编号｜优先级｜动作｜做法｜验证指标｜关联诊断｜证据编号');
      P.acts.forEach(function (x) { L.push(x.id + '｜' + x.pri + '｜' + x.action + '｜' + x.detail + '｜' + x.verify + '｜' + (x.dx || []).join(' ') + '｜' + (x.ev || []).join(' ')); });
    }
    if ((P.gaps || []).length) {
      L.push('【数据缺口】状态｜项目｜说明');
      P.gaps.forEach(function (g) { L.push('[' + g.status + ']｜' + g.item + '｜' + g.text); });
    }
    return L.join('\n');
  }

  function stage2Messages(E, digest, proc) {
    var findings = E.findings || ST.findings || [];
    var sys = '你是资深品牌策略分析师。你要基于「证据清单」「规则引擎的分析过程结论」和「摘要」写一份中文品牌分析报告，输出严格 JSON。\n' +
      '硬性规则：\n' +
      '1) 任何数字都必须来自证据清单，逐字使用，不得自行计算新数字、不得四舍五入到清单外的值；' +
      '证据里是 51.2% 就写 51.2%，不要写成 50% 或「近一半」；证据不足就写「数据不足」，不要编。\n' +
      '2) risks、causes 的每一条都必须在 evidence 里给出至少 1 个证据编号。\n' +
      '3) 规则引擎已判定的异常（ruleFindings）必须全部出现在 risks 中，可以补充解释但不能遗漏、不能改写其数值。\n' +
      '4) 结论要落到「可见度/排名/平台差异/问题结构/信源结构/竞品」这些可核查的维度上，避免空话。\n' +
      '5) 只输出 JSON，不要写任何解释、不要加代码块标记。\n' +
      '6) 简洁优先：每条说明控制在一句话内，避免把证据原样复述成长段。\n' +
      '7) 规则引擎已经完成「分析过程」（步骤判断 + 问题诊断 D1… + 原因分析 A1… + 待验证假设 H1… + 可执行建议 P1…），' +
      '并在用户消息里给出编号清单。你可以在 risks / causes / actions 正文里引用这些编号（如「见 D1」「对应 A2」「按 P1」），' +
      '引用时数值必须与清单一致；不得改写编号含义、不得编造清单里没有的编号或结论。' +
      platRule(E, 8);
    var user = [
      '## 证据清单', factLines(E),
      '\n## 摘要（上一步）', JSON.stringify(digest || {}, null, 1),
      '\n## 规则引擎判定（必须全部进入 risks）',
      findings.map(function (f, i) { return 'R' + (i + 1) + ' [' + f.level + '] ' + f.text + ' 证据：' + (f.ev || []).join(' '); }).join('\n') || '无',
      '\n## 分析过程结论（规则引擎确定性演算，已编号，可直接引用）', procBrief(proc),
      '\n## 输出 JSON 结构',
      '{\n' +
      ' "overview": "品牌概况：定位、监测范围、整体位置（120–200 字）",\n' +
      ' "metrics": [{"label":"指标名","value":"数值（照抄证据）","evidence":["E02"]}],\n' +
      ' "trend": {"summary":"趋势变化描述，含斜率与波动","evidence":["E11"]},\n' +
      ' "risks": [{"title":"风险点标题","severity":"high|mid|low","detail":"说明（可引用 D1）","evidence":["E12"]}],\n' +
      ' "causes": [{"point":"原因研判结论（可引用 A2 / H1）","basis":"依据什么事实推出","evidence":["E03"]}],\n' +
      ' "actions": [{"action":"具体动作（可关联 P1 / D1）","why":"为什么","owner":"内容|投放|产品|公关","horizon":"7天|30天|90天","evidence":["E03"]}]\n' +
      '}\n' +
      'metrics 给 4–6 条；risks 2–5 条；causes 2–4 条；actions 3–5 条。'
    ].join('\n');
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }

  /* ---------------- 主流程 ---------------- */
  function reset(keepInput) {
    ST.phase = 'idle'; ST.err = null; ST.errKind = '';
    ST.N = null; ST.E = null; ST.digest = null; ST.report = null; ST.vres = null; ST.findings = []; ST.proc = null;
    ST.degrade = false; ST.modelErr = null;
    ST.steps = []; ST.note = ''; ST.raw = null;
    if (!keepInput) ST.parsed = null;
    paintSteps();
    var out = $('agout'); if (out) out.innerHTML = '';
    var st = $('agstate'); if (st) st.innerHTML = '';
  }

  function run(opts) {
    opts = opts || {};
    if (ST.phase === 'collecting' || ST.phase === 'summarizing' || ST.phase === 'analyzing') {
      if (ST.abort) ST.abort.abort();
    }
    reset(true);
    ST.started = nowMs();

    var chain = Promise.resolve();

    /* 1. 解析 */
    if (opts.text) {
      chain = chain.then(function () {
        ST.phase = 'resolving';
        begin('parse', '解析输入');
        var p = A.parse(opts.text);
        ST.parsed = p;
        FILTERS.days = p.filters.days;
        FILTERS.range = p.filters.range;
        FILTERS.platforms = p.filters.platforms || [];
        end('parse', p.matched ? 'done' : 'fail', p.matched ? ('品牌=' + p.brand) : '未识别到品牌');
        if (!p.matched) {
          renderChips(null);
          throw errOf('nobrand', '没在这句话里识别到监控项中的品牌。可以换成品牌名，或直接从下面的列表里选一个项目。');
        }
        if (p.ambiguous) {
          ST.phase = 'pick';
          renderChips(null);
          paintPick(p.candidates);
          throw errOf('pick', '');
        }
        renderChips(p);
        return p.brandId;
      });
    } else if (opts.taskId) {
      chain = chain.then(function () {
        begin('parse', '确认项目');
        if (!opts.fromPick) ST.parsed = null;
        end('parse', 'done', opts.fromPick ? '已选候选' : '手动选择');
        return opts.taskId;
      });
    }

    /* 2. 取数 */
    chain = chain.then(function (taskId) {
      ST.taskId = taskId;
      ST.phase = 'collecting';
      renderChips(ST.parsed || chipsOfTask(taskId));
      begin('collect', '取数');
      var c = cfg();
      var useLive = !c.stub && (c.mode === 'proxy' || (c.mode === 'auto' && !!c.proxy));
      if (useLive) {
        return collectLive(taskId, c).then(function (N) {
          /* 空数据护栏：新建但未启动监测的任务没有任何样本，
           * 拿空证据去问模型只会换来一份通篇「数据不足」的报告，不如直接说清楚。 */
          if (!(N.questions || []).length && N.vis == null) {
            end('collect', 'fail', '该项目没有可用样本');
            ST.errKind = 'nodata';
            ST.err = '这个任务（' + (N.brand || '') + ' / ' + (N.name || '') +
              '）在原站还没有采到任何问答样本，可能刚建好但未启动监测。';
            paintNoData(taskId);
            throw errOf('handled', '');
          }
          end('collect', 'done', '实时 · 原站 ' + (N.questions || []).length + ' 个问题');
          return N;
        }).catch(function (e) {
          end('collect', 'fail', e.message);
          ST.errKind = 'collect';
          paintCollectError(e, taskId);
          throw errOf('handled', '');
        });
      }
      return A.snapshot(taskId).then(function (N) {
        end('collect', 'done', '快照 · ' + (N.questions || []).length + ' 个问题');
        return N;
      });
    });

    /* 3. 证据 + 规则 + 分析过程（规则引擎确定性演算） */
    chain = chain.then(function (N) {
      ST.N = N;
      var E = A.evidence(N, { days: FILTERS.days, range: FILTERS.range, platforms: FILTERS.platforms || [] });
      if (FILTERS.platforms && FILTERS.platforms.length && N.platStats && N.platStats.length) {
        E.N.platStats = N.platStats.filter(function (p) { return FILTERS.platforms.indexOf(p.p) >= 0; });
      }
      ST.E = E;
      begin('evidence', '构建证据链');
      ST.findings = A.anomalies(E);
      E.findings = ST.findings;
      begin('process', '分析过程演算');
      var tg = +cfg().target;
      if (!(tg > 0 && tg < 100)) tg = 65;
      try {
        ST.proc = A.process(N, E, { target: tg / 100 });
        E.process = ST.proc;
        end('process', 'done', ST.proc.steps.length + ' 步 · D' + ST.proc.dx.length + ' / A' + ST.proc.causes.length +
          ' / H' + ST.proc.hyps.length + ' / P' + ST.proc.acts.length);
      } catch (e) {
        ST.proc = null;
        end('process', 'fail', e && e.message || '演算失败');
      }
      end('evidence', 'done', E.facts.length + ' 条证据');
      return E;
    });

    /* 4. 摘要（模型不可用不整页失败：记下降级原因，继续走规则引擎报告） */
    chain = chain.then(function (E) {
      ST.phase = 'summarizing';
      begin('digest', '模型摘要');
      return llm(stage1Messages(E), { json: true, maxTokens: 8000, onDelta: function () {} })
        .then(function (r) {
          var j = parseJSON(r.content);
          if (!j) {
            if (r.finish === 'length') throw errOf('truncated', '摘要阶段输出被截断（达到 max_tokens 上限）');
            throw errOf('json', '摘要阶段返回的不是合法 JSON');
          }
          ST.digest = j;
          end('digest', 'done', (j.notable || []).length + ' 条要点');
          return { E: E, digest: j, failed: null };
        })
        .catch(function (e) {
          ST.modelErr = { kind: (e && e.kind) || 'unknown', msg: (e && e.message) || String(e), stage: 'digest', via: (e && e.via) || llmRoute(cfg()) };
          ST.degrade = true;
          end('digest', 'fail', shortErr(ST.modelErr));
          return { E: E, digest: null, failed: ST.modelErr };
        });
    });

    /* 5. 分析 */
    chain = chain.then(function (ctx) {
      begin('analyze', '模型研判');
      if (ctx.failed) {
        end('analyze', 'skip', '已跳过（仅规则引擎）');
        return null;
      }
      ST.phase = 'analyzing';
      var buf = 0;
      return llm(stage2Messages(ctx.E, ctx.digest, ST.proc), {
        json: true, maxTokens: 14000,
        onDelta: function (d) {
          if (d.delta) { buf += d.delta.length; var p = $('agstream'); if (p) p.textContent = '已生成 ' + buf + ' 字'; }
          if (d.reasoning) { var r = $('agthink'); if (r) { r.hidden = false; r.textContent = (r.textContent + d.reasoning).slice(-1200); } }
        }
      }).then(function (r) {
        var j = parseJSON(r.content);
        if (!j) {
          ST.raw = r.content;
          /* 推理模型的思考 token 也算 max_tokens，很容易把 JSON 写到一半被截断 */
          if (r.finish === 'length') {
            throw errOf('truncated', '模型输出在 ' + (r.content || '').length + ' 字处被截断（达到 max_tokens 上限，思考过程也占额度）');
          }
          throw errOf('json', '分析阶段返回的不是合法 JSON（已保留原文，可展开查看）');
        }
        ST.report = j;
        end('analyze', 'done', '6 段结构');
        return j;
      }).catch(function (e) {
        ST.modelErr = { kind: (e && e.kind) || 'unknown', msg: (e && e.message) || String(e), stage: 'analyze', via: (e && e.via) || llmRoute(cfg()) };
        ST.degrade = true;
        end('analyze', 'fail', shortErr(ST.modelErr));
        return null;
      });
    });

    /* 6. 校验 + 渲染（模型失败时跳过数字回查，直接渲染规则引擎报告） */
    chain = chain.then(function (r) {
      begin('validate', '数字与依据校验');
      if (!r) {
        ST.report = null;
        ST.vres = null;
        end('validate', 'skip', '仅规则引擎，无需模型数字回查');
        ST.phase = 'done';
        ST.abort = null;
        paintReport();
        return;
      }
      ST.phase = 'validating';
      ST.vres = A.validate(r, ST.E);
      end('validate', ST.vres.issues.length ? 'fail' : 'done',
        ST.vres.issues.length ? ST.vres.issues.length + ' 处待核' : ST.vres.count.cited + ' 处引用全部命中');
      ST.phase = 'done';
      ST.abort = null;
      paintReport();
    }).catch(function (e) {
      if (e && e.kind === 'handled') return;
      if (e && e.kind === 'pick') return;
      ST.phase = 'error';
      ST.err = e && e.message || String(e);
      ST.errKind = e && e.kind || 'unknown';
      paintError();
    });
  }

  /* 模型失败时的短说明（步骤条用）与完整原因（报告顶部降级提示用） */
  function shortErr(me) {
    if (!me) return '模型调用失败';
    var map = {
      nokey: '未配置模型', auth: '鉴权失败 401', quota: '额度不足 402', timeout: '调用超时',
      json: '返回非 JSON', truncated: '输出被截断', mixed: '公网页不能连本机代理',
      proxy: '连不上代理', net: '连不上模型接口'
    };
    return map[me.kind] || String(me.msg || '模型调用失败').slice(0, 46);
  }
  function degExplain(me) {
    if (!me) return '';
    var c = cfg();
    var raw = String(me.msg || '');
    if (me.kind === 'nokey') return '还没有可用的模型：未填 API Key，也没有可连的本机代理，已跳过模型摘要与研判。点「去设置」填写 Key + API 地址，或启动本机代理 node server/index.js。';
    if (me.kind === 'auth') {
      var via = me.via || llmRoute(c);
      if (via === 'proxy') {
        return '本机代理转发模型时返回 401：' + raw + '。Key / API 地址 / 模型由 server/.env 决定（DEEPSEEK_API_KEY、DEEPSEEK_BASE_URL、DEEPSEEK_MODEL），请确认三者属于同一个网关，改完重启 node server/index.js。';
      }
      var official = raw.indexOf('api.deepseek.com') >= 0 || !String(c.base || '').trim();
      if (official) {
        return '模型接口返回 401：Key 无效或已过期，且请求发往的是 DeepSeek 官方接口 api.deepseek.com（设置里「API 地址」留空即官方）。' +
          '常见原因是「Key 与 API 地址不匹配」——比如把内网网关（api.in.zhihu.com）的 Key 发给了官方。换网关时 API 地址、Key、模型名要一起换；' +
          '内网网关在线上 HTTPS 页面无法直连，请点「用本机代理页面重试」或在电脑上运行 node server/index.js 后打开 http://127.0.0.1:8787/#/agent。';
      }
      return '模型接口鉴权失败（401）：' + raw + '。请检查「API 地址」与「API Key」是否属于同一个网关。';
    }
    if (me.kind === 'net') return '连不上模型接口：' + raw + '。请检查网络、API 地址是否公网可达；内网网关请用本机代理页面 http://127.0.0.1:8787/#/agent。';
    if (me.kind === 'proxy' || me.kind === 'mixed') return raw;
    if (me.kind === 'timeout') return '模型调用超时，可点「重试模型」；推理模型耗时较长，也可以在设置里换 deepseek-chat 这类非推理模型。';
    if (me.kind === 'quota') return '模型账户额度不足，或这个 Key 没有该模型的权限：' + raw;
    if (me.kind === 'truncated') return '模型输出被截断（达到 max_tokens 上限，思考过程也占额度），可点「重试模型」，或换非推理模型。';
    return '模型调用失败（' + shortErr(me) + '）：' + raw;
  }

  /* 实时取数 */
  function collectLive(taskId, c) {
    var base = String(c.proxy || '').replace(/\/$/, '');
    return fetch(base + '/api/collect?taskId=' + encodeURIComponent(taskId), { headers: { 'Accept': 'application/json' } })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = JSON.parse(t); } catch (e) {}
          if (!r.ok || !j || j.ok === false) {
            var msg = (j && (j.error || j.message)) || ('HTTP ' + r.status);
            throw errOf(r.status === 401 ? 'auth' : 'collect', msg);
          }
          var N = A.fromLive(j.data || j);
          N.facts = (N.questions || []).length;
          return N;
        });
      })
      .catch(function (e) {
        if (e && e.message === 'Failed to fetch') throw errOf(mixedWith(base) ? 'mixed' : 'proxy', proxyFailMsg(base));
        throw e;
      });
  }

  /* ---------------- 渲染：骨架 ---------------- */
  /* 首次进入：既没有直连 Key、也没有本地代理时，先把接法讲清楚，别让人点了才撞错误卡 */
  function firstRunNotice() {
    var c = cfg();
    if (c.key || c.proxy || c.stub) return '';
    return '<div class="notice ag-first"><b>这台浏览器还没有可用的模型</b>' +
      '<p>点「开始分析」仍然会取数，并生成证据链 + 规则引擎 8 步分析过程（诊断 D / 归因 A / 假设 H / 建议 P）与完整报告；模型可用时再补充摘要与研判，模型不可用时会自动跳过模型、照常输出规则引擎报告。想启用模型有两种接法：' +
      '① 设置里填 API Key + 与之匹配的 API 地址（直连任意公网 OpenAI 兼容网关，只存在本机 localStorage，不开代理也能出报告；API 地址留空＝DeepSeek 官方，只接受官方 Key）；' +
      '② 本机跑 <code>node server/index.js</code>，打开 <code>http://127.0.0.1:8787/#/agent</code>（顺带拿到实时取数，Key 留在服务端 .env）。域名解析到内网 IP 的网关（10. / 172. / 192.168. 开头）浏览器禁止公网页面直连，只能走 ②。' +
      (location.protocol === 'https:' ? '注意：当前是公网 HTTPS 页面，浏览器不允许它访问本机地址，走 ② 请直接打开 <code>http://127.0.0.1:8787/#/agent</code>。' : '') + '</p>' +
      '<div class="ag-err-actions"><button class="btn sm" id="agfirstset">去设置</button></div></div>';
  }

  function render(root, params) {
    A.boot(S);
    ST.phase = 'idle';
    var preselect = params && params.get('task') ? +params.get('task') : null;
    var q0 = params && params.get('q') ? params.get('q') : '';

    root.innerHTML =
      '<div class="page-head fade ag-head"><div><h1>Agent 品牌分析</h1>' +
      '<p>点选品牌监控项，或用一句话描述要查的品牌；自动取全量数据 → 规则引擎 8 步分析过程（周度 / 达标结构 / 星期效应 / 条件概率 / 信源 / 平台 / 强弱题 / 交叉验证）→ 模型摘要与研判 → 带证据编号的结构化报告。</p></div>' +
      '<div class="head-actions"><button class="btn" id="agset">设置</button>' +
      '<button class="btn" id="agreset">重新分析</button></div></div>' +

      firstRunNotice() +

      '<div class="card ag-input">' +
      '<div class="ag-row">' +
      '<input id="agq" class="ag-q" type="text" autocomplete="off" ' +
      'placeholder="例如：看下海尔最近 30 天在 DeepSeek 的表现，顺便对比竞品" value="' + esc(q0) + '">' +
      '<button class="btn primary" id="aggo">开始分析</button></div>' +
      '<div class="ag-row sub"><span class="ag-cap">或选择监控项</span><span id="agpick"></span>' +
      '<span class="ag-hint">支持「近 30 天」「只看豆包」「对比竞品」等说法</span></div>' +
      '<div class="ag-chips" id="agchips"></div>' +
      '</div>' +

      '<div id="agsteps"></div>' +
      '<div id="agstate"></div>' +
      '<div id="agout"></div>';

    /* 监控项选择器 */
    var opts = S.tasks.filter(function (t) { return t.brand; }).map(function (t) {
      return { v: t.id, l: t.brand + ' · ' + t.cat, s: t.name };
    });
    var f = S.oneFilter({ icon: 'module', value: preselect || '', all: '选择监控项（288）', ph: '搜索品牌 / 项目名 / 品类…', options: opts, width: 240 },
      function (v) { if (v) { ST.parsed = null; run({ taskId: +v }); } });
    $('agpick').innerHTML = f.html;
    f.bind($('agpick'));

    $('aggo').onclick = function () {
      var q = $('agq').value.trim();
      if (!q) { $('agq').focus(); App.toast('先输入一句话，或从下面选一个监控项'); return; }
      run({ text: q });
    };
    $('agq').onkeydown = function (e) { if (e.key === 'Enter') $('aggo').click(); };
    /* 报告顶部要显示真实在跑的模型：代理模式下由服务端 .env 决定，问一次健康检查 */
    var rc0 = cfg();
    if (rc0.proxy && !ST.hmodel && llmRoute(rc0) === 'proxy' && (isLoopbackUrl(rc0.proxy) || !rc0.model)) {
      fetch(String(cfg().proxy).replace(/\/$/, '') + '/api/health')
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.model) { ST.hmodel = j.model; var el = $('agmodelname'); if (el) el.textContent = j.model; } })
        .catch(function () {});
    }
    $('agreset').onclick = function () { reset(); $('agq').value = ''; renderChips(null); };
    $('agset').onclick = openSettings;
    var fs = $('agfirstset'); if (fs) fs.onclick = openSettings;

    renderChips(null);
    if (q0) run({ text: q0 });
    else if (preselect) run({ taskId: preselect });
  }

  /* 选择型入口没有自然语言条件，用项目本身补一组条件条 */
  function chipsOfTask(id) {
    var t = S.task(id);
    if (!t) return null;
    return {
      brand: t.brand, brandId: t.id,
      filters: { label: '全部时间', platforms: [] },
      notes: []
    };
  }

  /* 条件条：把解析结果显式回显，可逐项去掉 */
  function renderChips(p) {
    var box = $('agchips');
    if (!box) return;
    if (!p) { box.innerHTML = ''; box.style.display = 'none'; return; }
    box.style.display = '';
    var items = [];
    items.push({ k: 'brand', t: '品牌：' + (p.brand || '—') + (p.brandId ? '（项目 ' + p.brandId + '）' : '') });
    items.push({ k: 'time', t: '时间：' + p.filters.label });
    if ((p.filters.platforms || []).length) items.push({ k: 'plat', t: '平台：' + p.filters.platforms.join('、') + '（指标按此重算）' });
    if ((p.filters.dims || []).length) items.push({ k: 'dim', t: '关注：' + p.filters.dims.join('、') });
    box.innerHTML = '<span class="ag-cap">已识别</span>' + items.map(function (x) {
      return '<span class="ag-chip" data-k="' + x.k + '">' + esc(x.t) + '</span>';
    }).join('') + ((p.notes || []).length ? '<span class="ag-note">' + esc(p.notes.join('；')) + '</span>' : '');
  }

  /* 多候选 */
  function paintPick(cands) {
    var box = $('agout');
    box.innerHTML = '<div class="card ag-pick"><div class="card-head"><div><h3>匹配到多个品牌</h3>' +
      '<p>选一个继续，或换个更具体的说法</p></div></div>' +
      cands.map(function (c, i) {
        return '<div class="ag-cand" data-id="' + c.id + '"><span class="nm">' + esc(c.brand) + '</span>' +
          '<span class="ct">' + esc(c.cat || '—') + '</span><span class="pj">' + esc(c.name || '') + '</span>' +
          '<span class="go">选择 →</span></div>';
      }).join('') + '</div>';
    box.querySelectorAll('.ag-cand').forEach(function (el) {
      el.onclick = function () {
        var c = cands.filter(function (x) { return String(x.id) === el.dataset.id; })[0];
        if (c && ST.parsed) {
          ST.parsed.brand = c.brand;
          ST.parsed.brandId = c.id;
          ST.parsed.ambiguous = false;
          if (!ST.parsed.filters) ST.parsed.filters = { label: '全部时间', platforms: [] };
        }
        run({ taskId: +el.dataset.id, fromPick: true });
      };
    });
  }

  /* 取数失败：按约定不自动降级，给出明确按钮 */
  function paintCollectError(e, taskId) {
    var box = $('agout');
    var mixed = e && e.kind === 'mixed';
    box.innerHTML = '<div class="card ag-err"><div class="card-head"><div><h3>' +
      (mixed ? '公网页面不能直连本机代理' : '实时取数失败') + '</h3>' +
      '<p>' + esc(e.message) + '</p></div></div>' +
      '<div class="ag-err-actions">' +
      (mixed ? '<button class="btn primary" id="aglocal">打开本地页面</button>' : '') +
      '<button class="btn" id="agretry">重试</button>' +
      '<button class="btn' + (mixed ? '' : ' primary') + '" id="agsnap">改用站内快照继续</button>' +
      '</div><p class="ag-tip">站内快照采集于 2026-12-11，报告会标注为非实时数据。</p></div>';
    if (mixed) {
      $('aglocal').onclick = function () {
        var base = String(cfg().proxy || 'http://127.0.0.1:8787').replace(/\/$/, '');
        var q = ST.parsed && ST.parsed.raw ? ST.parsed.raw : '';
        location.href = base + '/#/agent' + (q ? '?q=' + encodeURIComponent(q) : '');
      };
    }
    $('agretry').onclick = function () { run({ taskId: taskId }); };
    $('agsnap').onclick = function () {
      saveCfg({ mode: 'snapshot' });
      App.toast('已切换为站内快照模式');
      run({ taskId: taskId });
    };
  }

  /* 任务存在但没有任何样本 */
  function paintNoData(taskId) {
    var box = $('agout');
    box.innerHTML = '<div class="card ag-err"><div class="card-head"><div><h3>该项目没有可用数据</h3>' +
      '<p>' + esc(ST.err) + '</p></div></div>' +
      '<div class="ag-err-actions">' +
      '<button class="btn" id="agother">换个品牌</button>' +
      '<button class="btn primary" id="agsnap">改用站内快照继续</button>' +
      '</div><p class="ag-tip">站内快照采集于 2026-12-11；同样没有样本的项目在快照里也会显示为空。</p></div>';
    var o = $('agother');
    if (o) o.onclick = function () { reset(); };
    var s = $('agsnap');
    if (s) s.onclick = function () {
      saveCfg({ mode: 'snapshot' });
      App.toast('已切换为站内快照模式');
      run({ taskId: taskId });
    };
  }

  function paintError() {
    var kinds = {
      nokey: { t: '还没有配置模型', d: '纯前端模式填 API Key + API 地址（任意 OpenAI 兼容网关），或启动本地代理。', act: '去设置' },
      auth: { t: '鉴权失败', d: 'Key 无效、已过期，或与「API 地址」不匹配（例如把内网网关的 Key 发给了 api.deepseek.com）；代理模式下请检查及木账号密码与 server/.env。', act: '去设置' },
      quota: { t: '额度不足', d: '账户余额不足，或这个 Key 没有该模型的权限。', act: '去设置' },
      timeout: { t: '调用超时', d: '推理模型耗时较长，可重试或改用 deepseek-chat。', act: '重试' },
      json: { t: '返回格式异常', d: '模型没有按 JSON 输出。原文已保留，可展开查看后重试。', act: '重试' },
      truncated: { t: '输出被截断', d: '模型的思考过程也计入 max_tokens，这次没写完。重试一次通常能过；仍失败可在设置里换 deepseek-chat 这类非推理模型。', act: '重试' },
      proxy: { t: '连不上代理', d: ST.err, act: '去设置' },
      mixed: { t: '公网页面不能直连本机代理', d: ST.err, act: '打开本地页面' },
      net: { t: '连不上模型接口', d: ST.err, act: '去设置' },
      collect: { t: '取数失败', d: ST.err, act: '重试' },
      nodata: { t: '该项目没有可用数据', d: ST.err, act: '重新输入' },
      nobrand: { t: '没识别到品牌', d: ST.err, act: '重新输入' },
      unknown: { t: '分析失败', d: ST.err, act: '重试' }
    };
    var k = kinds[ST.errKind] || kinds.unknown;
    var box = $('agout');
    box.innerHTML = '<div class="card ag-err"><div class="card-head"><div><h3>' + esc(k.t) + '</h3>' +
      '<p>' + esc(k.d || '') + '</p></div></div>' +
      '<div class="ag-err-actions"><button class="btn primary" id="agerract">' + esc(k.act) + '</button>' +
      (ST.raw ? '<button class="btn" id="agraw">查看模型原文</button>' : '') + '</div>' +
      (ST.raw ? '<pre class="ag-raw" id="agrawbox" hidden>' + esc(ST.raw.slice(0, 4000)) + '</pre>' : '') +
      '</div>';
    var b = $('agerract');
    if (b) b.onclick = function () {
      if (k.act === '去设置') return openSettings();
      if (k.act === '重新输入') return reset();
      if (k.act === '打开本地页面') {
        /* 换成 http://127.0.0.1:8787 打开（保留当前查询文本，落地就能直接跑） */
        var base = String(cfg().proxy || 'http://127.0.0.1:8787').replace(/\/$/, '');
        var q = ST.parsed && ST.parsed.raw ? ST.parsed.raw : '';
        location.href = base + '/#/agent' + (q ? '?q=' + encodeURIComponent(q) : '');
        return;
      }
      run({ text: ST.parsed ? ST.parsed.raw : $('agq').value, taskId: ST.parsed ? null : ST.taskId });
    };
    var rb = $('agraw');
    if (rb) rb.onclick = function () { var x = $('agrawbox'); x.hidden = !x.hidden; };
  }

  /* ---------------- 渲染：报告 ---------------- */
  function evChips(ids, emptyTxt) {
    if (!ids || !ids.length) {
      var et = emptyTxt || '未标注依据';
      var tip0 = emptyTxt === '—' ? '规则引擎直接推导，无单一证据编号' : '该结论没有标注依据';
      return '<span class="ev-none" title="' + tip0 + '">' + esc(et) + '</span>';
    }
    return ids.map(function (id) {
      var f = (ST.E && ST.E.facts.filter(function (x) { return x.id === id; })[0]);
      var tip = f ? (f.label + '：' + f.value + '（' + f.src + '）') : '证据表中不存在该编号';
      return '<span class="ev-chip' + (f ? '' : ' bad') + '" data-ev="' + esc(id) + '" title="' + esc(tip) + '">' + esc(id) + '</span>';
    }).join('');
  }

  function paintReport() {
    var E = ST.E, r = ST.report || {}, v = ST.vres, deg = !!ST.degrade;
    var m = E.meta;
    var d = E.derived;
    var winLabel = E.win ? S.dateLabel(E.win) : '整段监测窗口';
    var srcBadge = m.mode === 'live'
      ? '<span class="tag green">实时数据</span>'
      : '<span class="tag amber">站内快照 2026-12-11</span>';
    if (cfg().stub) srcBadge += '<span class="tag red">本地桩·未调用模型</span>';
    if (deg) srcBadge += '<span class="tag amber">仅规则引擎 · 未调用模型</span>';

    var visF = E.facts.filter(function (f) { return f.label === 'AI 可见度'; })[0] || {};
    var rankF = E.facts.filter(function (f) { return f.label === '平均排名'; })[0] || {};
    var peerF = E.facts.filter(function (f) { return /同品类均值/.test(f.label); })[0] || {};
    var slopeTxt = d.slope == null ? '数据不足' : (d.slope > 0 ? '上升 ' : (d.slope < 0 ? '下滑 ' : '平稳 ')) + (d.slope * 100).toFixed(2) + 'pp/日';

    var html = '';

    /* 顶部信息条 */
    html += '<div class="card ag-meta">' +
      '<div class="ag-meta-main"><b>' + esc(m.brand) + '</b><span>' + esc(m.name) + '</span>' +
      '<span class="tag grey">' + esc(m.cat) + '</span>' + srcBadge +
      ((d.platSel && d.platSel.length) ? '<span class="tag grey">只看 ' + esc(d.platSel.join('、')) + '</span>' : '') + '</div>' +
      '<div class="ag-meta-sub">监测窗口 ' + esc(m.window || '—') + ' ｜ 输出时间长度 ' + esc(winLabel) +
      (E.win ? '（' + E.win.f + ' ~ ' + E.win.t + '）' : '') +
      ' ｜ 模型 <span id="agmodelname">' + esc(cfg().stub ? '本地桩' : (deg ? '未参与（模型失败）' : (llmRoute(cfg()) === 'proxy' && isLoopbackUrl(cfg().proxy) ? (ST.hmodel || '—') : (cfg().model || ST.hmodel || '—')))) + '</span> ｜ 生成于 ' + md() + '</div>' +
      '<div class="ag-meta-actions"><button class="btn sm" id="agexp">导出 Markdown</button>' +
      '<button class="btn sm" id="agprint">打印 / PDF</button>' +
      '<button class="btn sm ghost" id="agev">证据表（' + E.facts.length + '）</button></div></div>';

    /* 模型失败降级提示（分析过程与 D/A/H/P 已由规则引擎算出，不依赖模型） */
    if (deg) {
      html += '<div class="notice ag-vb warn ag-deg" id="agdeg"><div style="flex:1">' +
        '<b>模型未参与：以下报告由规则引擎基于证据链自动生成（8 步分析过程 + 诊断 D / 归因 A / 假设 H / 建议 P + 缺失口径）</b>' +
        '<p>' + esc(degExplain(ST.modelErr)) + '</p>' +
        '<p class="ag-tip2">模型摘要、模型补充风险 / 归因 / 建议本次从略；下方的分析过程、诊断、归因、假设与建议均为确定性演算结果，可直接使用或导出 Markdown。修复模型配置后点「重试模型」即可补全模型章节。</p>' +
        '<div class="ag-err-actions">' +
        (location.protocol === 'https:' ? '<button class="btn sm primary" id="agdeglocal">用本机代理页面重试（推荐）</button>' : '') +
        '<button class="btn sm' + (location.protocol === 'https:' ? '' : ' primary') + '" id="agdegretry">重试模型</button>' +
        '<button class="btn sm" id="agdegset">去设置</button>' +
        (ST.raw ? '<button class="btn sm" id="agraw">查看模型原文</button>' : '') +
        '</div>' +
        (ST.raw ? '<pre class="ag-raw" id="agrawbox" hidden>' + esc(ST.raw.slice(0, 4000)) + '</pre>' : '') +
        '</div></div>';
    }

    /* 校验条 */
    if (v) {
      if (v.issues.length) {
        html += '<div class="notice ag-vb warn"><b>校验发现 ' + v.issues.length + ' 处待核</b>' +
          '<ul>' + v.issues.slice(0, 6).map(function (x) { return '<li>' + esc(x.msg) + '</li>'; }).join('') + '</ul>' +
          '<p class="ag-tip">报告照常展示，但上述数字/引用未在证据表中找到对应项，请勿直接对外引用。</p></div>';
      } else {
        html += '<div class="notice ag-vb ok"><b>校验通过</b>：' + v.count.facts + ' 条证据、' + v.count.cited +
          ' 处引用，报告中的百分比 / pp / 排名均能在证据表中找到对应数值。</div>';
      }
    }

    /* 01 概况（模型未参与时用规则引擎概况兜底） */
    var ovHtml;
    if (r.overview) {
      ovHtml = fmtText(r.overview);
    } else {
      var ovAuto = '（规则引擎生成，未调用模型）「' + (m.brand || '') + (m.name ? ' · ' + m.name : '') + '」在' +
        (m.window || '监测窗口') + '：AI 可见度 ' + (visF.value || '—') + (visF.id ? '（' + visF.id + '）' : '') +
        '，平均排名 ' + (rankF.value || '—') + (rankF.id ? '（' + rankF.id + '）' : '') +
        (peerF && peerF.value ? '，同品类均值 ' + peerF.value + (peerF.id ? '（' + peerF.id + '）' : '') : '') +
        '；趋势' + slopeTxt + '。';
      ovHtml = fmtText(ovAuto);
    }
    html += sec('01', '品牌概况', 'Brand Overview',
      '<p class="ag-p">' + ovHtml + '</p>' +
      '<div class="ag-facts">' +
      kv('项目', m.name) + kv('品类', m.cat) + kv('监测窗口', m.window || '—') +
      kv('平台', (d.platSel && d.platSel.length)
        ? d.platSel.join('、') + '（切片）｜全平台 ' + (m.platforms || []).length + ' 个'
        : ((m.platforms || []).join('、') || '—')) + kv('数据来源', m.sourceTag) +
      '</div>');

    /* 02 指标 */
    var platTip = (d.platSel && d.platSel.length) ? '（' + d.platSel.join('、') + '）' : '';
    var kpis = [
      ['AI 可见度' + platTip, visF.value || '—', ''],
      ['平均排名' + (platTip ? '（全平台）' : ''), rankF.value || '—', ''],
      ['品类均值', peerF.value || '无可比样本', ''],
      ['趋势' + (platTip ? '（全平台）' : ''), slopeTxt, '']
    ];
    var metricRows = (r.metrics || []).length ? r.metrics.map(function (x) {
      return '<tr><td>' + esc(x.label) + '</td><td><b>' + esc(x.value) + '</b></td><td>' + evChips(x.evidence) + '</td></tr>';
    }).join('') : (function () {
      /* 降级时直接从证据表挑关键事实，数字与证据表严格一致 */
      var autoFacts = [];
      ['AI 可见度', '首位提及率', 'Top3 提及率', '平均排名', '问题命中率', '同品类均值', '健康分', '可见度趋势', '波动率'].forEach(function (lb) {
        var f = E.facts.filter(function (x) { return x.label === lb || x.label.indexOf(lb) === 0; })[0];
        if (f && !autoFacts.some(function (x) { return x.id === f.id; })) autoFacts.push(f);
      });
      return autoFacts.map(function (f) {
        return '<tr><td>' + esc(f.label) + '</td><td><b>' + esc(f.value) + '</b></td><td>' + evChips([f.id]) + '</td></tr>';
      }).join('');
    })();
    html += sec('02', '关键指标', 'Key Metrics',
      '<div class="ag-kpis">' + kpis.map(function (k) {
        return '<div class="ag-kpi"><div class="lb">' + esc(k[0]) + '</div><div class="vl">' + esc(k[1]) + '</div></div>';
      }).join('') + '</div>' +
      (metricRows
        ? '<table class="tbl ag-tbl"><thead><tr><th style="width:26%">指标</th><th style="width:34%">数值</th><th>依据</th></tr></thead><tbody>' + metricRows + '</tbody></table>'
        : '<p class="ag-p">模型指标解读未生成，原始事实见文末证据表（' + E.facts.length + ' 条）。</p>'));

    /* 03 趋势 */
    var pts = (E.N.trends || {}).vis || [];
    if (E.win) pts = pts.filter(function (p) { return p.d >= E.win.f && p.d <= E.win.t; });
    var trendHtml;
    if (r.trend && r.trend.summary) {
      trendHtml = fmtText(r.trend.summary) + ' ' + evChips(r.trend.evidence);
    } else {
      var tf = E.facts.filter(function (x) { return x.label === '可见度趋势'; })[0];
      var vf = E.facts.filter(function (x) { return /^波动率/.test(x.label); })[0];
      trendHtml = '<span class="ag-tip2">模型趋势解读未生成。规则引擎：' +
        esc(tf ? tf.value : slopeTxt) + (vf ? '；' + esc(vf.label + ' ' + vf.value) : '') + '</span> ' +
        evChips([tf && tf.id, vf && vf.id].filter(Boolean), '—');
    }
    html += sec('03', '趋势变化', 'Trend',
      '<p class="ag-p">' + trendHtml + '</p>' +
      '<div class="ag-chart" id="agtrend"></div>' +
      '<div class="ag-legend"><span><i style="background:#2b6cf0"></i>AI 可见度</span>' +
      '<span class="ag-tip2">' + (E.win ? '已按 ' + winLabel + ' 截取' : '整段监测窗口') + '，共 ' + pts.length + ' 个采样点</span></div>');

    /* ---------- 04 分析过程（规则引擎确定性演算：步骤表 / 小图 / 判断 / 证据） ---------- */
    var P = ST.proc;
    html += sec('04', '分析过程', 'Analysis Process', procHtml(P));

    /* ---------- 05 问题诊断：确定性 D 表 + 规则异常信号 + 模型补充风险 ---------- */
    var dxHtml = '';
    if (P && (P.dx || []).length) {
      dxHtml += '<div class="tbl-scroll"><table class="tbl ag-tbl ag-dxtbl"><thead><tr>' +
        '<th style="width:6%">编号</th><th style="width:21%">诊断</th><th style="width:31%">实测证据</th>' +
        '<th style="width:18%">影响</th><th style="width:7%">级别</th><th>依据</th></tr></thead><tbody>' +
        P.dx.map(function (x) {
          return '<tr id="ag-d-' + esc(x.id) + '" class="ag-hit lv-' + esc(x.level || '') + '">' +
            '<td><b class="ag-id">' + esc(x.id) + '</b></td>' +
            '<td><b>' + esc(x.title) + '</b>' + (x.tag ? ' <span class="tag grey">' + esc(x.tag) + '</span>' : '') + '</td>' +
            '<td>' + esc(x.evid) + '</td>' +
            '<td>' + esc(x.impact) + '</td>' +
            '<td><span class="ag-lv ' + esc(x.level || '') + '">' + esc(x.levelTxt || x.level || '—') + '</span></td>' +
            '<td>' + evChips(x.ev, '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    } else if (P) {
      dxHtml += '<p class="ag-p">本区间未触发诊断规则。</p>';
    }
    /* 模型被要求「规则结论必须全部出现在 risks」里，很容易与规则卡 / D 表重复：
       模型卡只保留不是复述规则或 D 诊断的补充项 */
    var ruleHtml = (ST.findings || []).map(function (f) {
      return '<div class="ag-risk ' + f.level + '"><span class="bd">规则</span>' +
        '<div class="tx"><b>' + esc(f.text) + '</b><div class="ev">' + evChips(f.ev) + '</div></div></div>';
    }).join('');
    var same = function (a, b) {
      var n = function (s) { return String(s || '').replace(/[\s，。、；：（）()「」“”"']/g, '').slice(0, 14); };
      var x = n(a), y = n(b);
      return !!x && !!y && (x === y || x.indexOf(y) === 0 || y.indexOf(x) === 0);
    };
    var dxTitles = ((P && P.dx) || []).map(function (x) { return x.title; });
    var modelHtml = (r.risks || []).filter(function (x) {
      return !(ST.findings || []).some(function (f) { return same(x.title, f.text) || same(x.detail, f.text); }) &&
        !dxTitles.some(function (t) { return same(x.title, t); });
    }).map(function (x) {
      return '<div class="ag-risk ' + (x.severity || 'mid') + '"><span class="bd">模型</span>' +
        '<div class="tx"><b>' + esc(x.title) + '</b><p>' + fmtText(x.detail) + '</p><div class="ev">' + evChips(x.evidence) + '</div></div></div>';
    }).join('');
    var diagExtra = '';
    if (ruleHtml) diagExtra += '<div class="ag-subh">规则引擎异常信号</div>' + ruleHtml;
    if (modelHtml) diagExtra += '<div class="ag-subh">模型补充风险研判</div>' + modelHtml;
    html += sec('05', '问题诊断', 'Diagnosis',
      dxHtml + (diagExtra || (dxHtml ? '' : '<p class="ag-p">' + (deg ? '未触发诊断规则（模型未参与）。' : '未触发诊断规则，模型也未给出风险项。') + '</p>')));

    /* ---------- 06 原因分析：A 卡 + 模型归因 + 待验证假设 H ---------- */
    var causeList = (P && P.causes) || [];
    var causeHtml = causeList.length ? causeList.map(function (x) {
      var tg = String(x.tag || '');
      var tcls = /相关|推论|假设/.test(tg) ? 'rel' : 'obs';
      return '<div class="ag-acard ag-hit" id="ag-a-' + esc(x.id) + '">' +
        '<div class="ag-acard-h"><span class="ag-id">' + esc(x.id) + '</span>' +
        '<span class="ag-atag ' + tcls + '">' + esc(tg || '—') + '</span><b>' + esc(x.title) + '</b></div>' +
        '<p>' + esc(x.body) + '</p><div class="ev">' + evChips(x.ev, '—') + '</div></div>';
    }).join('') : '<p class="ag-p">' + (P ? '未形成可列的归因项。' : '分析过程未生成，归因不可用。') + '</p>';
    var modelCauses = (r.causes || []).map(function (x, i) {
      return '<div class="ag-cause"><span class="no">' + (i + 1) + '</span><div class="tx">' +
        '<b>' + fmtText(x.point) + '</b><p>依据：' + fmtText(x.basis) + '</p><div class="ev">' + evChips(x.evidence) + '</div></div></div>';
    }).join('');
    var hypHtml = (P && (P.hyps || []).length) ? '<div class="ag-subh">待验证假设（线索成立，但现有数据不能定论）</div>' +
      '<div class="tbl-scroll"><table class="tbl ag-tbl ag-hyptbl"><thead><tr>' +
      '<th style="width:6%">编号</th><th style="width:24%">假设</th><th style="width:24%">线索</th><th style="width:22%">为何不能定论</th><th>如何验证</th></tr></thead><tbody>' +
      P.hyps.map(function (x) {
        return '<tr id="ag-h-' + esc(x.id) + '" class="ag-hit"><td><b class="ag-id">' + esc(x.id) + '</b></td><td><b>' + esc(x.title) + '</b></td>' +
          '<td>' + esc(x.clue) + '</td><td>' + esc(x.why) + '</td><td>' + esc(x.how) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '';
    html += sec('06', '原因分析', 'Causes', causeHtml +
      (modelCauses ? '<div class="ag-subh">模型归因研判</div>' + modelCauses : '') + hypHtml);

    /* ---------- 07 改进建议：确定性 P 表 + 模型行动建议 ---------- */
    var pacts = (P && P.acts) || [];
    var pactHtml = pacts.length ? '<div class="tbl-scroll"><table class="tbl ag-tbl ag-pactbl"><thead><tr>' +
      '<th style="width:6%">编号</th><th style="width:6%">优先级</th><th style="width:10%">时间窗</th><th style="width:16%">动作</th>' +
      '<th style="width:26%">做法</th><th style="width:17%">验证指标</th><th style="width:6%">关联</th><th>依据</th></tr></thead><tbody>' +
      pacts.map(function (x) {
        return '<tr id="ag-p-' + esc(x.id) + '" class="ag-hit">' +
          '<td><b class="ag-id">' + esc(x.id) + '</b></td>' +
          '<td><span class="ag-pri ' + esc(String(x.pri || '').toLowerCase()) + '">' + esc(x.pri || '—') + '</span></td>' +
          '<td>' + esc(x.horizon || '—') + '</td><td><b>' + esc(x.action) + '</b></td>' +
          '<td>' + esc(x.detail) + '</td><td>' + esc(x.verify) + '</td>' +
          '<td>' + ((x.dx || []).length ? x.dx.map(function (id) {
            return '<span class="ag-ref" data-ref="' + esc(id) + '" title="定位到 ' + esc(id) + '">' + esc(id) + '</span>';
          }).join(' ') : '—') + '</td>' +
          '<td>' + evChips(x.ev, '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="ag-p">' + (P ? '未生成建议项。' : '分析过程未生成，建议不可用。') + '</p>';
    var modelActs = (r.actions || []).map(function (x, i) {
      return '<div class="ag-act"><span class="no">' + (i + 1) + '</span><div class="tx">' +
        '<b>' + fmtText(x.action) + '</b><p>' + fmtText(x.why) + '</p>' +
        '<div class="ag-tags"><span class="tag blue">' + esc(x.owner || '—') + '</span>' +
        '<span class="tag grey">' + esc(x.horizon || '—') + '</span>' + evChips(x.evidence) + '</div>' +
        '</div></div>';
    }).join('');
    html += sec('07', '改进建议', 'Actions', pactHtml +
      (modelActs ? '<div class="ag-subh">模型行动建议</div>' + modelActs : ''));

    /* ---------- 08 缺失与口径 ---------- */
    var gapRows = (P && P.gaps ? P.gaps.slice() : []);
    ((ST.digest && ST.digest.dataGaps) || []).forEach(function (g) {
      if (g && !gapRows.some(function (x) { return same(x.text, g); })) gapRows.push({ item: '模型标注', status: '模型提示', text: String(g) });
    });
    if (deg) {
      gapRows.push({ item: '模型研判', status: '缺失', text: '本次未调用模型（' + shortErr(ST.modelErr) + '），报告仅包含规则引擎结果：模型摘要、模型补充风险 / 归因 / 建议未生成。' });
    }
    var gapHtml = gapRows.length ? '<div class="tbl-scroll"><table class="tbl ag-tbl ag-gaptbl"><thead><tr>' +
      '<th style="width:16%">项目</th><th style="width:10%">状态</th><th>说明</th></tr></thead><tbody>' +
      gapRows.map(function (g) {
        var stt = String(g.status || '');
        var c = stt === '缺失' ? 'bad' : (stt === '口径提示' ? 'part' : '');
        return '<tr' + (c ? ' class="' + c + '"' : '') + '><td><b>' + esc(g.item) + '</b></td>' +
          '<td><span class="ag-gap ' + (stt === '缺失' ? 'miss' : 'warn') + '">' + esc(stt || '—') + '</span></td>' +
          '<td>' + esc(g.text) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="ag-p">没有记录到数据缺失或口径限制。</p>';
    html += sec('08', '缺失与口径', 'Data Gaps', gapHtml);

    /* 证据表 */
    html += '<div class="card ag-evcard" id="agevbox"><div class="card-head"><div><h3>数据来源与证据表</h3>' +
      '<p>' + esc(m.sourceTag) + ' ｜ 报告中的 E 编号对应下表，点击报告中任意编号可定位到行</p></div></div>' +
      '<div class="tbl-scroll"><table class="tbl ag-tbl"><thead><tr><th style="width:8%">编号</th><th style="width:22%">事实</th>' +
      '<th style="width:30%">数值</th><th style="width:22%">来源</th><th>口径</th></tr></thead><tbody>' +
      E.facts.map(function (f) {
        return '<tr id="ev-' + f.id + '"><td><b>' + f.id + '</b></td><td>' + esc(f.label) + '</td>' +
          '<td>' + esc(f.value) + '</td><td class="src">' + esc(f.src) + '</td><td class="src">' + esc(f.scope || '—') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';

    $('agout').innerHTML = html;

    /* 图表 */
    if (window.Chart && pts.length) {
      Chart.line($('agtrend'), {
        h: 190, zero: true,
        series: [{
          name: 'AI 可见度', color: '#2b6cf0',
          points: pts.map(function (p) { return { x: p.d, y: p.v }; })
        }],
        yFmt: function (v) { return (v * 100).toFixed(0) + '%'; },
        xFmt: function (d2) { return String(d2).slice(5); }
      });
    } else if ($('agtrend')) {
      $('agtrend').innerHTML = '<div class="empty"><b>无趋势数据</b>该项目在所选区间内没有采样点</div>';
    }

    /* 分析过程小图 */
    drawPCharts(P);

    /* D / A / H / P 编号跳转 */
    document.querySelectorAll('#agout .ag-ref').forEach(function (el) {
      el.onclick = function () {
        var ref = el.dataset.ref || '';
        var map = { D: 'ag-d-', A: 'ag-a-', H: 'ag-h-', P: 'ag-p-' };
        var t = document.getElementById((map[ref.charAt(0)] || '') + ref);
        if (!t) return;
        t.scrollIntoView({ behavior: 'smooth', block: 'center' });
        t.classList.remove('hl'); void t.offsetWidth; t.classList.add('hl');
      };
    });

    /* 证据跳转 */
    document.querySelectorAll('#agout .ev-chip').forEach(function (el) {
      el.onclick = function () {
        var id = el.dataset.ev;
        var row = document.getElementById('ev-' + id);
        if (!row) { App.toast('证据表中没有 ' + id); return; }
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.remove('hl'); void row.offsetWidth; row.classList.add('hl');
      };
    });
    $('agev').onclick = function () { $('agevbox').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    $('agexp').onclick = function () {
      dl(A.markdown(r, E, ST.digest, v, ST.proc), (m.brand || 'brand') + '-AI分析报告.md', 'text/markdown');
    };
    $('agprint').onclick = function () { window.print(); };
    if ($('agdegretry')) $('agdegretry').onclick = function () {
      run({ text: ST.parsed && ST.parsed.raw ? ST.parsed.raw : $('agq').value, taskId: ST.parsed ? null : ST.taskId });
    };
    if ($('agdegset')) $('agdegset').onclick = openSettings;
    if ($('agdeglocal')) $('agdeglocal').onclick = function () {
      var q = ST.parsed && ST.parsed.raw ? ST.parsed.raw : '';
      var base = isLoopbackUrl(cfg().proxy) ? String(cfg().proxy).replace(/\/+$/, '') : 'http://127.0.0.1:8787';
      location.href = base + '/#/agent' + (ST.taskId ? '?task=' + ST.taskId : (q ? '?q=' + encodeURIComponent(q) : ''));
    };
    if ($('agraw')) $('agraw').onclick = function () { var x = $('agrawbox'); if (x) x.hidden = !x.hidden; };
  }

  function sec(no, cn, en, body) {
    return '<div class="card ag-sec"><div class="ag-sec-head"><span class="no">' + no + '</span>' +
      '<h3>' + cn + '</h3><span class="en">' + en + '</span></div>' + (body || '') + '</div>';
  }
  function kv(k, v) {
    return '<div class="ag-kv"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>';
  }

  /* ---------------- 渲染：分析过程（规则引擎确定性演算） ---------------- */
  function ptbl(title, cols, rows, emptyTxt) {
    var h = title ? '<div class="ag-ptbl-t">' + esc(title) + '</div>' : '';
    if (!rows || !rows.length) return h + '<div class="ag-pempty">' + esc(emptyTxt || '无数据') + '</div>';
    return h + '<div class="tbl-scroll"><table class="tbl ag-tbl ag-ptbl"><thead><tr>' +
      cols.map(function (c, i) { return '<th' + (i === 0 ? ' class="k"' : '') + '>' + esc(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (r) {
        var cls = r.cls ? ' class="' + esc(r.cls) + '"' : '';
        return '<tr' + cls + '>' + (r.c || []).map(function (x, i) {
          return '<td' + (i === 0 ? ' class="k"' : '') + '>' + esc(x) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function pstepHtml(s) {
    var h = '<div class="ag-pstep" id="ag-step-' + esc(s.k || '') + '">' +
      '<div class="ag-pstep-h"><span class="ag-pstep-no">' + esc(String(s.no == null ? '' : s.no)) + '</span>' +
      '<h4>' + esc(s.title || '') + '</h4>' +
      ((s.miss && s.miss.length) ? '<span class="ag-miss">' + esc(s.miss.join(' · ')) + '</span>' : '') +
      '<span class="ag-pstep-k">' + esc(s.k || '') + '</span></div>' +
      '<div class="ag-how"><b>怎么算</b><span>' + esc(s.how || '') + '</span></div>';
    function cbox(type) {
      return '<div class="ag-pchart" data-chart="' + esc(type) + '"></div>';
    }
    if (s.tables && s.tables.length) {
      s.tables.forEach(function (t) {
        h += ptbl(t.title, t.cols || [], t.rows, t.empty);
        if (t.chart) h += cbox(t.chart);
      });
    } else if (s.cols && s.rows) {
      h += ptbl('', s.cols, s.rows, '');
      if (s.chart) h += cbox(s.chart);
    }
    h += '<div class="ag-judge"><b>判断</b><span>' + esc(s.judge || '—') + '</span></div>' +
      '<div class="ag-pstep-f"><span class="lb">证据</span>' + evChips(s.ev, '—') + '</div></div>';
    return h;
  }

  function procHtml(P) {
    if (!P) return '<p class="ag-p">分析过程本次未能生成（规则引擎演算异常），下方仍展示模型报告与证据表。</p>';
    var d = P.derived || {};
    var tot = d.total || {};
    var st = d.streak || {};
    var tiles = [
      ['全期加权可见度', tot.days ? pct(tot.vis) : '—', tot.days ? (tot.hits + '/' + tot.n + ' 条 · ' + tot.days + ' 天') : '无趋势数据'],
      ['达标天数', tot.days ? (tot.ok + ' / ' + tot.days) : '—', '目标线 ' + (P.tgtTxt || '—')],
      ['最长连续达标', st.max != null ? (st.max + ' 天') : '—',
        (st.maxRange ? String(st.maxRange).replace('~', ' ~ ') : '—') + (st.tail != null ? ' · 当前连续 ' + st.tail + ' 天' : '')],
      ['未达标日缺口=1', d.failDays ? (d.gap1 != null ? (d.gap1 + ' / ' + d.failDays) : '—') : '—',
        d.failDays ? ('占未达标日 ' + (d.gap1 != null ? pct(d.gap1 / d.failDays, 1) : '—') + (d.typical != null ? ' · 典型值 ' + pct(d.typical, 1) : '')) : '区间内无未达标日']
    ];
    var h = '<div class="ag-pmeta">' +
      '<span class="tag blue">目标线 ' + esc(P.tgtTxt || '—') + '</span>' +
      '<span class="tag grey">窗口 ' + esc(P.scope || '—') + (P.window && P.window.days ? '（' + P.window.days + ' 天）' : '') + '</span>' +
      (P.scopeTag && P.scopeTag !== P.scope ? '<span class="tag amber">' + esc(String(P.scopeTag).replace(P.scope || '', '').replace(/^｜/, '')) + '</span>' : '') +
      '<span class="ag-tip2">规则引擎对同一份证据确定性演算：先算数、再判断，每条判断都挂证据编号；D / A / H / P 编号可在正文与导出中互相引用</span></div>' +
      '<div class="ag-kpis ag-ptiles">' + tiles.map(function (t) {
        return '<div class="ag-kpi"><div class="lb">' + esc(t[0]) + '</div><div class="vl">' + esc(t[1]) + '</div><div class="sub">' + esc(t[2]) + '</div></div>';
      }).join('') + '</div>';
    (P.steps || []).forEach(function (s) { h += pstepHtml(s); });
    return h;
  }

  /* 过程小图：周度柱（绿=达标 / 红=未达标 / 淡=首尾残周）、星期条形、信源 Top10 条形 */
  function drawPCharts(P) {
    if (!window.Chart || !P) return;
    var d = P.derived || {};
    var tgt = P.target || 0.65;
    var boxes = document.querySelectorAll('#agout .ag-pchart[data-chart]');
    if (!boxes.length) return;
    boxes.forEach(function (el) {
      var type = el.dataset.chart;
      if (type === 'weekly') {
        var items = (d.weeks || []).map(function (w) {
          var v = w.vis == null ? 0 : w.vis;
          return { label: w.label, value: v, dim: w.kind === 'pre' || w.kind === 'tail', color: v >= tgt ? '#0f9d58' : '#d93b3b' };
        });
        Chart.columns(el, items, {
          h: 150,
          yFmt: function (v) { return (v * 100).toFixed(0) + '%'; },
          fmt: function (v) { return (v * 100).toFixed(2) + '%'; },
          empty: '无周度序列'
        });
      } else if (type === 'weekday') {
        var wd = (d.weekday || []).filter(function (w) { return w.vis != null; }).map(function (w) {
          return { label: w.name, value: w.vis, color: w.vis >= tgt ? '#0f9d58' : '#d93b3b' };
        });
        Chart.bars(el, wd, {
          max: 1,
          fmt: function (v) { return (v * 100).toFixed(2) + '%'; },
          empty: '无星期数据'
        });
      } else if (type === 'cite') {
        var top = ((d.cite && d.cite.top) || []).slice(0, 10).map(function (x, i) {
          return { label: x.name, value: x.pct, color: i === 0 ? '#d93b3b' : '#2b6cf0' };
        });
        Chart.bars(el, top, {
          fmt: function (v) { return (v * 100).toFixed(2) + '%'; },
          empty: '无信源数据'
        });
      }
    });
  }

  function fmtText(s) {
    if (!s) return '—';
    var t = esc(s);
    t = t.replace(/E\d{2}/g, function (id) {
      return '<span class="ev-chip" data-ev="' + id + '">' + id + '</span>';
    });
    var P = ST.proc;
    if (P) {
      var refs = {};
      (P.dx || []).forEach(function (x) { refs[x.id] = 1; });
      (P.causes || []).forEach(function (x) { refs[x.id] = 1; });
      (P.hyps || []).forEach(function (x) { refs[x.id] = 1; });
      (P.acts || []).forEach(function (x) { refs[x.id] = 1; });
      t = t.replace(/([^A-Za-z0-9]|^)([DAHP][1-9])(?![0-9])/g, function (m, a, b) {
        if (!refs[b]) return m;
        return a + '<span class="ag-ref" data-ref="' + b + '" title="定位到 ' + b + '">' + b + '</span>';
      });
    }
    return t.replace(/\n/g, '<br>');
  }

  function dl(text, name, mime) {
    var b = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1200);
  }

  /* ---------------- 设置面板 ---------------- */
  function openSettings() {
    var c = cfg();
    var wrap = App.modal('Agent 设置', '' +
      '<div class="ag-form">' +
      '<label>运行模式</label>' +
      '<div class="seg" id="agmode"><button data-m="auto" class="' + (c.mode === 'auto' ? 'on' : '') + '">自动</button>' +
      '<button data-m="proxy" class="' + (c.mode === 'proxy' ? 'on' : '') + '">代理（实时）</button>' +
      '<button data-m="snapshot" class="' + (c.mode === 'snapshot' ? 'on' : '') + '">纯前端（快照）</button></div>' +
      '<p class="ag-tip">' + (isLocalHost() ? '当前页面由本机代理托管：自动模式会优先走本机代理（实时取数与模型都使用 server/.env），浏览器里残留的直连 Key / API 地址不会再生效。' : '自动：能连上代理就走实时，否则用站内快照；模型优先直连（填了 Key + API 地址时），没填 Key 或直连 401 时自动改走可用的代理。') + '</p>' +

      '<label>代理地址</label>' +
      '<input id="agproxy" class="ag-in" value="' + esc(c.proxy) + '" placeholder="http://127.0.0.1:8787">' +

      '<label>API 地址（纯前端直连时用，留空走官方 api.deepseek.com）</label>' +
      '<input id="agbase" class="ag-in" value="' + esc(c.base) + '" placeholder="https://api.in.zhihu.com/v1">' +
      '<p class="ag-tip">OpenAI 兼容网关都行：地址已带 <code>/v1</code> 就不再重复拼，换网关时 Key 与模型名要跟着换。留空＝DeepSeek 官方（只接受官方 Key）；把内网网关（如 <code>api.in.zhihu.com</code>）的 Key 发到官方地址会返回 401。域名解析到内网 IP（10. / 172. / 192.168. 开头）的网关，浏览器会禁止公网页面直连，请改用本机代理（本机跑 <code>node server/index.js</code> 后打开 <code>http://127.0.0.1:8787/#/agent</code>）。模型连不上时报告不会整页失败，会自动降级为仅规则引擎报告。</p>' +

      '<label>API Key（纯前端直连时用）</label>' +
      '<input id="agkey" class="ag-in" type="password" value="' + esc(c.key) + '" placeholder="sk-...">' +
      '<p class="ag-tip">只存在本机 localStorage，不会写入仓库；代理模式下 Key 放服务端 .env，这里留空。</p>' +

      '<label>模型（代理模式留空则用服务端 MODEL）</label>' +
      '<input id="agmodel" class="ag-in" list="agmodellist" value="' + esc(c.model) + '" placeholder="deepseek-chat">' +
      '<datalist id="agmodellist">' +
      '<option value="deepseek-chat"></option><option value="deepseek-reasoner"></option>' +
      '<option value="deepseek-flash"></option><option value="gpt-6-luna"></option>' +
      '<option value="qwen-3p8-flash"></option><option value="hy4-flash"></option>' +
      '</datalist>' +

      '<label>达标目标线（%，用于分析过程的达标判定，默认 65）</label>' +
      '<input id="agtarget" class="ag-in" type="number" min="1" max="99" step="1" value="' + esc(c.target == null ? 65 : c.target) + '" placeholder="65">' +
      '<p class="ag-tip">只影响「分析过程」里的达标天数、缺口分布、薄弱星期与诊断/建议判定，不改变证据表里的原始数值；修改后需重新分析才生效。</p>' +

      '<label class="ag-check"><input type="checkbox" id="agstub"' + (c.stub ? ' checked' : '') + '> 本地桩（仅调试界面，不调用模型）</label>' +
      '</div>' +
      '<div class="ag-form-act"><button class="btn" id="agtest">测试代理</button>' +
      '<button class="btn primary" id="agsave">保存</button></div>' +
      '<div id="agtestout" class="ag-tip"></div>');

    var mode = c.mode;
    document.querySelectorAll('#agmode button').forEach(function (b) {
      b.onclick = function () {
        mode = b.dataset.m;
        document.querySelectorAll('#agmode button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
    });
    $('agtest').onclick = function () {
      var base = $('agproxy').value.replace(/\/$/, '');
      $('agtestout').textContent = '正在连接 ' + base + ' …';
      fetch(base + '/api/health').then(function (r) { return r.json(); }).then(function (j) {
        $('agtestout').innerHTML = '代理可用：模式 ' + esc(j.mode || '—') + '，模型 ' + esc(j.model || '—') +
          (j.base ? '（' + esc(j.base) + '）' : '') + '，Key ' + (j.hasKey ? '已配置' : '未配置') +
          '，及木登录 ' + (j.login ? '正常' : '需检查');
      }).catch(function () {
        $('agtestout').textContent = mixedWith(base) ? proxyFailMsg(base)
          : '连不上代理：确认已运行 node server/index.js，且端口一致。';
      });
    };
    $('agsave').onclick = function () {
      var tg = parseFloat($('agtarget') && $('agtarget').value);
      if (!(tg > 0 && tg < 100)) tg = 65;
      saveCfg({
        mode: mode,
        proxy: $('agproxy').value.trim(),
        base: $('agbase').value.trim(),
        key: $('agkey').value.trim(),
        model: $('agmodel').value.trim(),
        target: tg,
        stub: $('agstub').checked
      });
      App.toast('已保存');
      if (wrap && wrap.remove) wrap.remove();
    };
  }

  /* 窗口变化：只重绘已完成的报告（ST 里存着证据与模型输出），不动输入与步骤 */
  function onResize() {
    if (ST.phase === 'done' && ST.E && (ST.report || ST.degrade)) paintReport();
  }

  window.ViewAgent = { render: render, onResize: onResize };
})();
