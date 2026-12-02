#!/bin/bash
set -eu
cd "$(dirname "$0")"
source ./common.sh
if [ -z "${RELAY_API_KEY:-}" ]; then
  read -r -s -p '输入上游 API Key（不回显、不保存；每次启动输入）：' RELAY_API_KEY
  printf '\n'
  export RELAY_API_KEY
fi
if "$NODE" ./launcher.mjs start; then
  echo '服务已退出。'
else
  echo '启动/运行失败。请查看以上提示。'
fi
unset RELAY_API_KEY
read -r -p '按回车关闭窗口。' _unused
