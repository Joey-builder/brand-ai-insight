#!/bin/bash
# 双击启动本地服务：实时取数代理 + 前端页面（同一端口）
# 启动后打开 http://127.0.0.1:8787/#/agent ，关掉这个窗口即停止服务
cd "$(dirname "$0")/server" || exit 1
if [ ! -f .env ]; then
  echo "缺少 server/.env，请先："
  echo "  cp server/.env.example server/.env && chmod 600 server/.env"
  echo "然后填入 JIMUGEM_USER / JIMUGEM_PASS / DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY / MODEL"
  exit 1
fi
echo "启动中… 打开 http://127.0.0.1:8787/#/agent （Ctrl+C 停止）"
node index.js
