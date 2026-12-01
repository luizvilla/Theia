#!/usr/bin/env bash
# Try OwnStudio 2.0 (slice 1) from the Start page, with a fresh home and profile.
#
#   scripts/try-ownstudio.sh
#
# Everything goes to /data/ownstudio/try/<date-time>/: OwnStudio's home (your
# setups, the Core mirror), the app profile, and notes.md for your remarks.
# It stops before starting anything when the app's Python has the wrong Pulsim, or
# when this computer has no room left for OwnStudio to watch files. It prints the
# address of the bench checklist, with the commit under test and this trial in it.
# Nothing touches ~/OwnStudio or an earlier trial. Build the app first:
#   (cd app && npm run build)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# One Python for the board bridge, the simulator and PulsimGui (app/python/.venv).
export OWNSTUDIO_PYTHON="${OWNSTUDIO_PYTHON:-$here/app/python/.venv/bin/python}"

# The plant runs at 100 ns, which is right only with exact PWM edges: stock Pulsim 2.0.0 gives
# wrong curves there, with no warning. Pulsim 2.1.0 joins this list with ticket #53.
pulsim="$("$OWNSTUDIO_PYTHON" -c 'import importlib.metadata as m; print(m.version("pulsim"))' 2>/dev/null || echo missing)"
case "$pulsim" in
    2.0.0+exactedges) ;;
    *)  echo "Pulsim in $OWNSTUDIO_PYTHON is $pulsim; the trial needs 2.0.0+exactedges (wrong curves otherwise). Run" >&2
        echo "  uv pip install --python $OWNSTUDIO_PYTHON --no-deps --reinstall-package pulsim /data/ownstudio/pulsim" >&2
        exit 1 ;;
esac

# OwnStudio learns of a new branch, a new file or a PulsimGui save by watching files. With the user's
# inotify limits used up (VS Code, Nextcloud), it starts and simply never notices: say so instead.
if ! "$OWNSTUDIO_PYTHON" "$here/scripts/check-file-watching.py" "$here/app/node_modules"; then
    exit 1
fi

run="/data/ownstudio/try/$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$run/home/.cache" "$run/config" "$run/userdata"

examples="${OWNSTUDIO_EXAMPLES:-$HOME/code/examples}"
branch="$(git -C "$examples" branch --show-current 2>/dev/null || true)"
if [ "$branch" != "ownstudio/buck-extras" ]; then
    echo "The buck example needs OwnStudio's extras: in $examples, run" >&2
    echo "  git checkout ownstudio/buck-extras" >&2
    exit 1
fi

# Core comes from the local mirror of earlier sessions when there is one (offline, seconds);
# otherwise OwnStudio mirrors github.com/owntech-foundation/Core on the first new setup.
local_core=/data/ownstudio/build/nav-home/.cache/core.git
[ -d "$local_core/refs" ] && export OWNSTUDIO_CORE_UPSTREAM="${OWNSTUDIO_CORE_UPSTREAM:-$local_core}"

cat > "$run/notes.md" <<NOTES
# OwnStudio trial, $(date +%Y-%m-%d)

One line per remark: where (workbench, panel), what happened, what you expected.
Mark each: **bug** (broken), **friction** (works, but awkward), **missing**, **idea**, **good**.
The nine steps are SPEC §2's; docs/try-it.md says how to do each.

## 1. Source, Twist and load on the canvas
## 2. The inside of the Twist
## 3. Load an example
## 4. Build and flash
## 5. Switch on and capture a step
## 6. The simulator with the same parameters, and its circuit
## 7. Simulate, drawn over the measurement
## 8. Change a parameter in Design
## 9. Run again, change the code, go back in time
## The AI (if you try Claude Code or Codex)
## Overall: good enough? If not, what first?
NOTES

export OWNSTUDIO_HOME="$run/home"
export OWNSTUDIO_EXAMPLES="$examples"
export OWNSTUDIO_BOARDS="$here/boards"
export OWNSTUDIO_PIO="${OWNSTUDIO_PIO:-$HOME/.platformio/penv/bin/pio}"
export OWNSTUDIO_MCUMGR="${OWNSTUDIO_MCUMGR:-/data/ownstudio/build/core-otf/owntech/third_party/mcumgr}"
# The simulator compiles control.cpp with OwnTech's control library; it does not look inside .pio.
export OWNSTUDIO_CONTROL_LIBRARY="${OWNSTUDIO_CONTROL_LIBRARY:-/data/ownstudio/build/cache/control_library-1ef8097}"
export THEIA_CONFIG_DIR="$run/config"

echo "OwnStudio trial in $run"
echo "  setups:     $run/home/setups"
echo "  your notes: $run/notes.md"

# The checklist, served on this computer only: a browser in a Flatpak or snap cannot open a file
# here with the trial in its address, and one address keeps every trial's answers together.
commit="$(git -C "$here" rev-parse --short HEAD)"
# Untracked files are not counted: crash logs and editor folders do not change what is tested.
[ -z "$(git -C "$here" status --porcelain --untracked-files=no)" ] || commit="$commit-dirty"
checklist="http://127.0.0.1:${OWNSTUDIO_CHECKLIST_PORT:=8955}/bench-checklist.html"
served() { curl -s --max-time 2 "$checklist" | cmp -s - "$here/docs/bench-checklist.html"; }
if ! served; then
    "$OWNSTUDIO_PYTHON" -m http.server "$OWNSTUDIO_CHECKLIST_PORT" --bind 127.0.0.1 --directory "$here/docs" >/dev/null 2>&1 &
    for _ in 1 2 3 4 5 6 7 8 9 10; do served && break; sleep 0.3; done
fi
if served; then
    echo "  checklist:  $checklist?session=$(basename "$run")&commit=$commit&trial=$run"
    echo "              (open while this terminal is; your answers stay in the browser)"
else
    echo "  checklist:  $here/docs/bench-checklist.html (port $OWNSTUDIO_CHECKLIST_PORT is taken; type the commit in the page: $commit)"
fi
cd "$here/app/applications/electron"
npm run download:plugins >/dev/null           # skips the ones already there; fetches new ones (F12: Git Graph)
"$here/scripts/download-clangd.sh"          # F5: clangd ships with OwnStudio
exec env -u ELECTRON_RUN_AS_NODE "$here/app/node_modules/electron/dist/electron" . --no-sandbox --plugins=local-dir:plugins \
    --user-data-dir="$run/userdata"
