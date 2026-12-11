/* app.js — 路由与外壳 */
(function () {
  'use strict';

  var NAV = [
    {
      g: '智能', items: [
        { k: 'agent', t: 'Agent 品牌分析', i: 'spark', h: '#/agent' }
      ]
    },
    {
      g: '概览', items: [
        { k: 'overview', t: '分析总览', i: 'grid', h: '#/overview' }
      ]
    },
    {
      g: '分析', items: [
        { k: 'intent', t: '意图分析', i: 'target', h: '#/intent' },
        { k: 'cite', t: '引用分析', i: 'doc', h: '#/cite' },
        { k: 'qa', t: 'AI 问答表现', i: 'eye', h: '#/qa' },
        { k: 'insight', t: '品牌洞察', i: 'radar', h: '#/insight' }
      ]
    },
    {
      g: '报告', items: [
        { k: 'build', t: '研究报告生成', i: 'doc', h: '#/build' },
        { k: 'report', t: '洞察报告输出', i: 'out', h: '#/report' }
      ]
    },
    {
      g: '数据', items: [
        { k: 'monitor', t: '品牌监控', i: 'module', h: '#/monitor' }
      ]
    }
  ];

  var App = {
    go: function (h) {
      if (location.hash === h) { route(); return; }
      location.hash = h;
    },
    toast: function (msg) {
      var d = document.createElement('div');
      d.textContent = msg;
      d.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);z-index:9999;' +
        'background:rgba(25,32,45,.92);color:#fff;padding:9px 16px;border-radius:8px;font-size:13px;' +
        'box-shadow:0 8px 24px rgba(0,0,0,.2)';
      document.body.appendChild(d);
      setTimeout(function () { d.remove(); }, 2200);
    },
    modal: function (title, html) {
      var wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:9998;background:rgba(20,28,42,.42);' +
        'display:flex;align-items:center;justify-content:center;padding:24px';
      wrap.innerHTML = '<div style="background:#fff;border-radius:14px;max-width:600px;width:100%;' +
        'max-height:80vh;overflow:auto;box-shadow:0 24px 64px rgba(0,0,0,.24)">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;' +
        'border-bottom:1px solid #eef1f6"><b style="font-size:15px">' + title + '</b>' +
        '<span id="mx" style="cursor:pointer;color:#8a94a6;font-size:18px;line-height:1">×</span></div>' +
        '<div style="padding:18px 20px 22px">' + html + '</div></div>';
      document.body.appendChild(wrap);
      wrap.addEventListener('click', function (e) {
        if (e.target === wrap || e.target.id === 'mx') wrap.remove();
      });
      return wrap;
    }
  };
  window.App = App;

  /* ---- 导航 ---- */
  function paintNav(active) {
    document.getElementById('nav').innerHTML = NAV.map(function (g) {
      return '<div class="nav-group"><span>' + g.g + '</span>' +
        g.items.map(function (it) {
          return '<div class="nav-item' + (it.k === active ? ' on' : '') + '" data-h="' + it.h + '">' +
            S.icon(it.i, 16) + '<span>' + it.t + '</span></div>';
        }).join('') + '</div>';
    }).join('');
    document.querySelectorAll('.nav-item').forEach(function (el) {
      el.onclick = function () { App.go(el.dataset.h); };
    });
  }

  function parse() {
    var raw = location.hash.replace(/^#/, '') || '/overview';
    var qi = raw.indexOf('?');
    var path = qi >= 0 ? raw.slice(0, qi) : raw;
    var qs = qi >= 0 ? raw.slice(qi + 1) : '';
    var seg = path.split('/').filter(Boolean);
    return { path: path, seg: seg, params: new URLSearchParams(qs) };
  }

  var CUR = '';   /* 当前顶层路由，resize 时用来判断能否只重绘而不重建 */

  function route() {
    var r = parse();
    var view = document.getElementById('view');
    var seg = r.seg;
    var top = seg[0] || 'overview';
    CUR = top;

    var active = top;
    if (top === 'monitor') active = 'monitor';
    if (top === 'sample') active = 'report';
    if (top === 'report') active = 'report';
    paintNav(active);

    try {
      if (top === 'overview') ViewOverview.render(view);
      else if (top === 'agent') ViewAgent.render(view, r.params);
      else if (top === 'intent') ViewIntent.render(view, r.params);
      else if (top === 'cite') ViewCite.render(view, r.params);
      else if (top === 'qa') ViewQA.render(view, r.params);
      else if (top === 'insight') ViewInsight.render(view, r.params);
      else if (top === 'build') ViewReport.build(view, r.params);
      else if (top === 'report') ViewReport.report(view, r.params);
      else if (top === 'sample') ViewReport.sample(view);
      else if (top === 'monitor') {
        if (seg[1]) ViewMonitor.renderDash(view, r.params, +seg[1]);
        else ViewMonitor.renderList(view, r.params);
      } else {
        view.innerHTML = S.empty('页面不存在', '请从左侧导航进入');
      }
    } catch (e) {
      view.innerHTML = '<div class="card">' + S.empty('页面渲染出错', String(e && e.message || e)) + '</div>';
      if (window.console) console.error(e);
    }
    window.scrollTo(0, 0);
  }

  /* ---- 侧栏底部 ---- */
  function paintFoot() {
    var upd = String(S.meta.updated || '');
    document.getElementById('foot').innerHTML =
      '<div class="avatar">数</div><div class="meta"><b>数据工作台</b>' +
      '<span>' + (S.tasks ? S.tasks.length : '—') + ' 个项目 · ' +
      (upd.length === 10 ? upd.slice(5) : upd || '—') + ' 更新</span></div>';
  }

  window.addEventListener('hashchange', route);
  window.addEventListener('DOMContentLoaded', function () {
    paintFoot();
    if (!location.hash) location.hash = '#/overview';
    route();
  });

  /* ---- 图表自适应 ---- */
  var rt;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
      /* Agent 页有自己的状态机：整页重建会把已生成的报告连同输入一起清空，
       * 交给视图自己重绘（只重画图表/卡片），其余页面按老逻辑重跑路由。 */
      if (CUR === 'agent' && window.ViewAgent && ViewAgent.onResize) { ViewAgent.onResize(); return; }
      route();
    }, 260);
  });
})();
