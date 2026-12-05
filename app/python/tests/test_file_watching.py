# SPDX-License-Identifier: LGPL-2.1
"""#56: the file-watching check says what is short, and nothing when there is room.

The shortage is made in a user namespace of its own (`unshare -U -r`), whose inotify limits are its own: the user's
other programs (VS Code, Nextcloud) never lose an instance or a watch to this test.
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

PYTHON = sys.executable
HERE = pathlib.Path(__file__).resolve().parents[1]


def in_namespace(script, instances=None, watches=None):
    """Runs `script` (shell) in a user namespace with its own inotify limits; returns its stdout."""
    limits = "".join(f"echo {n} > /proc/sys/user/max_inotify_{k}; " for k, n in (("instances", instances), ("watches", watches)) if n is not None)
    done = subprocess.run(["unshare", "-U", "-r", "sh", "-c", limits + script], capture_output=True, text=True, timeout=60,
                          env={**os.environ, "PYTHONPATH": str(HERE)})
    if done.returncode != 0:
        raise AssertionError(done.stderr)
    return done.stdout


@unittest.skipUnless(sys.platform == "linux" and shutil.which("unshare"), "inotify and user namespaces are Linux's")
class FileWatching(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        for k in range(40):
            (self.root / f"d{k}").mkdir()

    def tearDown(self):
        shutil.rmtree(self.root)

    def check(self, **limits):
        return json.loads(in_namespace(f"{PYTHON} -m ownstudio_lab.file_watching {self.root}", **limits))

    def test_room_says_nothing(self):
        result = self.check()
        self.assertEqual((result["ok"], result["missing"], result["message"]), (True, None, ""))

    def test_instances_taken_by_another_program(self):
        # Another program holds every instance this user may have; then OwnStudio's check runs.
        holder = (f"{PYTHON} -c \"import ctypes,time,sys; l=ctypes.CDLL(None); "
                  "[l.inotify_init() for _ in range(64)]; time.sleep(30)\" & h=$!; sleep 1; ")
        result = json.loads(in_namespace(holder + f"{PYTHON} -m ownstudio_lab.file_watching {self.root}; kill $h", instances=20))
        self.assertFalse(result["ok"])
        self.assertEqual(result["missing"], "instances")
        self.assertIn("every inotify instance this user", result["message"])
        self.assertIn("sudo sysctl fs.inotify.max_user_watches=524288 fs.inotify.max_user_instances=512", result["message"])

    def test_watches_used_up(self):
        result = self.check(watches=10)
        self.assertEqual((result["ok"], result["missing"]), (False, "watches"))
        self.assertIn("every inotify watch this user", result["message"])


if __name__ == "__main__":
    unittest.main()
