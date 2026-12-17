# SPDX-License-Identifier: LGPL-2.1
"""#54: trim pyside6-essentials in the shipped Python to what PulsimGui needs.

Run by scripts/download-python.sh with the shipped Python itself:

    tools/python/bin/python3 scripts/trim-pyside6.py

Keeps the Qt modules PulsimGui, pyqtgraph and qtawesome import (KEEP), the platform and image plugins, and
every Qt library those need (read with ldd); removes Qt Quick, QML, Designer, Help, the Qt tools (designer,
linguist, qmlls...), the C++ headers, the translations and the type descriptions. Prints the size before
and after.
"""
from __future__ import annotations

import os
import pathlib
import re
import shutil
import subprocess
import sys

KEEP = {"QtCore", "QtGui", "QtWidgets", "QtSvg", "QtSvgWidgets", "QtOpenGL", "QtOpenGLWidgets",
        "QtPrintSupport", "QtNetwork", "QtDBus", "QtConcurrent", "QtTest", "QtXml"}
PLUGINS = {"platforms", "platformthemes", "platforminputcontexts", "xcbglintegrations", "imageformats",
           "iconengines", "generic", "egldeviceintegrations", "wayland-decoration-client",
           "wayland-graphics-integration-client", "wayland-shell-integration", "tls", "networkinformation",
           "printsupport"}
DROP = ["Qt/qml", "Qt/translations", "Qt/metatypes", "Qt/libexec", "include", "typesystems", "glue", "doc",
        "scripts", "designer", "assistant", "linguist", "lrelease", "lupdate", "qmlformat", "qmllint", "qmlls",
        "svgtoqml", "libpyside6qml.abi3.so.6.12"]


def size(path: pathlib.Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file() and not f.is_symlink())


def needs(files: list[pathlib.Path], lib: pathlib.Path) -> set[str]:
    """The Qt libraries (names in Qt/lib) these files load, directly or through each other."""
    env = dict(os.environ, LD_LIBRARY_PATH=str(lib))
    seen: set[str] = set()
    todo = list(files)
    while todo:
        out = subprocess.run(["ldd", str(todo.pop())], capture_output=True, text=True, env=env).stdout
        for name, path in re.findall(r"^\s*(\S+) => (\S+)", out, re.MULTILINE):
            if pathlib.Path(path).parent == lib and name not in seen:
                seen.add(name)
                todo.append(lib / name)
    return seen


def main(root: pathlib.Path) -> None:
    before = size(root)
    plugins = root / "Qt" / "plugins"
    for kind in plugins.iterdir():
        if kind.name not in PLUGINS:
            shutil.rmtree(kind)
    for module in root.glob("Qt*.abi3.so"):
        name = module.name.split(".")[0]
        if name not in KEEP:
            module.unlink()
            for stub in root.glob(f"{name}.pyi"):
                stub.unlink()
    for name in DROP:
        path = root / name
        if path.is_dir():
            shutil.rmtree(path)
        elif path.exists():
            path.unlink()
    lib = root / "Qt" / "lib"
    kept = [*root.glob("Qt*.abi3.so"), *root.glob("libpyside6.abi3.so*"), *plugins.rglob("*.so")]
    wanted = needs(kept, lib)
    for library in lib.iterdir():
        if library.name not in wanted and library.name.startswith("lib"):
            library.unlink()
    print(f"PySide6: {before / 1e6:.0f} MB, trimmed to {size(root) / 1e6:.0f} MB")


if __name__ == "__main__":
    import PySide6
    main(pathlib.Path(PySide6.__file__).parent)
    sys.exit(0)
