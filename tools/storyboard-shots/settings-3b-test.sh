#!/usr/bin/env bash
# SPDX-License-Identifier: LGPL-2.1-only
# Slice 3b window tests on the stand-in GitHub (Q347): bare repositories under a throwaway folder, a Core
# whose platformio.ini offers OwnTech's libraries (the setup's "core" remote is Core's real URL, fetched from the
# stand-in through git's insteadOf), a setup with the buck example loaded (its libraries pinned). Per unit, what
# must exist before the window starts (L2: something new in Core and in a library, for the daily check).
# Usage: tools/storyboard-shots/settings-3b-test.sh <l1|l2|…> [port]      (after `npm run build` in app/)
set -eu
unit="$1"; port="${2:-9496}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="${OWNSTUDIO_SCRATCH:-/data/ownstudio/build}/settings-$unit"
py="${OWNSTUDIO_PYTHON:-$root/app/python/.venv/bin/python}"
rm -rf "$work"; mkdir -p "$work"
# No GIT_* variable may reach the setups' git (a caller started by git would point it at this repository).
for v in $(env | grep -o '^GIT_[A-Z_]*' || true); do unset "$v"; done
export OWNSTUDIO_GITHUB_ROOT="$work/github" OWNSTUDIO_HOME="$work/home" OWNSTUDIO_EXAMPLES="$work/examples"
export OWNSTUDIO_PYTHON="$py" OWNSTUDIO_OPEN_LOG="$work/opened.log"
export PYTHONPATH="$root/app/python${PYTHONPATH:+:$PYTHONPATH}"
setup="$("$py" - "$work" "$unit" <<'EOF'
import os, sys
from ownstudio_lab import setups as su, standin
work, unit = sys.argv[1], sys.argv[2]
github = os.path.join(work, "github")
standin.owntech(github)
standin.make_repo(github, "jean", "my_filters", standin.library("my_filters", "a notch filter", "notch.h"))
mirror = os.path.join(work, "home", ".cache", "core.git")
core = standin.core(github)
su.update_mirror(core, mirror)
setup = su.create_setup(mirror, os.path.join(work, "home", "twist-buck"), "twist", "twist-buck",
                        upstream="https://github.com/owntech-foundation/Core.git")
examples = os.path.join(work, "examples")
standin.example(examples)
out = su.load_example(setup, examples, "TWIST/DC_DC/buck_voltage_mode")
assert sorted(out["libraries"]["pinned"]) == ["control_library", "scope"], out
if unit == "l3":    # "What is it?" comes from the last milestone; a record that must never be shared
    su.milestone(setup, "Buck at 12 V, PI tuned")
    os.makedirs(os.path.join(setup, "ownstudio", "records"), exist_ok=True)
    open(os.path.join(setup, "ownstudio", "records", "capture.csv"), "w").write("t,v\n0,1\n")
if unit == "l2":    # news waiting for the daily check
    standin.commit(core, {"zephyr/new_board.txt": "a new board\n"}, "Spin: a new board file")
    standin.commit(standin.bare_path(github, "owntech-foundation", "control_library"),
                   {"src/pid.h": "// faster\n"}, "Filters: faster PI anti-windup")
print(setup)
EOF
)"
echo "setup: $setup"
# The fake of GitHub's API over the same stand-in (sign-in, forks, private repositories, invitations, pull requests).
"$py" -m ownstudio_lab.fake_github serve "$work/github" > "$work/fake-github.url" 2> "$work/fake-github.log" &
fake=$!
trap 'kill $fake 2> /dev/null' EXIT
for _ in $(seq 1 50); do [ -s "$work/fake-github.url" ] && break; sleep 0.1; done
export OWNSTUDIO_GITHUB_API="$(cat "$work/fake-github.url")" OWNSTUDIO_GITHUB_LOGIN="$(cat "$work/fake-github.url")"
"$root/tools/storyboard-shots/run.sh" "$port" "$setup" "$root/tools/storyboard-shots/settings-$unit-test.mjs" "$setup"
