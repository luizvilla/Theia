# SPDX-License-Identifier: LGPL-2.1
"""Can OwnStudio watch files on this computer? (#56)

Linux limits how many inotify instances and watches one user may hold, over all programs. When Nextcloud and
VS Code have taken them, OwnStudio still starts, but a loaded example, a PulsimGui save or a new file never shows in
the window, and only the log says `inotify_init() failed`. At start, the backend asks this module: it takes as many
instances and watches as OwnStudio needs on one setup, then lets them go.

    python -m ownstudio_lab.file_watching <folder>      → {"ok": true} or {"ok": false, "missing": "instances", ...}

The figures are what one OwnStudio window holds on the trial's setup (measured 2026-12-05, #56), with room to spare.
"""
import ctypes
import json
import os
import sys

INSTANCES = 8       # measured: one window holds 4 (Electron 1, its network process 1, the backend 2); twice that
WATCHES = 3000      # measured: about 320 on the trial's setup (311 of them the backend's); room for a larger one
IN_CREATE = 0x100

WARNING = ("This computer has no room left to watch files for OwnStudio: other programs (often VS Code or Nextcloud) "
           "hold every inotify {one} this user may have. Without it, a loaded example, a PulsimGui save or a new "
           "file does not show in the window. Close some of those programs and restart "
           "OwnStudio, or raise the limits until the next restart: "
           "sudo sysctl fs.inotify.max_user_watches=524288 fs.inotify.max_user_instances=512")


def _limits():
    out = {}
    for name in ("max_user_instances", "max_user_watches"):
        try:
            out[name] = int(open(f"/proc/sys/fs/inotify/{name}").read())
        except (OSError, ValueError):
            pass
    return out


def short_of(root, instances=INSTANCES, watches=WATCHES):
    """What is missing ("instances" or "watches"), or None. Takes them, then lets them all go."""
    libc = ctypes.CDLL(None, use_errno=True)
    fds = []
    try:
        for _ in range(instances):
            fd = libc.inotify_init()
            if fd < 0:
                return "instances"
            fds.append(fd)
        taken = 0
        for folder, _names, _files in os.walk(root):
            if taken >= watches:
                break
            if libc.inotify_add_watch(fds[0], os.fsencode(folder), IN_CREATE) < 0:
                if ctypes.get_errno() == 28:        # ENOSPC: no watch left (EACCES on one folder is not a shortage)
                    return "watches"
                continue
            taken += 1
        return None
    finally:
        for fd in fds:
            os.close(fd)


def check(root):
    """{"ok": bool, "missing": None | "instances" | "watches", "message": str, "limits": {...}}; always ok off Linux."""
    missing = short_of(root) if sys.platform == "linux" else None
    return {"ok": missing is None, "missing": missing, "message": WARNING.format(one={"instances": "instance", "watches": "watch"}[missing]) if missing else "",
            "limits": _limits() if sys.platform == "linux" else {}}


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    print(json.dumps(check(args[0] if args else os.getcwd())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
