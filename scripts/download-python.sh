#!/usr/bin/env bash
# #54 (Q233): OwnStudio ships its own Python, like clangd: the user installs nothing.
# Puts a relocatable CPython (python-build-standalone) in app/applications/electron/tools/python/, with the
# wheels of app/python/requirements.lock (exact versions, hash-checked: Pulsim, PulsimGui and the rest)
# and ownstudio_lab itself. The installer (#5) bundles that folder.
#
#   scripts/download-python.sh            # fill or refresh tools/python (skips what is already there)
#   scripts/download-python.sh --check    # then run the duty-slope test with it (Q234; needs the app built)
#   scripts/download-python.sh --lock     # write requirements.lock again from pyproject.toml (needs uv)
#
# PySide6: only pyside6-essentials (QtCore, QtGui, QtWidgets, QtSvg...) is installed; the add-ons
# (WebEngine, Charts, 3D...) that the pyside6 meta-package pulls are left out (PulsimGui does not use them).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dest="${OWNSTUDIO_PYTHON_DEST:-$here/app/applications/electron/tools/python}"
lock="$here/app/python/requirements.lock"
windows=false

python_version="3.12.16"
release="20261215"
case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)
        triple="x86_64-unknown-linux-gnu"
        sha256="482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad" ;;
    MINGW64*-x86_64|MSYS*-x86_64)
        # Windows rush: Git Bash on Windows. PlatformIO comes inside this Python (requirements-windows.lock).
        windows=true
        lock="$here/app/python/requirements-windows.lock"
        triple="x86_64-pc-windows-msvc"
        sha256="51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da" ;;
    *)  echo "download-python.sh: no pinned Python for $(uname -s) $(uname -m) yet" >&2; exit 1 ;;
esac
archive="cpython-$python_version+$release-$triple-install_only_stripped.tar.gz"
url="https://github.com/astral-sh/python-build-standalone/releases/download/$release/$archive"

if [ "${1:-}" = "--lock" ]; then
    cd "$here/app/python"
    uv pip compile pyproject.toml build.in --generate-hashes --python-version 3.12 \
        --python-platform x86_64-manylinux_2_34 \
        --no-emit-package pyside6 --no-emit-package pyside6-addons \
        --no-emit-package pyside6-webengine --no-emit-package pyside6-pdf \
        --custom-compile-command "scripts/download-python.sh --lock" -o requirements.lock
    uv pip compile pyproject.toml build.in windows.in --generate-hashes --python-version 3.12 \
        --python-platform x86_64-pc-windows-msvc \
        --no-emit-package pyside6 --no-emit-package pyside6-addons \
        --no-emit-package pyside6-webengine --no-emit-package pyside6-pdf \
        --custom-compile-command "scripts/download-python.sh --lock" -o requirements-windows.lock
    exit 0
fi

if $windows; then python="$dest/python.exe"; site="Lib/site-packages"; else python="$dest/bin/python3"; site="lib/python3.12/site-packages"; fi
# What the folder was made from: the Python, the lock, and ownstudio_lab's sources.
stamp="$( { echo "$archive $sha256"; cat "$lock";
            find "$here/app/python/ownstudio_lab" "$here/app/python/pyproject.toml" "$here/scripts/trim-pyside6.py" -type f \
                 \( -name '*.py' -o -name '*.json' -o -name '*.cpp' -o -name '*.toml' \) -print0 \
                 | sort -z | xargs -0 sha256sum; } | sha256sum | cut -d' ' -f1)"
if [ ! -x "$python" ] || [ "$(cat "$dest/.ownstudio-stamp" 2>/dev/null)" != "$stamp" ]; then
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    cache="${XDG_CACHE_HOME:-$HOME/.cache}/ownstudio"
    mkdir -p "$cache"
    if ! echo "$sha256  $cache/$archive" | sha256sum -c --status 2>/dev/null; then
        echo "Downloading Python $python_version…"
        curl -sSfL -o "$cache/$archive.part" "$url"
        echo "$sha256  $cache/$archive.part" | sha256sum -c --status \
            || { echo "download-python.sh: $archive does not have the pinned SHA-256" >&2; exit 1; }
        mv "$cache/$archive.part" "$cache/$archive"
    fi
    tar -xzf "$cache/$archive" -C "$tmp"          # gives python/
    if $windows; then py="$tmp/python/python.exe"; else py="$tmp/python/bin/python3"; fi
    "$py" -m pip install --quiet --disable-pip-version-check --no-warn-script-location \
        --no-deps --require-hashes --only-binary :all: -r "$lock"
    "$py" -m pip install --quiet --disable-pip-version-check --no-warn-script-location \
        --no-deps --no-build-isolation --no-index "$here/app/python"
    rm -rf "$here/app/python/build"             # setuptools' work folder
    # What PulsimGui does not use: Qt Quick, QML, Designer, the Qt tools (scripts/trim-pyside6.py), and the
    # packages' own test suites.
    $windows || "$py" -I "$here/scripts/trim-pyside6.py"   # reads ldd: Linux only
    find "$tmp/python/$site" -depth -type d \( -name tests -o -name test \) -not -path "*/platformio/*" -exec rm -rf {} +
    # Byte-code is written where Python first runs: the installed folder may be read-only.
    "$py" -m compileall -q -j 0 "$tmp/python/$(dirname "$site")" >/dev/null || true
    echo "$stamp" > "$tmp/python/.ownstudio-stamp"
    rm -rf "$dest" && mkdir -p "$(dirname "$dest")"
    mv "$tmp/python" "$dest"
fi
"$python" -c 'import pulsim, pulsimgui, ownstudio_lab, PySide6.QtWidgets; print("Python", __import__("sys").version.split()[0], "with Pulsim", pulsim.__version__)'
$windows && "$python" -m platformio --version
echo "  $(du -sh "$dest" | cut -f1) in $dest"

if [ "${1:-}" = "--check" ]; then
    # Q234: the simulator has no path without exact gate edges: the shipped Python must pass the duty slope.
    # -P and tests/ as the top: ownstudio_lab is the installed one, not app/python's.
    cd "$here/app/python"
    env -u PYTHONPATH -u GIT_DIR -u GIT_WORK_TREE \
        OWNSTUDIO_SETUP_READER="${OWNSTUDIO_SETUP_READER:-$here/app/packages/ownstudio-core/lib/node/read-setup-cli.js}" \
        OWNSTUDIO_BOARDS="${OWNSTUDIO_BOARDS:-$here/boards}" \
        "$python" -P -m unittest discover -s tests -t tests -p test_simulation.py -k test_duty_slope_through_the_c_block
    "$python" -P -c 'import ownstudio_lab, sys; sys.exit(0 if "site-packages" in ownstudio_lab.__file__ else "ownstudio_lab is not the installed one")'
fi
