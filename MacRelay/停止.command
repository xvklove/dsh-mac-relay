#!/bin/bash
set -eu
cd "$(dirname "$0")"
source ./common.sh
"$NODE" ./launcher.mjs stop || true
read -r -p '按回车关闭窗口。' _unused
