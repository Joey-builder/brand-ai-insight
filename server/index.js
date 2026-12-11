/* index.js — 本地代理：实时取数（及木）+ 转发 DeepSeek 流式分析 + 顺带托管前端
 *
 *   node server/index.js
 *   打开 http://127.0.0.1:8787/#/agent
 *
 * 只监听 127.0.0.1：代理持有及木账号密码与 DeepSeek Key，不对外提供。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { loadEnv } = require('./env');

const ENV = loadEnv();
Object.keys(ENV).forEach(function (k) { if (process.env[k] === undefined) process.env[k] = ENV[k]; });

const PORT = +(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const MODEL = process.env.MODEL || 'deepseek-chat';
/* 兼容任意 OpenAI 协议网关：官方是 https://api.deepseek.com，内网/代理网关填自己的 /v1 前缀 */
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const CHAT_URL = /\/v\d+$/.test(BASE_URL) ? BASE_URL + '/chat/completions' : BASE_URL + '/v1/chat/completions';
const API_KEY = process.env.DEEPSEEK_API_KEY || '';
const SERVE_APP = process.env.SERVE_APP !== '0';
/* 仓库内时 server/ 与 index.html 同级；单独放在仓库外时退回 ../app */
const APP_DIR = fs.existsSync(path.resolve(__dirname, '..', 'index.html'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '..', 'app');

const jimugem = require('./jimugem');
const normalize = require('./normalize');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8'
};

function cors(res, req) {
  const origin = req.headers.origin || '';
  // 本地代理：允许任意来源（含 GitHub Pages 上的前端），但不带凭证
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept');
  res.setHeader('Access-Control-Max-Age', '600');
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let n = 0;
    const chunks = [];
    req.on('data', function (c) {
      n += c.length;
      if (n > (limit || 2 * 1024 * 1024)) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () {
      const s = Buffer.concat(chunks).toString('utf8');
      if (!s) return resolve({});
      try { resolve(JSON.parse(s)); } catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function localOnly(req) {
  const a = req.socket.remoteAddress || '';
  const ok = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  return ok || process.env.ALLOW_REMOTE === '1';
}

/* ---------------- /api/analyze：转发 DeepSeek 流式 ---------------- */
async function analyze(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  const wanted = String(body.model || '').trim();
  const model = wanted || MODEL;
  const messages = body.messages;
  if (!Array.isArray(messages) || !messages.length) return json(res, 400, { ok: false, error: 'messages 不能为空' });
  if (!API_KEY) {
    return json(res, 400, {
      ok: false, code: 'NO_KEY',
      error: '代理没有配置 DEEPSEEK_API_KEY（在 server/.env 里填一行 DEEPSEEK_API_KEY=sk-... 后重启）'
    });
  }

  const payload = { model: model, messages: messages, stream: true, max_tokens: body.maxTokens || 4096 };
  /* 部分网关/模型不接受 response_format（会直接 400），默认不传，
   * 靠提示词约束 + 前端 parseJSON 容错；需要强约束时用 JSON_MODE=1 打开。 */
  if (body.json && process.env.JSON_MODE === '1' && !/reasoner/i.test(model)) {
    payload.response_format = { type: 'json_object' };
  }

  let up;
  try {
    up = await fetch(CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + API_KEY },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    return json(res, 502, { ok: false, code: 'UPSTREAM', error: '连不上模型网关 ' + CHAT_URL + '：' + e.message });
  }

  if (!up.ok) {
    const t = await up.text().catch(function () { return ''; });
    let msg = t;
    try { msg = JSON.parse(t).error.message || t; } catch (e) {}
    const code = up.status === 401 ? 'AUTH' : (up.status === 402 ? 'QUOTA' : (up.status === 429 ? 'RATE' : 'UPSTREAM'));
    return json(res, up.status, { ok: false, code: code, error: 'DeepSeek ' + up.status + '：' + msg });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  Readable.fromWeb(up.body).on('error', function () { try { res.end(); } catch (e) {} }).pipe(res);
}

/* ---------------- /api/collect：实时取数 ---------------- */
async function collect(req, res, url) {
  const taskId = +url.searchParams.get('taskId');
  if (!taskId) return json(res, 400, { ok: false, error: '缺少 taskId' });
  try {
    const raw = await jimugem.collect(taskId);
    const data = normalize.build(raw, taskId);
    json(res, 200, { ok: true, data: data });
  } catch (e) {
    const msg = String(e && e.message || e);
    const auth = /登录|401|token/i.test(msg);
    const miss = /不存在|not found|404/i.test(msg);
    json(res, auth ? 401 : (miss ? 404 : 502), {
      ok: false,
      code: auth ? 'AUTH' : (miss ? 'NOTFOUND' : 'COLLECT'),
      error: msg
    });
  }
}

/* ---------------- 静态文件 ---------------- */
function serveStatic(req, res, url) {
  if (!SERVE_APP) return json(res, 404, { ok: false, error: 'not found' });
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(APP_DIR, path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
  if (!file.startsWith(APP_DIR)) return json(res, 403, { ok: false, error: 'forbidden' });
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) {
      if (!path.extname(p)) return sendFile(path.join(APP_DIR, 'index.html'), res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 ' + p);
    }
    sendFile(file, res);
  });
}

function sendFile(file, res) {
  fs.readFile(file, function (err, buf) {
    if (err) { res.writeHead(500); return res.end('read error'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    res.end(buf);
  });
}

/* ---------------- 路由 ---------------- */
const server = http.createServer(async function (req, res) {
  cors(res, req);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (!localOnly(req)) return json(res, 403, { ok: false, error: '只允许本机访问' });

  const url = new URL(req.url, 'http://' + (req.headers.host || '127.0.0.1'));
  const p = url.pathname;

  try {
    if (p === '/api/health') {
      const st = jimugem.status();
      return json(res, 200, {
        ok: true,
        mode: 'proxy',
        model: MODEL,
        base: BASE_URL,
        hasKey: !!API_KEY,
        login: st.login,
        user: st.uid,
        jimuConfigured: st.configured,
        time: new Date().toLocaleString('zh-CN', { hour12: false })
      });
    }
    if (p === '/api/collect') return await collect(req, res, url);
    if (p === '/api/analyze' && req.method === 'POST') return await analyze(req, res);
    if (p.indexOf('/api/') === 0) return json(res, 404, { ok: false, error: '未知接口 ' + p });
    return serveStatic(req, res, url);
  } catch (e) {
    return json(res, 500, { ok: false, error: String(e && e.message || e) });
  }
});

server.listen(PORT, HOST, function () {
  const st = jimugem.status();
  console.log('品牌洞察 · 本地代理已启动');
  console.log('  地址      http://' + HOST + ':' + PORT + (SERVE_APP ? '/#/agent' : ''));
  console.log('  模型      ' + MODEL + (API_KEY ? '（Key 已配置）' : '（未配置 DEEPSEEK_API_KEY）'));
  console.log('  及木账号  ' + (st.configured ? '已配置，首次取数时自动登录' : '未配置 JIMUGEM_USER / JIMUGEM_PASS'));
});
