#!/bin/bash
set -eu
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="/usr/local/bin:/opt/homebrew/bin:${PATH}"
if [ -n "${DSH_NODE:-}" ]; then
  NODE="$DSH_NODE"
elif command -v node >/dev/null 2>&1; then
  NODE="$(command -v node)"
else
  NODE=''
  for candidate in "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.volta/bin/node "$HOME"/.local/share/fnm/aliases/default/bin/node; do
    if [ -x "$candidate" ] && "$candidate" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=9)?0:1)' 2>/dev/null; then
      NODE="$candidate"
      break
    fi
  done
fi
if [ -z "${NODE:-}" ] || [ ! -x "$NODE" ]; then
  echo '未找到 Node。安装官方 Intel Mac Node ≥24.9.0，或设置 DSH_NODE 为现有 dsh 的 node 路径。'
  exit 1
fi
export PATH="$(dirname "${NODE:?}"):$PATH"
