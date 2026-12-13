#!/usr/bin/env bash
# SPDX-License-Identifier: LGPL-2.1-only
# Slice 3b L1 window test on the stand-in GitHub (Q347): bare repositories under a throwaway folder, a Core
# whose platformio.ini offers OwnTech's libraries, a setup with the buck example loaded (its libraries pinned).
# Usage: tools/storyboard-shots/settings-l1-test.sh [port]      (after `npm run build` in app/)
set -eu
port="${1:-9496}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="${OWNSTUDIO_SCRATCH:-/data/ownstudio/build}/settings-l1"
py="${OWNSTUDIO_PYTHON:-$root/app/python/.venv/bin/python}"
rm -rf "$work"; mkdir -p "$work"
# No GIT_* variable may reach the setups' git (a caller started by git would point it at this repository).
for v in $(env | grep -o '^GIT_[A-Z_]*' || true); do unset "$v"; done
export OWNSTUDIO_GITHUB_ROOT="$work/github" OWNSTUDIO_HOME="$work/home" OWNSTUDIO_EXAMPLES="$work/examples"
export OWNSTUDIO_PYTHON="$py" OWNSTUDIO_OPEN_LOG="$work/opened.log"
export PYTHONPATH="$root/app/python${PYTHONPATH:+:$PYTHONPATH}"
setup="$("$py" - "$work" <<'EOF'
import os, sys
from ownstudio_lab import setups as su, standin
work = sys.argv[1]
github = os.path.join(work, "github")
standin.owntech(github)
standin.make_repo(github, "jean", "my_filters", standin.library("my_filters", "a notch filter", "notch.h"))
mirror = os.path.join(work, "home", ".cache", "core.git")
su.update_mirror(standin.core(github), mirror)
setup = su.create_setup(mirror, os.path.join(work, "home", "twist-buck"), "twist", "twist-buck")
examples = os.path.join(work, "examples")
standin.example(examples)
out = su.load_example(setup, examples, "TWIST/DC_DC/buck_voltage_mode")
assert sorted(out["libraries"]["pinned"]) == ["control_library", "scope"], out
print(setup)
EOF
)"
echo "setup: $setup"
"$root/tools/storyboard-shots/run.sh" "$port" "$setup" "$root/tools/storyboard-shots/settings-l1-test.mjs" "$setup"
