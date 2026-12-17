#!/usr/bin/env bash
# SPDX-License-Identifier: LGPL-2.1-only
# #54 "done when", end to end: this checkout's OwnStudio, built, with its shipped Python
# (scripts/download-python.sh), in a clean environment (no OWNSTUDIO_PYTHON, no PYTHONPATH, PATH=/usr/bin:/bin
# whose python3 has no Pulsim) and without a network (a user namespace with its own loopback only), on Xvfb.
# It opens a copy of <setup>, simulates and opens PulsimGui (shipped-python-test.mjs). The storyboard's fake
# Twist stands in for a board: no USB or serial port is touched.
#   tools/storyboard-shots/shipped-python.sh <port> <setup copy> <scratch folder>
set -eu
port="$1"; setup="$2"; scratch="$3"
root="$(cd "$(dirname "$0")/../.." && pwd)"
app="$root/app/applications/electron"
python="$app/tools/python/bin/python3"
[ -x "$python" ] || { echo "no shipped Python: run scripts/download-python.sh" >&2; exit 1; }
/usr/bin/python3 -c 'import pulsim' 2>/dev/null && { echo "the machine's python3 has Pulsim: not a clean test" >&2; exit 1; }
mkdir -p "$scratch/home" "$scratch/config" "$scratch/userdata"
Xvfb -displayfd 3 -screen 0 1920x1080x24 -nolisten tcp 3> "$scratch/display" > /dev/null 2>&1 &
xvfb=$!
trap 'kill $xvfb 2>/dev/null' EXIT
for _ in $(seq 1 20); do [ -s "$scratch/display" ] && break; sleep 0.25; done
node="$(command -v node)"
unshare -rn env -i HOME="$scratch/home" PATH=/usr/bin:/bin LANG=C.UTF-8 DISPLAY=":$(cat "$scratch/display")" \
    OWNSTUDIO_HOME="$scratch/home" THEIA_CONFIG_DIR="$scratch/config" OWNSTUDIO_STORYBOARD_BOARD=1 \
    bash -c '
        ip link set lo up
        cd "$1"
        "$2" . --remote-debugging-port="$3" --no-sandbox --user-data-dir="$4" "$5" > "$6/app.log" 2>&1 &
        for _ in $(seq 1 90); do "$7" -e "fetch(\"http://127.0.0.1:$3/json\").then(r => r.text()).then(t => process.exit(t.includes(\"\\\"page\\\"\") ? 0 : 1)).catch(() => process.exit(1))" && break; sleep 1; done
        "$7" "$8" "$3" "$5" "$9"; status=$?
        pkill -f -- "--remote-debugging-port=$3" || true
        exit $status
    ' _ "$app" "$root/app/node_modules/electron/dist/electron" "$port" "$scratch/userdata" "$setup" "$scratch" "$node" \
      "$root/tools/storyboard-shots/shipped-python-test.mjs" "$python"
