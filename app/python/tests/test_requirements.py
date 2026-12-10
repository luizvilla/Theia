# SPDX-License-Identifier: LGPL-2.1
"""W7: a setup's requirements, judged from its records, greyed when the setup changed since."""
import json
import pathlib
import subprocess
import tempfile
import unittest

from ownstudio_lab import requirements

REQUIREMENTS = """
requirements:
  - {id: REQ-RIPPLE, title: Ripple < 1 %, block: power, below: 1, unit: "%", verified_by: [capture/CAPTURE.ripple]}
  - {id: REQ-SETTLE, title: Settling < 5 ms, block: controller, verified_by: [step-test/CHECK.1]}
  - {id: REQ-EFF, title: Efficiency > 90 %, port: LOW1, above: 90, unit: "%", verified_by: [efficiency/EFF]}
  - {id: REQ-ODD, title: Nowhere, block: nowhere, verified_by: []}
"""


def git(folder, *args):
    return subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                          check=True, capture_output=True, text=True).stdout.strip()


class Requirements(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.setup = pathlib.Path(self.dir.name)
        (self.setup / "ownstudio").mkdir()
        (self.setup / "src").mkdir()
        (self.setup / "src/main.cpp").write_text("int main() {}\n")
        (self.setup / "ownstudio/setup.yaml").write_text("board: twist\ncanvas:\n  nodes: []\n  probes: []\n")
        (self.setup / "ownstudio/requirements.yaml").write_text(REQUIREMENTS)
        (self.setup / ".gitignore").write_text("ownstudio/records/\n")
        git(self.setup, "init", "-q")
        git(self.setup, "add", "-A")
        git(self.setup, "commit", "-qm", "setup")
        self.head = git(self.setup, "rev-parse", "HEAD")

    def tearDown(self):
        self.dir.cleanup()

    def record(self, campaign, name, target, date, cases, commit=None):
        out = self.setup / "ownstudio/records" / campaign / f"{name}-{target}"
        out.mkdir(parents=True)
        (out / "record.json").write_text(json.dumps({
            "procedure": name.upper(), "target": target, "date": date, "verdict": "PASS",
            "mission": {"commit": commit or self.head, "dirty": False}, "cases": cases}))

    def by_id(self):
        return {r["id"]: r for r in requirements.setup_requirements(self.setup)["requirements"]}

    def test_no_file_no_requirements(self):
        (self.setup / requirements.FILE).unlink()
        self.assertEqual(requirements.setup_requirements(self.setup), {"file": False, "requirements": [], "problems": []})

    def test_not_measured_and_problems(self):
        result = requirements.setup_requirements(self.setup)
        states = {r["id"]: (r["state"], r["block"]) for r in result["requirements"]}
        self.assertEqual(states, {"REQ-RIPPLE": ("none", "power"), "REQ-SETTLE": ("none", "controller"),
                                  "REQ-EFF": ("none", "power"), "REQ-ODD": ("none", None)})
        self.assertEqual(len(result["problems"]), 2, result["problems"])

    def test_limits_judge_an_information_case(self):
        info = {"id": "CAPTURE.ripple", "title": "Output ripple", "verdict": "INFO", "measured": 0.4, "unit": "%"}
        self.record("c1", "capture", "board", "2026-12-05T03:12:00+00:00", [info])
        self.assertEqual(self.by_id()["REQ-RIPPLE"]["state"], "pass")
        self.record("c2", "capture", "board", "2026-12-06T03:12:00+00:00", [{**info, "measured": 1.3}])
        ripple = self.by_id()["REQ-RIPPLE"]
        self.assertEqual((ripple["state"], ripple["last"]["measured"], ripple["last"]["path"]),
                         ("fail", 1.3, "ownstudio/records/c2/capture-board"))

    def test_latest_record_wins_and_other_target_is_given(self):
        check = {"id": "CHECK.1", "title": "settling", "measured": 4.8, "expected": 5, "unit": "ms", "passed": True}
        self.record("c1", "step-test", "simulator", "2026-12-05T03:00:00+00:00", [check])
        self.record("c2", "step-test", "board", "2026-12-05T03:12:00+00:00", [{**check, "measured": 8.9, "passed": False}])
        settle = self.by_id()["REQ-SETTLE"]
        self.assertEqual((settle["state"], settle["last"]["target"], settle["last"]["measured"]), ("fail", "board", 8.9))
        self.assertEqual((settle["other"]["target"], settle["other"]["state"], settle["other"]["measured"]), ("simulator", "pass", 4.8))

    def test_unit_mismatch_is_a_problem_not_a_verdict(self):
        self.record("c1", "capture", "board", "2026-12-05T03:12:00+00:00",
                    [{"id": "CAPTURE.ripple", "verdict": "INFO", "measured": 0.1, "unit": "V"}])
        result = requirements.setup_requirements(self.setup)
        ripple = next(r for r in result["requirements"] if r["id"] == "REQ-RIPPLE")
        self.assertEqual(ripple["state"], "none")
        self.assertTrue(any("measured in V" in p for p in result["problems"]))

    def test_stale_after_a_setup_change_not_after_a_probe(self):
        self.record("c1", "capture", "board", "2026-12-05T03:12:00+00:00",
                    [{"id": "CAPTURE.ripple", "verdict": "INFO", "measured": 0.4, "unit": "%"}])
        self.assertFalse(self.by_id()["REQ-RIPPLE"]["last"]["stale"])
        # a live-bar probe, and the requirements themselves, change nothing measured
        (self.setup / "ownstudio/setup.yaml").write_text(
            "board: twist\ncanvas:\n  nodes: []\n  probes: [{kind: monitor, object: Measurements/V_LOW1}]\n")
        (self.setup / requirements.FILE).write_text(REQUIREMENTS.replace("below: 1,", "below: 2,"))
        git(self.setup, "commit", "-qam", "probe")
        self.assertFalse(self.by_id()["REQ-RIPPLE"]["last"]["stale"])
        # the code changes, not yet committed: stale at once
        (self.setup / "src/main.cpp").write_text("int main() { return 1; }\n")
        self.assertTrue(self.by_id()["REQ-RIPPLE"]["last"]["stale"])
        git(self.setup, "commit", "-qam", "code")
        self.assertTrue(self.by_id()["REQ-RIPPLE"]["last"]["stale"])

    def test_unknown_commit_is_not_greyed_on_a_guess(self):
        self.record("c1", "capture", "board", "2026-12-05T03:12:00+00:00",
                    [{"id": "CAPTURE.ripple", "verdict": "INFO", "measured": 0.4, "unit": "%"}], commit="0" * 40)
        self.assertFalse(self.by_id()["REQ-RIPPLE"]["last"]["stale"])

    def test_bad_file_says_why(self):
        (self.setup / requirements.FILE).write_text("requirements: [unclosed\n")
        result = requirements.setup_requirements(self.setup)
        self.assertEqual(result["requirements"], [])
        self.assertIn("does not read", result["problems"][0])


if __name__ == "__main__":
    unittest.main()
