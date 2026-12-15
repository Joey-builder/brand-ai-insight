/* jimugem.js — 及木原站：账号密码自动登录、token 刷新、取数
 *
 * 登录细节（从原站 bundle 中确认）：
 *   密码不是明文提交，前端用 RSA-2048 / PKCS#1 v1.5 加密后 base64 提交；
 *   登录成功后 token 落在 HttpOnly Cookie（access_token / refresh_token），
 *   响应体里的 accessToken 字段是空串，所以必须从 Set-Cookie 里取。
 */
'use strict';

const crypto = require('crypto');

const ORIGIN = process.env.JIMUGEM_ORIGIN || 'https://www.jimugem.com';
const BASE = ORIGIN;
const USER = process.env.JIMUGEM_USER || '';
const PASS = process.env.JIMUGEM_PASS || '';

/* 原站前端使用的 RSA 公钥（SPKI, base64） */
const PUB_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAkKbJT8kCyAylU3shLVjgn+8XGhN8MXkugF0eg4eegXv2mRV4/akT+1VClRxrDb3Dw9+1YB810mvk3G6hsL7P6nrBb4VBsJZ6/JmsblQIeyDvOS6j2rhOGQ4lcQqjTbDn2HutqC0ggjC46AaWrH6RO6fmMCO0wUPIynD9LpfxpyNjgxU8RpAVDQhDdX/osvoXiCQviu4P9Wo1N7vJM4LDmZTwW3a1ZZ7JiiGXIiud3keA1HNQ4mv+geEFjVeNnhRnsbGBornDlvU7ojRmf//tb74SN8h8tEccLnhba20kCrx+iCxpiBsLHbbnkx09P31NSlIadjwNSRUqWEP6icsyOQIDAQAB';
const PUB_PEM = '-----BEGIN PUBLIC KEY-----\n' +
  PUB_B64.match(/.{1,64}/g).join('\n') + '\n-----END PUBLIC KEY-----\n';

function encryptPassword(pwd) {
  return crypto.publicEncrypt(
    { key: PUB_PEM, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(String(pwd), 'utf8')
  ).toString('base64');
}

/* ---------------- 会话 ---------------- */
const S = { jar: {}, uid: 0, exp: 0, at: '' };
let pending = null;      // 登录/刷新的单飞锁：并发登录会让先前的 token 失效

function cookieHeader() {
  return Object.keys(S.jar).map(function (k) { return k + '=' + S.jar[k]; }).join('; ');
}

function absorbCookies(res) {
  let lines = [];
  if (typeof res.headers.getSetCookie === 'function') lines = res.headers.getSetCookie();
  else {
    const raw = res.headers.get('set-cookie') || '';
    lines = raw.split(/,(?=\s*[A-Za-z_][A-Za-z0-9_]*=)/);
  }
  lines.forEach(function (line) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=([^;]*)/.exec(line || '');
    if (m && m[1] !== 'BEC') S.jar[m[1]] = m[2];
  });
}

function decodeJwt(tok) {
  try {
    return JSON.parse(Buffer.from(String(tok).split('.')[1], 'base64url').toString('utf8'));
  } catch (e) { return {}; }
}

function syncFromJwt() {
  S.at = S.jar.access_token || '';
  if (!S.at) { S.uid = 0; S.exp = 0; return; }
  const p = decodeJwt(S.at);
  S.uid = p.userId || S.uid || 0;
  S.exp = p.exp || 0;
}

async function post(path, body, extraHeaders) {
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'Origin': ORIGIN,
    'Referer': ORIGIN + '/',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'
  }, extraHeaders || {});
  const ck = cookieHeader();
  if (ck) headers.Cookie = ck;
  return fetch(BASE + path, {
    method: 'POST',
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function get(path) {
  const headers = {
    'Accept': 'application/json',
    'Origin': ORIGIN,
    'Referer': ORIGIN + '/',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'
  };
  const ck = cookieHeader();
  if (ck) headers.Cookie = ck;
  return fetch(BASE + path, { headers: headers });
}

async function login() {
  if (!USER || !PASS) throw new Error('服务端未配置 JIMUGEM_USER / JIMUGEM_PASS');
  S.jar = {};
  const res = await post('/api/v1/auth/login', {
    autoLogin: true,
    phone: USER,
    password: encryptPassword(PASS),
    loginType: 'password'
  });
  absorbCookies(res);
  const j = await res.json().catch(function () { return {}; });
  if (!res.ok || j.code !== 200) {
    throw new Error('及木登录失败：' + (j.msg || ('HTTP ' + res.status)));
  }
  syncFromJwt();
  if (!S.at) throw new Error('登录返回成功，但没有拿到 access_token（Cookie 未写入）');
  return S;
}

async function refresh() {
  if (!S.jar.refresh_token) return login();
  const res = await post('/api/v1/auth/token/refresh', undefined);
  absorbCookies(res);
  const j = await res.json().catch(function () { return {}; });
  if (!res.ok || j.code !== 200) return login();
  syncFromJwt();
  return S;
}

async function ensure(force) {
  if (pending) return pending;
  const fresh = S.at && S.exp && (S.exp - Math.floor(Date.now() / 1000) > 180);
  if (!force && fresh) return S;
  pending = (async function () {
    try {
      if (force && S.jar.refresh_token) await refresh();
      else await login();
      return S;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/* 带一次自动重试的接口调用（401 / code 401 时刷新后重试） */
async function call(path, opt) {
  opt = opt || {};
  await ensure();
  const run = function () {
    return opt.method === 'POST' ? post(path, opt.body) : get(path);
  };
  let res = await run();
  let j = await res.json().catch(function () { return {}; });
  if (res.status === 401 || j.code === 401) {
    await ensure(true);
    res = await run();
    j = await res.json().catch(function () { return {}; });
  }
  if (!res.ok) throw new Error('原站 HTTP ' + res.status + '：' + (j.msg || '请求失败'));
  if (j.code !== 200) throw new Error('原站返回失败：' + (j.msg || ('code ' + j.code)));
  return j.data;
}

/* 分页取全：原站 pageSize 固定 20（传更大也按 20 返回），按 pagination.totalPages 并发翻页。
 * 单页失败不拖垮整次取数，用 full 标记是否真的取全，供前端「缺失与口径」如实说明。 */
async function paged(path, body, listKey, opt) {
  opt = opt || {};
  const maxPages = opt.maxPages || 60;
  const first = await call(path, { method: 'POST', body: Object.assign({}, body, { page: 1, pageSize: 20 }) });
  const list = (first[listKey] || []).slice();
  const pg = first.pagination || {};
  const totalPages = Math.max(1, pg.totalPages || 1);
  const last = Math.min(totalPages, maxPages);
  let done = 1;
  const CONC = opt.conc || 8;
  while (done < last) {
    const batch = [];
    for (let p = done + 1; p <= Math.min(done + CONC, last); p++) batch.push(p);
    const rs = await Promise.all(batch.map(function (p) {
      return call(path, { method: 'POST', body: Object.assign({}, body, { page: p, pageSize: 20 }) })
        .catch(function () { return null; });
    }));
    rs.forEach(function (r) { if (r && r[listKey]) list.push.apply(list, r[listKey]); });
    done += batch.length;
  }
  const full = done >= totalPages && (pg.total == null || list.length >= pg.total);
  return { list: list, pagination: pg, pages: done, totalPages: totalPages, full: full };
}

/* ---------------- 取数 ---------------- */
function ymd(d) {
  const t = new Date(d);
  if (isNaN(t.getTime())) return '';
  return t.toISOString().slice(0, 10);
}
function isYmd(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
/* monitorStartAt 有时是毫秒时间戳、有时是 "yyyy-MM-dd HH:mm:ss"，统一成 yyyy-MM-dd */
function toYmd(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return ymd(v);
  const s = String(v);
  if (isYmd(s.slice(0, 10))) return s.slice(0, 10);
  const t = Date.parse(s);
  return isNaN(t) ? '' : ymd(t);
}

/* 时间窗口：优先用原站给的「可选日期」，其次任务自身的监测起止，
 * 再退化到创建时间，最后兜底「近 7 天」——否则从未启动的任务会因空日期被原站 400 拒掉。 */
function resolveWindow(task, dfo) {
  dfo = dfo || {};
  const sPick = [dfo.taskCreatedDate, dfo.minSelectableDate, toYmd(task.monitorStartAt), toYmd(task.createdAt)];
  const ePick = [dfo.maxSelectableDate, toYmd(task.monitorEndAt), ymd(Date.now())];
  let s = sPick.filter(isYmd)[0] || '';
  let e = ePick.filter(isYmd)[0] || '';
  const today = ymd(Date.now());
  if (!isYmd(s) && !isYmd(e)) {
    e = today;
    s = ymd(Date.now() - 6 * 86400000);
  } else if (!isYmd(s)) {
    s = e;
  } else if (!isYmd(e)) {
    e = today > s ? today : s;
  }
  if (s > e) { const t = s; s = e; e = t; }
  return { startDate: s, endDate: e };
}

async function collect(taskId) {
  await ensure();
  const uid = S.uid || (process.env.JIMUGEM_USER_ID || '');
  if (!uid) throw new Error('拿不到 userId，无法调用监控详情接口');

  const task = await call('/api/v1/brand-monitor/tasks/' + taskId + '?taskType=MONITOR&userId=' + uid);
  const dfo = await call('/api/v1/brand-monitor/tasks/' + taskId + '/date-filter-options?type=monitor').catch(function () { return {}; });

  const modelList = task.platforms || [];
  const win = resolveWindow(task, dfo);
  const startDate = win.startDate;
  const endDate = win.endDate;
  const iq = (task.questions || []).map(function (q) { return String(q.questionId); });

  const base = { startDate: startDate, endDate: endDate, modelList: modelList, taskId: +taskId, scene: '全部场景', intentQuestions: iq };
  const cbase = { startDate: startDate, endDate: endDate, modelList: modelList, taskId: +taskId, citationType: 1, intentQuestions: iq };
  const qbase = { startDate: startDate, endDate: endDate, modelList: modelList, scene: '全部场景', intentQuestions: iq };

  const out = { taskId: +taskId, startDate: startDate, endDate: endDate, task: task };
  out.av = await call('/api/v1/insights/aiVisibility', { method: 'POST', body: base });
  out.br = await call('/api/v1/insights/brandRanking', { method: 'POST', body: base });
  out.qd = await call('/api/v1/brand-monitor/tasks/' + taskId + '/question-details', { method: 'POST', body: qbase });
  out.cr = await call('/api/v1/insights/citationRate', { method: 'POST', body: cbase });
  out.cp = await call('/api/v1/insights/citationPlatformLevel', { method: 'POST', body: cbase });
  /* 高引用内容：原站分页，最多 100 条（5 页），全量取回 */
  const ctAll = await paged('/api/v1/insights/citation-top-content', cbase, 'topContent', { maxPages: 10 });
  out.ct = {
    topContent: ctAll.list, pagination: ctAll.pagination,
    pagesFetched: ctAll.pages, totalPages: ctAll.totalPages, full: ctAll.full
  };
  /* 回答原文（含每条 citationContents 引用明细）：窗口全量最多 60 页 / 1200 条，失败不阻塞整次取数 */
  try {
    const ansAll = await paged('/api/v1/admin/brand-monitor/tasks/' + taskId + '/answers',
      { startDate: startDate, endDate: endDate, modelList: modelList }, 'answerList', { maxPages: 60 });
    out.ans = {
      answerList: ansAll.list, pagination: ansAll.pagination,
      pagesFetched: ansAll.pages, totalPages: ansAll.totalPages, full: ansAll.full
    };
  } catch (e) {
    out.ans = { answerList: [], pagination: null, pagesFetched: 0, totalPages: 0, full: false, error: e.message };
  }
  /* 优化内容追踪：原站任务级 opt-contents（overview / metrics / 列表全量分页），
   * 即原站监控看板「优化内容追踪」页签的数据接口；contentCount=0 时只取 overview，省掉两次请求。 */
  try {
    const ov = await call('/api/v1/brand-monitor/tasks/' + taskId + '/opt-contents/overview');
    if (ov && ov.contentCount > 0) {
      const mt = await call('/api/v1/brand-monitor/tasks/' + taskId + '/opt-contents/metrics', {
        method: 'POST', body: { startDate: startDate, endDate: endDate, modelList: modelList }
      });
      const list = [];
      let page = 1, totalPages = 1, pag = null;
      do {
        const r = await call('/api/v1/brand-monitor/tasks/' + taskId + '/opt-contents?page=' + page + '&size=100');
        list.push.apply(list, r.list || []);
        pag = r.pagination || pag;
        totalPages = (r.pagination && r.pagination.totalPages) || 1;
        page++;
      } while (page <= totalPages && page <= 20);
      out.opt = {
        overview: ov, metrics: mt, list: list, pagination: pag,
        pagesFetched: Math.min(page - 1, 20), totalPages: totalPages,
        full: list.length >= ((pag && pag.total) || 0)
      };
    } else {
      out.opt = { overview: ov || null, metrics: null, list: [], pagination: null, pagesFetched: 0, totalPages: 0, full: true };
    }
  } catch (e) {
    out.opt = { overview: null, metrics: null, list: [], pagination: null, pagesFetched: 0, totalPages: 0, full: false, error: e.message };
  }
  return out;
}

module.exports = {
  collect: collect,
  status: function () {
    return { configured: !!(USER && PASS), login: !!S.at, uid: S.uid || null, exp: S.exp || null };
  },
  ensure: ensure,
  call: call
};
