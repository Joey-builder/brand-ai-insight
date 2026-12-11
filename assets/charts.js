/* charts.js — 纯 SVG 图表, 无外部依赖 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var C = {
    blue: '#2b6cf0', pink: '#e8478b', green: '#0f9d58',
    amber: '#e8901a', purple: '#7b61ff', cyan: '#17b3c4', red: '#d93b3b'
  };
  var PALETTE = ['#3d73f0', '#e8478b', '#0f9d58', '#e8901a', '#7b61ff', '#17b3c4',
    '#f26d5b', '#8ea6c8', '#5ac8a8', '#c084e8', '#b6bfd0', '#6d8dbb'];

  /* ---------- tooltip ---------- */
  var tt;
  function tip() {
    if (!tt) { tt = document.createElement('div'); tt.className = 'tt'; document.body.appendChild(tt); }
    return tt;
  }
  function showTip(x, y, html) {
    var t = tip();
    t.innerHTML = html;
    t.style.left = x + 'px';
    t.style.top = y + 'px';
    t.classList.add('on');
  }
  function hideTip() { if (tt) tt.classList.remove('on'); }

  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(raw)));
    var n = raw / p;
    var m = n <= 1 ? 1 : (n <= 2 ? 2 : (n <= 5 ? 5 : 10));
    return m * p;
  }

  function domain(min, max, ticks) {
    if (max === min) { max = min + 1; }
    var step = niceStep((max - min) / (ticks || 4));
    var lo = Math.floor(min / step) * step;
    var hi = Math.ceil(max / step) * step;
    var out = [];
    for (var v = lo; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return { ticks: out, lo: lo, hi: hi, step: step };
  }

  function W(box, h) {
    var w = box.clientWidth || 600;
    return { w: Math.max(240, w), h: h };
  }

  /* ================= 折线/面积 ================= */
  function line(box, opts) {
    var o = opts || {};
    var series = (o.series || []).filter(function (s) { return s.points && s.points.length; });
    if (!series.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }

    var h = o.h || 180;
    var d = W(box, h);
    var padL = o.padL || 44, padR = 14, padT = 14, padB = 26;
    var iw = d.w - padL - padR, ih = h - padT - padB;

    var all = [];
    series.forEach(function (s) { s.points.forEach(function (p) { if (p.y != null) all.push(p.y); }); });
    if (!all.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }
    var mn = Math.min.apply(null, all), mx = Math.max.apply(null, all);
    var dm;
    if (o.invert) { dm = domain(mn, mx, o.ticks || 4); }
    else {
      var lo = o.zero ? Math.min(0, mn) : mn;
      dm = domain(lo, mx, o.ticks || 4);
    }

    var n = series[0].points.length;
    var X = function (i) { return padL + (n <= 1 ? iw / 2 : iw * i / (n - 1)); };
    var Y = function (v) {
      var t = (v - dm.lo) / (dm.hi - dm.lo || 1);
      return o.invert ? padT + ih * t : padT + ih * (1 - t);
    };
    var half = n > 1 ? iw / (n - 1) / 2 : 0;

    /* 「无样本」区间: 所有序列都为 null 的时间段, 用浅灰底标出来,
       避免把「当天没采到数据」误读成「指标掉到 0」。 */
    var gaps = [], gRun = null;
    for (var gi = 0; gi < n; gi++) {
      var seen = false;
      for (var gj = 0; gj < series.length; gj++) {
        var gp = series[gj].points[gi];
        if (gp && gp.y != null) { seen = true; break; }
      }
      if (!seen) { if (gRun) gRun[1] = gi; else gRun = [gi, gi]; }
      else if (gRun) { gaps.push(gRun); gRun = null; }
    }
    if (gRun) gaps.push(gRun);

    var svg = el('svg', { width: d.w, height: h, viewBox: '0 0 ' + d.w + ' ' + h }, null);
    box.innerHTML = '';
    box.appendChild(svg);

    var defs = el('defs', {}, svg);

    /* grid + y labels */
    dm.ticks.forEach(function (v, i) {
      var y = Y(v);
      el('line', { x1: padL, y1: y, x2: d.w - padR, y2: y, stroke: '#eef1f7', 'stroke-width': 1 }, svg);
      var t = el('text', {
        x: padL - 8, y: y + 3.5, 'text-anchor': 'end',
        'font-size': 10, fill: '#9aa5b8'
      }, svg);
      t.textContent = o.yFmt ? o.yFmt(v) : v;
    });

    /* x labels — 稀疏化 */
    var every = Math.max(1, Math.ceil(n / (o.xTicks || 7)));
    series[0].points.forEach(function (p, i) {
      if (i % every && i !== n - 1) return;
      var t = el('text', {
        x: X(i), y: h - 8, 'text-anchor': 'middle', 'font-size': 10, fill: '#9aa5b8'
      }, svg);
      t.textContent = o.xFmt ? o.xFmt(p.x) : p.x;
    });

    /* 缺口底色 */
    gaps.forEach(function (g) {
      var x1 = Math.max(padL, X(g[0]) - half);
      var x2 = Math.min(d.w - padR, X(g[1]) + half);
      el('rect', {
        x: x1, y: padT, width: Math.max(1, x2 - x1), height: ih,
        fill: '#f5f7fb'
      }, svg);
    });

    /* series */
    series.forEach(function (s, si) {
      var col = s.color || PALETTE[si % PALETTE.length];
      var pts = s.points.filter(function (p) { return p.y != null; });
      if (!pts.length) return;

      /* 按连续段拆开: 缺口处断开, 不要用直线把两端连起来 */
      var runs = [], cur = null;
      s.points.forEach(function (p, i) {
        if (p.y == null) { if (cur) { runs.push(cur); cur = null; } return; }
        if (!cur) cur = [];
        cur.push(i);
      });
      if (cur) runs.push(cur);

      var path = '';
      runs.forEach(function (r) {
        r.forEach(function (i, k) {
          path += (k ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(s.points[i].y).toFixed(1) + ' ';
        });
      });

      if (o.area !== false) {
        var gid = 'g' + Math.random().toString(36).slice(2, 8);
        var lg = el('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
        el('stop', { offset: '0%', 'stop-color': col, 'stop-opacity': .22 }, lg);
        el('stop', { offset: '100%', 'stop-color': col, 'stop-opacity': .01 }, lg);
        runs.forEach(function (r) {
          if (r.length < 2) return;
          var area = '';
          r.forEach(function (i, k) {
            area += (k ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(s.points[i].y).toFixed(1) + ' ';
          });
          area += 'L' + X(r[r.length - 1]).toFixed(1) + ' ' + (padT + ih) +
            ' L' + X(r[0]).toFixed(1) + ' ' + (padT + ih) + ' Z';
          el('path', { d: area, fill: 'url(#' + gid + ')' }, svg);
        });
      }
      el('path', { d: path, fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);

      if (o.dots !== false) {
        s.points.forEach(function (p, i) {
          if (p.y == null) return;
          var cx = X(i), cy = Y(p.y);
          el('circle', { cx: cx, cy: cy, r: 2.6, fill: '#fff', stroke: col, 'stroke-width': 1.8 }, svg);
        });
      }

      /* hover hit area */
      s.points.forEach(function (p, i) {
        if (p.y == null) return;
        var cx = X(i), cy = Y(p.y);
        var hit = el('circle', { cx: cx, cy: cy, r: 11, fill: 'transparent', style: 'cursor:pointer' }, svg);
        hit.addEventListener('mouseenter', function (e) {
          var box2 = hit.getBoundingClientRect();
          var rows = series.map(function (ss) {
            var pp = ss.points[i];
            if (!pp || pp.y == null) return '';
            return '<div>' + (ss.name || '') + ' <b>' + (o.yFmt ? o.yFmt(pp.y) : pp.y) + '</b></div>';
          }).join('');
          showTip(box2.left + box2.width / 2, box2.top, '<div style="opacity:.7;margin-bottom:2px">' + (o.xFmt ? o.xFmt(p.x) : p.x) + '</div>' + rows);
        });
        hit.addEventListener('mouseleave', hideTip);
      });
    });
    svg.addEventListener('mouseleave', hideTip);

    if (o.legend !== false && series.length > 1) {
      var lg2 = document.createElement('div');
      lg2.style.cssText = 'display:flex;gap:14px;justify-content:flex-end;font-size:11px;color:#8a94a6;margin-top:2px';
      series.forEach(function (s, i) {
        var sp = document.createElement('span');
        sp.innerHTML = '<i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' +
          (s.color || PALETTE[i % PALETTE.length]) + ';margin-right:4px"></i>' + (s.name || '');
        lg2.appendChild(sp);
      });
      box.appendChild(lg2);
    }
  }

  function emptyBox(msg) {
    return '<div class="empty" style="padding:34px 8px">' + msg + '</div>';
  }

  /* ================= 横向条形 ================= */
  function bars(box, items, opts) {
    var o = opts || {};
    if (!items || !items.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }
    var mx = o.max || Math.max.apply(null, items.map(function (i) { return i.value || 0; })) || 1;
    var html = items.map(function (it) {
      var pct = Math.max(0, Math.min(100, (it.value || 0) / mx * 100));
      var col = it.color || o.color || C.blue;
      return '<div class="barrow">' +
        '<div class="lbl" title="' + esc(it.label) + '">' + esc(it.label) + '</div>' +
        '<div class="track"><i style="width:' + pct.toFixed(1) + '%;background:' + col + '"></i></div>' +
        '<div class="val">' + (o.fmt ? o.fmt(it.value) : it.value) + '</div>' +
        '</div>';
    }).join('');
    box.innerHTML = html;
  }

  /* ================= 纵向柱 ================= */
  function columns(box, items, opts) {
    var o = opts || {};
    if (!items || !items.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }
    var h = o.h || 170;
    var d = W(box, h);
    var padL = 34, padR = 8, padT = 12, padB = 30;
    var iw = d.w - padL - padR, ih = h - padT - padB;
    var mx = Math.max.apply(null, items.map(function (i) { return i.value || 0; })) || 1;
    var dm = domain(0, mx, 4);
    var svg = el('svg', { width: d.w, height: h, viewBox: '0 0 ' + d.w + ' ' + h });
    box.innerHTML = '';
    box.appendChild(svg);

    dm.ticks.forEach(function (v) {
      var y = padT + ih * (1 - v / dm.hi);
      el('line', { x1: padL, y1: y, x2: d.w - padR, y2: y, stroke: '#eef1f7' }, svg);
      var t = el('text', { x: padL - 7, y: y + 3.5, 'text-anchor': 'end', 'font-size': 10, fill: '#9aa5b8' }, svg);
      t.textContent = o.yFmt ? o.yFmt(v) : v;
    });

    var bw = Math.min(38, iw / items.length * 0.58);
    items.forEach(function (it, i) {
      var cx = padL + iw * (i + 0.5) / items.length;
      var bh = ih * (it.value || 0) / dm.hi;
      var y = padT + ih - bh;
      var col = it.color || o.color || C.blue;
      var r = el('rect', {
        x: cx - bw / 2, y: y, width: bw, height: Math.max(1, bh),
        rx: 4, fill: col, opacity: it.dim ? .45 : 1
      }, svg);
      r.addEventListener('mouseenter', function () {
        var b = r.getBoundingClientRect();
        showTip(b.left + b.width / 2, b.top, esc(it.label) + ' <b>' + (o.fmt ? o.fmt(it.value) : it.value) + '</b>');
      });
      r.addEventListener('mouseleave', hideTip);
      if (items.length <= 14) {
        var t = el('text', {
          x: cx, y: h - 10, 'text-anchor': 'middle', 'font-size': 10, fill: '#9aa5b8'
        }, svg);
        t.textContent = it.label;
      }
    });
  }

  /* ================= 环形 ================= */
  function donut(box, items, opts) {
    var o = opts || {};
    var data = (items || []).filter(function (i) { return (i.value || 0) > 0; });
    if (!data.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }
    var size = o.size || 170;
    var R = size / 2, r = R * 0.63, cxx = R, cyy = R;
    var total = data.reduce(function (a, b) { return a + b.value; }, 0);
    var svg = el('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size });
    box.innerHTML = '';
    box.appendChild(svg);

    var a0 = -Math.PI / 2;
    data.forEach(function (it, i) {
      var ang = (it.value / total) * Math.PI * 2;
      var col = it.color || PALETTE[i % PALETTE.length];

      if (ang >= Math.PI * 2 - 0.001) {
        /* 单一分段: 用两个半圆环拼满, 单 arc 无法闭合整圆 */
        var mid = a0 + Math.PI;
        var arc = function (s, e) {
          return 'M' + (cxx + R * Math.cos(s)) + ' ' + (cyy + R * Math.sin(s)) +
            'A' + R + ' ' + R + ' 0 0 1 ' + (cxx + R * Math.cos(e)) + ' ' + (cyy + R * Math.sin(e)) +
            'L' + (cxx + r * Math.cos(e)) + ' ' + (cyy + r * Math.sin(e)) +
            'A' + r + ' ' + r + ' 0 0 0 ' + (cxx + r * Math.cos(s)) + ' ' + (cyy + r * Math.sin(s)) + 'Z';
        };
        var p1 = el('path', { d: arc(a0, mid), fill: col, stroke: '#fff', 'stroke-width': 1.5 }, svg);
        var p2 = el('path', { d: arc(mid, a0 + Math.PI * 2), fill: col, stroke: '#fff', 'stroke-width': 1.5 }, svg);
        [p1, p2].forEach(function (pp) {
          pp.addEventListener('mouseenter', function () {
            var b = pp.getBoundingClientRect();
            showTip(b.left + b.width / 2, b.top + 10, esc(it.label) + ' <b>' +
              (o.fmt ? o.fmt(it.value) : it.value) + '</b> · 100%');
          });
          pp.addEventListener('mouseleave', hideTip);
        });
        a0 = a0 + Math.PI * 2;
        return;
      }

      var a1 = a0 + ang;
      var large = ang > Math.PI ? 1 : 0;
      var p = [
        'M', cxx + R * Math.cos(a0), cyy + R * Math.sin(a0),
        'A', R, R, 0, large, 1, cxx + R * Math.cos(a1), cyy + R * Math.sin(a1),
        'L', cxx + r * Math.cos(a1), cyy + r * Math.sin(a1),
        'A', r, r, 0, large, 0, cxx + r * Math.cos(a0), cyy + r * Math.sin(a0),
        'Z'
      ].join(' ');
      var path = el('path', { d: p, fill: col, stroke: '#fff', 'stroke-width': 1.5 }, svg);
      path.addEventListener('mouseenter', function () {
        var b = path.getBoundingClientRect();
        showTip(b.left + b.width / 2, b.top + 10,
          esc(it.label) + ' <b>' + (o.fmt ? o.fmt(it.value) : it.value) + '</b>' +
          (o.fmt && o.pct ? ' · ' + (it.value / total * 100).toFixed(1) + '%' : ''));
      });
      path.addEventListener('mouseleave', hideTip);
      a0 = a1;
    });

    if (o.center) {
      var t1 = el('text', {
        x: cxx, y: cyy + 2, 'text-anchor': 'middle',
        'font-size': o.centerSize || 19, 'font-weight': 700, fill: '#1f2329'
      }, svg);
      t1.textContent = o.center;
      if (o.centerSub) {
        var t2 = el('text', {
          x: cxx, y: cyy + 18, 'text-anchor': 'middle', 'font-size': 10, fill: '#9aa5b8'
        }, svg);
        t2.textContent = o.centerSub;
      }
    }
  }

  /* ================= 散点/象限 ================= */
  function scatter(box, opts) {
    var o = opts || {};
    var pts = (o.points || []).filter(function (p) { return p.x != null && p.y != null; });
    if (!pts.length) { box.innerHTML = emptyBox(o.empty || '暂无数据'); return; }
    var h = o.h || 300;
    var d = W(box, h);
    var padL = 46, padR = 16, padT = 16, padB = 34;
    var iw = d.w - padL - padR, ih = h - padT - padB;

    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var dmx = domain(Math.min.apply(null, xs), Math.max.apply(null, xs), 4);
    var dmy = domain(Math.min.apply(null, ys), Math.max.apply(null, ys), 4);

    var X = function (v) { return padL + iw * (v - dmx.lo) / (dmx.hi - dmx.lo || 1); };
    var Y = function (v) {
      var t = (v - dmy.lo) / (dmy.hi - dmy.lo || 1);
      return o.invertY ? padT + ih * t : padT + ih * (1 - t);
    };

    var svg = el('svg', { width: d.w, height: h, viewBox: '0 0 ' + d.w + ' ' + h });
    box.innerHTML = '';
    box.appendChild(svg);

    dmx.ticks.forEach(function (v) {
      el('line', { x1: X(v), y1: padT, x2: X(v), y2: padT + ih, stroke: '#f1f4f9' }, svg);
      var t = el('text', { x: X(v), y: h - 14, 'text-anchor': 'middle', 'font-size': 10, fill: '#9aa5b8' }, svg);
      t.textContent = o.xFmt ? o.xFmt(v) : v;
    });
    dmy.ticks.forEach(function (v) {
      el('line', { x1: padL, y1: Y(v), x2: d.w - padR, y2: Y(v), stroke: '#f1f4f9' }, svg);
      var t = el('text', { x: padL - 8, y: Y(v) + 3.5, 'text-anchor': 'end', 'font-size': 10, fill: '#9aa5b8' }, svg);
      t.textContent = o.yFmt ? o.yFmt(v) : v;
    });

    /* 象限分割线 */
    if (o.quadX != null) {
      el('line', { x1: X(o.quadX), y1: padT, x2: X(o.quadX), y2: padT + ih, stroke: '#dbe3f1', 'stroke-dasharray': '4 4' }, svg);
    }
    if (o.quadY != null) {
      el('line', { x1: padL, y1: Y(o.quadY), x2: d.w - padR, y2: Y(o.quadY), stroke: '#dbe3f1', 'stroke-dasharray': '4 4' }, svg);
    }
    pts.forEach(function (p) {
      var cx = X(p.x), cy = Y(p.y);
      var col = p.color || (p.hi ? C.blue : '#9db4d8');
      var r = el('circle', {
        cx: cx, cy: cy, r: p.r || (p.hi ? 5 : 3.4),
        fill: col, opacity: p.hi ? 1 : .62, stroke: '#fff', 'stroke-width': p.hi ? 1.6 : .8,
        style: 'cursor:pointer'
      }, svg);
      r.addEventListener('mouseenter', function () {
        var b = r.getBoundingClientRect();
        showTip(b.left + b.width / 2, b.top,
          '<b>' + esc(p.label || '') + '</b><br>' + (o.tipFmt ? o.tipFmt(p) : ''));
      });
      r.addEventListener('mouseleave', hideTip);
      if (p.onClick) r.addEventListener('click', p.onClick);
    });

    /* 象限标签最后画: 保证不被散点盖住, 白色描边保证压在点上仍可读 */
    (o.quadLabels || []).forEach(function (q) {
      var t = el('text', {
        x: q.right ? d.w - padR - 10 : padL + 10,
        y: q.bottom ? padT + ih - 9 : padT + 15,
        'text-anchor': q.right ? 'end' : 'start',
        'font-size': 10, fill: '#a9b5c8', 'font-weight': 600,
        stroke: '#fff', 'stroke-width': 3, 'paint-order': 'stroke',
        'stroke-linejoin': 'round'
      }, svg);
      t.textContent = q.text;
    });

    if (o.xTitle) {
      var xt = el('text', { x: d.w - padR, y: h - 2, 'text-anchor': 'end', 'font-size': 10, fill: '#b3bdcf' }, svg);
      xt.textContent = o.xTitle;
    }
    if (o.yTitle) {
      var yt = el('text', { x: 4, y: padT - 4, 'font-size': 10, fill: '#b3bdcf' }, svg);
      yt.textContent = o.yTitle;
    }
  }

  /* ================= 迷你线 ================= */
  function spark(box, points, opts) {
    var o = opts || {};
    var vals = (points || []).map(function (p) { return p.v; }).filter(function (v) { return v != null; });
    if (vals.length < 2) { box.innerHTML = '<span style="color:#b6bfd0">—</span>'; return; }
    var w = o.w || 96, h = o.h || 26;
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    var X = function (i) { return 2 + (w - 4) * i / (vals.length - 1); };
    var Y = function (v) { return 2 + (h - 4) * (1 - (v - mn) / (mx - mn || 1)); };
    var d = vals.map(function (v, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); }).join(' ');
    var col = o.color || ((vals[vals.length - 1] >= vals[0]) ? C.green : C.pink);
    box.innerHTML = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linecap="round"/></svg>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  window.Chart = { line: line, bars: bars, columns: columns, donut: donut, scatter: scatter, spark: spark, palette: PALETTE, C: C, esc: esc };
})();
