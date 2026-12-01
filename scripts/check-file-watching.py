#!/usr/bin/env python3
"""Can OwnStudio watch files on this computer? Exit 1, with what to do, when not.

    check-file-watching.py <a folder with at least WATCHES folders under it>

Linux limits how many inotify instances and watches one user may hold, over all
programs. This takes as many as OwnStudio needs on one setup, then lets them go.
"""
import ctypes
import os
import sys

INSTANCES = 8       # the window, the backend, the watcher process, the plugin host, with some room
WATCHES = 3000      # a setup holds about 900 folders; the app and its plugins add to it
libc = ctypes.CDLL(None, use_errno=True)


def short_of(root):
    """What is missing ("instances" or "watches"), or None."""
    fds = []
    try:
        for _ in range(INSTANCES):
            fd = libc.inotify_init()
            if fd < 0:
                return "instances"
            fds.append(fd)
        taken = 0
        for folder, names, _ in os.walk(root):
            if taken >= WATCHES:
                break
            if libc.inotify_add_watch(fds[0], os.fsencode(folder), 0x100) < 0:      # IN_CREATE
                return "watches"
            taken += 1
        return None
    finally:
        for fd in fds:
            os.close(fd)


if __name__ == "__main__":
    missing = short_of(sys.argv[1]) if sys.platform == "linux" else None
    if missing:
        print(f"This computer has no file-watching room left for OwnStudio (inotify {missing}; other programs hold it).\n"
              "Without it, a loaded example, a PulsimGui save or a new file never shows in the window. Either close\n"
              "VS Code windows or Nextcloud, or raise the limits until the next restart:\n"
              "  sudo sysctl fs.inotify.max_user_watches=524288 fs.inotify.max_user_instances=512", file=sys.stderr)
        sys.exit(1)
