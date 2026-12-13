"""The stand-in GitHub of slice 3b's tests (Q347): bare repositories on disk, ``<root>/<owner>/<repo>.git``.

``OWNSTUDIO_GITHUB_ROOT=<root>`` makes OwnStudio's git fetch https://github.com/<owner>/<repo>.git from
there (git's ``insteadOf``), while the URLs written in a setup stay the real ones. The fake of GitHub's
API (sign-in, forks, private repositories, invitations, pull requests) joins it with L3.

    python -m ownstudio_lab.standin owntech <root>     OwnTech's libraries, as the window tests use them
"""

import json
import os
import subprocess
import sys
import tempfile

ENV = {"GIT_AUTHOR_NAME": "OwnTech", "GIT_AUTHOR_EMAIL": "dev@owntech.test",
       "GIT_COMMITTER_NAME": "OwnTech", "GIT_COMMITTER_EMAIL": "dev@owntech.test", "GIT_TERMINAL_PROMPT": "0"}


def _git(cwd, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(ENV)
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True, env=env).stdout


def bare_path(root, owner, name):
    return os.path.join(root, owner, f"{name}.git")


def make_repo(root, owner, name, files, branch="main", message="first"):
    """A bare repository with one commit of ``files`` ({path: text}) on ``branch``; returns its path."""
    path = bare_path(root, owner, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    _git(os.path.dirname(path), "init", "--quiet", "--bare", "-b", branch, path)
    commit(path, files, message, branch)
    return path


def commit(bare, files, message, branch="main"):
    """Commits ``files`` on ``branch`` of a bare repository (a branch made from the default when new); returns the sha."""
    with tempfile.TemporaryDirectory() as work:
        _git(work, "clone", "--quiet", bare, "w")
        w = os.path.join(work, "w")
        has = _git(w, "branch", "-r", "--list", f"origin/{branch}").strip()
        if has:
            _git(w, "checkout", "--quiet", branch)
        else:
            _git(w, "checkout", "--quiet", "-b", branch)
        for p, text in files.items():
            full = os.path.join(w, p)
            if text is None:
                if os.path.exists(full):
                    os.remove(full)
                continue
            os.makedirs(os.path.dirname(full) or w, exist_ok=True)
            with open(full, "w", encoding="utf-8") as f:
                f.write(text)
        _git(w, "add", "-A")
        _git(w, "commit", "--quiet", "--allow-empty", "-m", message)
        _git(w, "push", "--quiet", "origin", f"HEAD:refs/heads/{branch}")
        return _git(w, "rev-parse", "HEAD").strip()


def tag(bare, name, ref="main"):
    _git(bare, "tag", name, ref)


def head(bare, ref="main"):
    return _git(bare, "rev-parse", ref).strip()


def library(name, description, header, version="1.0.0"):
    """The files of a small PlatformIO library."""
    return {"library.json": json.dumps({"name": name, "version": version, "description": description}, indent=2) + "\n",
            f"src/{header}": f"#pragma once\n// {name} {version}\n",
            f"src/{os.path.splitext(header)[0]}.cpp": f'#include "{header}"\n'}


# OwnTech's libraries as Core's platformio.ini offers them in the tests: (lib_deps name, repository, line, header).
OWNTECH_LIBRARIES = [
    ("control_library", "control_library", "PI, PID and filters for the control law", "pid.h"),
    ("scope", "scopemimicry", "the firmware scope", "ScopeMimicry.h"),
    ("thingset", "thingset-zephyr", "data objects over USB", "thingset.h"),
]

CORE_LIB_DEPS = """lib_deps=
    control_library = https://github.com/owntech-foundation/control_library.git
    scope = https://github.com/owntech-foundation/scopemimicry.git
;    thingset = https://github.com/owntech-foundation/thingset-zephyr.git
"""


def owntech(root):
    """OwnTech's libraries on the stand-in, each with a main branch and a v1.0.0 tag; returns {repo: path}."""
    out = {}
    for _name, repo, line, header in OWNTECH_LIBRARIES:
        path = make_repo(root, "owntech-foundation", repo, library(repo, line, header))
        tag(path, "v1.0.0")
        out[repo] = path
    return out


def core(root):
    """A small Core on the stand-in: its platformio.ini reads src/app.ini and offers OwnTech's libraries."""
    ini = ("[platformio]\nextra_configs =\n    owntech/pio_extra.ini\n    src/app.ini\n"
           "lib_dir = owntech/lib\nlibdeps_dir = owntech/lib\n\n[env]\nboard = spin\n\n"
           "# PlatformIO libraries: uncomment a line to enable an OwnTech Power API Library.\n" + CORE_LIB_DEPS)
    return make_repo(root, "owntech-foundation", "Core", {
        "platformio.ini": ini, "src/main.cpp": "void setup_routine() {}\n", "src/app.ini": "[env]\n",
        "owntech/.gitignore": "lib\n", "zephyr/boards/README": "boards\n",
        ".gitignore": ".pio\n.vscode/c_cpp_properties.json\n.vscode/launch.json\n"})     # as Core's own


def example(examples_root, path="TWIST/DC_DC/buck_voltage_mode", code='#include "pid.h"\n#include "SpinAPI.h"\n\nvoid loop() {}\n'):
    """A one-example examples repository whose app.ini lists two of OwnTech's libraries, one by tag."""
    ex = os.path.join(examples_root, path)
    os.makedirs(ex, exist_ok=True)
    app_ini = ("[env]\nboard_shield = twist\n\nlib_deps=\n"
               "    control_library = https://github.com/owntech-foundation/control_library.git\n"
               "    scope = https://github.com/owntech-foundation/scopemimicry.git#v1.0.0\n")
    for name, text in {"main.cpp": code, "app.ini": app_ini}.items():
        with open(os.path.join(ex, name), "w", encoding="utf-8") as f:
            f.write(text)
    _git(examples_root, "init", "--quiet")
    return ex


def main(argv):
    if len(argv) == 3 and argv[1] == "owntech":
        print(json.dumps(owntech(argv[2]), indent=1))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
