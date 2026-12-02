#!/bin/bash
set -eu
cd "$(dirname "$0")"
source ./common.sh
if "$NODE" --test ./test/relay.test.mjs; then
  echo '离线协议自检通过。实际 dsh 和远端模型仍需单独验证。'
else
  echo '自检失败，请保留测试结果。'
fi
read -r -p '按回车关闭窗口。' _unused
