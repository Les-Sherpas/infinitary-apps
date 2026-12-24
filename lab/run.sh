#!/usr/bin/env bash
# run.sh FIX(0|1) OFFSCREEN(0|1)
set -u
here=$(cd "$(dirname "$0")" && pwd); label="$(uname -s | cut -c1-5)-fix$1-off$2"; build="$LAB_EVIDENCE/build-$label"; mkdir -p "$build"
cp "$here/electron-shim.mjs" "$build/"
node "$here/bundle.mjs" "$here/lab-main.ts" "$build/lab-main.mjs" || exit 1
echo '{"name":"lab","type":"module","main":"lab-main.mjs"}' > "$build/package.json"
electron=$(node -p 'require("electron")')
export INFINITARY_TASK_BROWSER_ENGINE=built-in
export LAB_OUT="$LAB_EVIDENCE" LAB_LABEL="$label" LAB_FIX="$1" LAB_OFFSCREEN="$2"
if [ "$(uname -s)" = Linux ]; then set -- env XDG_SESSION_TYPE=x11 SCREEN=2560x1600x24 "$here/../scripts/on-screen.sh"; else set --; fi
"$@" "$electron" "$build" --use-mock-keychain 2> "$LAB_EVIDENCE/$label.stderr.txt"
code=$?; echo "exit=$code"; rm -rf "$build" "$LAB_EVIDENCE/userdata-$label" || true; exit $code
