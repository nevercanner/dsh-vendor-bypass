#!/bin/bash
# Build: compile src/ → lib/ (tsc) AND bundle a self-contained dist/index.js (esbuild).
#
# 为什么两个产物：
#   lib/   —— 模块化 ESM，宿主 loader 直接 import，配合 cordis 的 inject 机制最灵活。
#   dist/  —— 把 @deepseek-ai/schemastery 打进包里，**零运行时依赖**。
#
# 为什么必须有 dist/：
#   DSH profile 用 `link:` 软链安装插件。npm install <本地目录> 建的是软链，
#   ESM 从软链指向的**真实路径**解析依赖 —— 那个目录的 node_modules 里
#   没有 schemastery，于是 `lib/index.js` import schemastery 直接
#   ERR_MODULE_NOT_FOUND: Cannot find package '@deepseek-ai/schemastery'。
#   把依赖打进 bundle，link: / tarball / clone 三种装法都不会挂。
#
# Requires DSH_CHECKOUT pointing at a dsh source checkout (auto-probe below) for tsc;
# esbuild is a devDependency of this package.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

CHECKOUT="${DSH_CHECKOUT:-}"
if [ -z "$CHECKOUT" ]; then
  for candidate in "$HOME/dsh-harness" "$HOME/dsh" "$HOME/.dsh/dsh-harness"; do
    if [ -d "$candidate/packages" ]; then CHECKOUT="$candidate"; break; fi
  done
fi

TSC=""
if [ -n "$CHECKOUT" ] && [ -d "$CHECKOUT/packages" ]; then
  TSC="$CHECKOUT/node_modules/.bin/tsc"
  if [ ! -x "$TSC" ] && [ ! -f "$TSC.cmd" ]; then TSC=""; fi
fi
if [ -z "$TSC" ]; then
  # 退路：用本机已装的 typescript（npx / 全局）。
  TSC="$(command -v tsc || true)"
  if [ -z "$TSC" ] && [ -f "$ROOT/node_modules/typescript/bin/tsc" ]; then
    TSC="$ROOT/node_modules/typescript/bin/tsc"
  fi
fi
if [ -z "$TSC" ]; then
  echo "build: tsc not found (set DSH_CHECKOUT to a dsh checkout, or install typescript)" >&2
  exit 1
fi

echo "=== Compiling src → lib (tsc: $TSC) ==="
"$TSC" -p tsconfig.json

# 自包含 bundle：schemastery 打进去，运行时不需要任何 node_modules。
ESBUILD="$ROOT/node_modules/.bin/esbuild"
if [ ! -x "$ESBUILD" ] && [ ! -f "$ESBUILD.cmd" ]; then
  echo "build: esbuild not found — run 'npm install' in the package first (dist/ skipped)" >&2
  exit 1
fi

echo "=== Bundling src → dist/index.js (esbuild, self-contained) ==="
rm -rf "$ROOT/dist"
"$ESBUILD" src/index.ts \
  --bundle \
  --platform=node \
  --format=esm \
  --target=node20 \
  --outfile=dist/index.js \
  --external:@deepseek-ai/dsh-tools \
  --external:cordis

echo "=== Build complete ==="
