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
# Core's own URL, served by the stand-in through git's insteadOf (a caller's local Core, as the acceptance runner sets, is not).
# The Core mirror is made below from the stand-in, so the app's mirror update fetches from there, never from GitHub.
export OWNSTUDIO_CORE_UPSTREAM="https://github.com/owntech-foundation/Core.git"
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
if [ "$unit" = l4 ]; then   # colleagues who shared, each from their own OwnStudio home and GitHub account
"$py" - "$work" <<'EOF'
import json, os, sys, urllib.request
import yaml
from ownstudio_lab import github as gh, setups as su, sharing, standin
work = sys.argv[1]
core = standin.bare_path(os.path.join(work, "github"), "owntech-foundation", "Core")
api = os.environ["OWNSTUDIO_GITHUB_API"]
for login, name, what, visibility, invite in [("jean", "twist-boost", "Boost at 48 V, PI retuned", "public", []),
                                               ("mariana", "buck-mppt", "MPPT on the solar panel, first try", "private", ["luizvilla"])]:
    os.environ["OWNSTUDIO_HOME"] = home = os.path.join(work, f"home-{login}")
    mirror = os.path.join(home, ".cache", "core.git")
    su.update_mirror(core, mirror)
    setup = su.create_setup(mirror, os.path.join(home, "setups", name), "twist", name, upstream="https://github.com/owntech-foundation/Core.git")
    su.load_example(setup, os.path.join(work, "examples"), "TWIST/DC_DC/buck_voltage_mode")
    path = os.path.join(setup, su.SETUP_FILE)
    data = yaml.safe_load(open(path))
    data["canvas"] = {"nodes": [{"id": "board", "part": "twist", "x": 300, "y": 120}, {"id": "load", "part": "resistor", "x": 620, "y": 200}],
                      "wires": [{"from": {"node": "board", "port": "out"}, "to": {"node": "load", "port": "a"}}]}
    yaml.safe_dump(data, open(path, "w"), sort_keys=False)
    su.commit_event(setup, "save", f"{login}: a load on the output")
    code = gh.start_sign_in()
    req = urllib.request.Request(api + "/_fake/approve", data=json.dumps({"user_code": code["user_code"], "login": login}).encode(),
                                 method="POST", headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()
    gh.poll_sign_in(code["device_code"])
    sharing.share(setup, visibility, what)
    if invite:
        sharing.invite(setup, invite)
EOF
fi
if [ "$unit" = l5 ]; then   # jean shared; luizvilla opened it from the gallery; jean shared 3 more dots since
setup="$("$py" - "$work" "$root/boards" <<'EOF'
import json, os, sys, urllib.request
from ownstudio_lab import gallery, github as gh, setups as su, sharing, standin
work = sys.argv[1]
core = standin.bare_path(os.path.join(work, "github"), "owntech-foundation", "Core")
api = os.environ["OWNSTUDIO_GITHUB_API"]
def sign_in(login):
    code = gh.start_sign_in()
    urllib.request.urlopen(urllib.request.Request(api + "/_fake/approve", data=json.dumps({"user_code": code["user_code"], "login": login}).encode(),
                                                  method="POST", headers={"Content-Type": "application/json"})).read()
    gh.poll_sign_in(code["device_code"])
os.environ["OWNSTUDIO_HOME"] = jean_home = os.path.join(work, "home-jean")
su.update_mirror(core, os.path.join(jean_home, ".cache", "core.git"))
jean = su.create_setup(os.path.join(jean_home, ".cache", "core.git"), os.path.join(jean_home, "setups", "twist-boost"), "twist", "twist-boost",
                       upstream="https://github.com/owntech-foundation/Core.git", board_root=sys.argv[2])   # as the app makes it
su.load_example(jean, os.path.join(work, "examples"), "TWIST/DC_DC/buck_voltage_mode")
sign_in("jean")
sharing.share(jean, "public", "Boost at 48 V, PI retuned")
os.environ["OWNSTUDIO_HOME"] = home = os.path.join(work, "home")
sign_in("luizvilla")
gallery.follow("jean")
copy = gallery.open_card("jean", "Core", su.current_branch(jean), os.path.join(home, ".cache", "core.git"),
                         upstream="https://github.com/owntech-foundation/Core.git")["setup"]
os.environ["OWNSTUDIO_HOME"] = jean_home
for e, summary in (("build", "jean: built at 48 V"), ("run", "jean: ran the boost"), ("milestone", "milestone: 48 V")):
    open(os.path.join(jean, "ownstudio", "notes.txt"), "a").write(summary + "\n")
    su.commit_event(jean, e, summary)
sharing.share(jean, "public", "Boost at 48 V, PI retuned")
print(copy)
EOF
)"
echo "setup: $setup (jean's share, opened)"
fi
"$root/tools/storyboard-shots/run.sh" "$port" "$setup" "$root/tools/storyboard-shots/settings-$unit-test.mjs" "$setup"
