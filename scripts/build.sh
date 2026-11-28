#!/bin/bash
# Build: compile src/ → lib/ with the dsh checkout's tsc.
# Requires DSH_CHECKOUT pointing at a dsh source checkout (auto-probe below).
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
echo "=== Build complete ==="
