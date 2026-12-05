#!/usr/bin/env python3
"""Can OwnStudio watch files on this computer? Exit 1, with what to do, when not.

    check-file-watching.py <a folder>

The check itself is ownstudio_lab.file_watching (#56), which the app also runs at start: it takes as many inotify
instances and watches as OwnStudio needs on one setup, then lets them go.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "app/python"))
from ownstudio_lab.file_watching import check  # noqa: E402

if __name__ == "__main__":
    result = check(sys.argv[1] if len(sys.argv) > 1 else ".")
    if not result["ok"]:
        print(result["message"], file=sys.stderr)
        sys.exit(1)
