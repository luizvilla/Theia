# SPDX-License-Identifier: LGPL-2.1
"""K3 (#135, Q363, Q366): the agents' OwnStudio tools, their request files, and the last record."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest

from ownstudio_lab import agent_tools as at

PYTHON_DIR = pathlib.Path(__file__).resolve().parents[1]


def fake_window(root, answers, stop):
    """Takes each request as OwnStudio's window does: delete it, then write <id>.answer.json."""
    folder = pathlib.Path(root) / at.REQUESTS
    seen = []
    while not stop.is_set():
        for path in folder.glob("*.json") if folder.is_dir() else []:
            if path.name.endswith(".answer.json"):
                continue
            request = json.loads(path.read_text())
            path.unlink()
            seen.append(request)
            (folder / f"{request['id']}.answer.json").write_text(json.dumps(answers(request)))
        time.sleep(0.02)
    return seen


class Tools(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name, "setup")
        (self.root / "ownstudio").mkdir(parents=True)
        (self.root / "ownstudio/setup.yaml").write_text("name: s\n")
        (self.root / "src").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def cli(self, *args, cwd=None):
        return subprocess.run([sys.executable, "-m", "ownstudio_lab.agent_tools", *args], cwd=cwd or self.root, capture_output=True, text=True,
                              env={**os.environ, "PYTHONPATH": str(PYTHON_DIR)}, timeout=60)

    def window(self, answers):
        stop = threading.Event()
        box = {}
        thread = threading.Thread(target=lambda: box.setdefault("seen", fake_window(self.root, answers, stop)))
        thread.start()
        self.addCleanup(lambda: (stop.set(), thread.join()))
        return lambda: (stop.set(), thread.join(), box["seen"])[2]

    def test_the_setup_is_found_from_a_subfolder(self):
        self.assertEqual(at.setup_root(self.root / "src"), self.root.resolve())
        with self.assertRaises(at.ToolError):
            at.setup_root(self.tmp.name)

    def test_a_request_is_answered_by_the_window_and_leaves_nothing_behind(self):
        seen = self.window(lambda r: {"ok": True, "text": f"Pointed at {r['args'][0]}."})
        out = self.cli("point", "Firmware", "Grey: the board runs another build.", "Board › Build and flash makes it match.", cwd=self.root / "src")
        self.assertEqual((out.returncode, out.stdout.strip()), (0, "Pointed at Firmware."), out.stderr)
        requests = seen()
        self.assertEqual([(r["tool"], r["args"]) for r in requests],
                         [("point", ["Firmware", "Grey: the board runs another build.", "Board › Build and flash makes it match."])])
        self.assertEqual(list((self.root / at.REQUESTS).iterdir()), [])

    def test_a_refusal_goes_to_stderr_with_its_code(self):
        self.window(lambda r: {"ok": False, "text": "Not now: ask the person to press Run.", "code": 4})
        out = self.cli("run")
        self.assertEqual(out.returncode, 4)
        self.assertEqual(out.stdout, "")
        self.assertIn("ask the person to press Run", out.stderr)

    def test_the_timing_check_is_asked_of_the_window_and_its_verdicts_printed(self):
        """T8: ownstudio-timing needs no takeover and no power; the window runs the check and answers with the verdicts."""
        seen = self.window(lambda r: {"ok": True, "text": "✓ fits: Worst tick 41.9 µs (RUN).\n\n.b-RUN ✓ worst tick 41.9 µs ≤ 80 µs budget"})
        out = self.cli("timing")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn(".b-RUN ✓", out.stdout)
        self.assertEqual([(r["tool"], r["args"]) for r in seen()], [("timing", [])])
        self.assertEqual(at.ANSWER_WITHIN_S["timing"], 15 * 60)

    def test_build_flash_and_run_carry_their_reason_and_takeover_proposes_or_ends(self):
        # K5 (#137, Q360): the agent gives each step its reason; ownstudio-takeover proposes the objective, or ends.
        seen = self.window(lambda r: {"ok": True, "text": "ok"})
        for args in (("build", "--reason", "Kp 0.03 -> 0.02"), ("flash", "--reason", "Kp 0.02"), ("run", "--reason", "run 2"),
                     ("takeover", "overshoot <= 5 %, settling <= 2 ms"), ("takeover", "--end", "objective met")):
            out = self.cli(*args)
            self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual([(r["tool"], r["args"]) for r in seen()], [
            ("build", ["--reason", "Kp 0.03 -> 0.02"]), ("flash", ["--reason", "Kp 0.02"]), ("run", ["--reason", "run 2"]),
            ("takeover", ["overshoot <= 5 %, settling <= 2 ms"]), ("takeover", ["--end", "objective met"])])

    def test_wrong_arguments_are_refused_before_asking_the_window(self):
        for args in (("build", "now"), ("run", "--reason"), ("takeover",), ("takeover", "--end")):
            out = self.cli(*args)
            self.assertEqual(out.returncode, 2, (args, out.stderr))

    def test_no_window_on_this_setup_says_so_and_removes_the_request(self):
        with self.assertRaises(at.ToolError) as caught:
            at.ask(self.root, "build", taken_within=0.3)
        self.assertEqual(str(caught.exception), at.NOT_OPEN)
        self.assertEqual(list((self.root / at.REQUESTS).iterdir()), [])

    def test_wrong_use_is_refused_before_asking(self):
        for args, said in ((["point", "Firmware"], "ownstudio-point <name>"), (["build", "--board"], "takes only --reason"),
                           (["power"], "No OwnStudio tool"), (["record", "--target", "bench"], "board or simulator")):
            out = self.cli(*args)
            self.assertEqual(out.returncode, 2, args)
            self.assertIn(said, out.stderr)
        self.assertFalse((self.root / at.REQUESTS).exists())
        outside = self.cli("build", cwd=self.tmp.name)
        self.assertEqual(outside.returncode, 2)
        self.assertIn("Not in an OwnStudio setup", outside.stderr)

    def record(self, name, target, date, verdict="PASS", md=None):
        folder = self.root / "ownstudio/records" / name / f"capture-{target}"
        folder.mkdir(parents=True)
        (folder / "record.json").write_text(json.dumps({"target": target, "date": date, "verdict": verdict}))
        if md:
            (folder / "record.md").write_text(md)

    def test_the_last_record_newest_first_by_target(self):
        out = self.cli("record")
        self.assertEqual(out.returncode, 1)
        self.assertIn("No run record yet", out.stderr)
        self.record("2026-12-01_a", "board", "2026-12-01T13:20:43+00:00", md="# Board capture\nOvershoot 0 %\n")
        self.record("2026-12-02_b", "simulator", "2026-12-02T09:00:00+00:00", md="# Simulated capture\nOvershoot 3 %\n")
        out = self.cli("record")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertTrue(out.stdout.startswith("ownstudio/records/2026-12-02_b/capture-simulator (simulator, 2026-12-02T09:00:00+00:00)"))
        self.assertIn("Overshoot 3 %", out.stdout)
        board = self.cli("record", "--target", "board")
        self.assertIn("Overshoot 0 %", board.stdout)
        listing = self.cli("record", "--list").stdout.splitlines()
        self.assertEqual(len(listing), 2)
        self.assertIn("simulator", listing[0])


if __name__ == "__main__":
    unittest.main()
