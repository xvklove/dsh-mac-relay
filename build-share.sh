#!/bin/bash
set -eu
cd "$(dirname "$0")"
for script in MacRelay/common.sh MacRelay/启动.command MacRelay/停止.command MacRelay/测试.command; do
  bash -n "$script"
done
chmod +x MacRelay/启动.command MacRelay/停止.command MacRelay/测试.command
mkdir -p dist
archive='dist/DSH-Mac-Relay-rc.5.zip'
tmp="${archive}.${$}.tmp.zip"
trap 'rm -f "${tmp:?}"' EXIT HUP INT TERM
zip -q "$tmp" MacRelay/relay.mjs MacRelay/launcher.mjs MacRelay/common.sh MacRelay/启动.command MacRelay/停止.command MacRelay/测试.command MacRelay/README-中文.md MacRelay/test/relay.test.mjs
unzip -t "$tmp"
mv -f "$tmp" "$archive"
