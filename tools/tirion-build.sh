#!/bin/sh
# Run one Tirion build step in the background and leave evidence behind.
# usage: tools/tirion-build.sh <step-name> <prompt-file>
set -eu
NAME="$1"; PROMPT="$2"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$ROOT/runs/build/$NAME.jsonl"
mkdir -p "$ROOT/runs/build"
rm -f "$ROOT/runs/build/$NAME.done" "$ROOT/runs/build/$NAME.exit"
tirion --prompt "@$PROMPT" --format jsonl \
  --access workspace --prompt-permission-mode auto-approve-ask \
  --build-provider-profile "${TIRION_PROVIDER:-openrouter}" \
  --build-base-model "${TIRION_MODEL:-nvidia/nemotron-3.5-lightning:free}" \
  -C "$ROOT" > "$LOG" 2>"$ROOT/runs/build/$NAME.err" || echo "$?" > "$ROOT/runs/build/$NAME.exit"
echo done > "$ROOT/runs/build/$NAME.done"
