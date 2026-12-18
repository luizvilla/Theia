# SPDX-License-Identifier: LGPL-2.1
"""T2: the Timing check (ADR 0034), on the fake TIMING firmware."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from ownstudio_lab import timing  # noqa: E402

MAIN = textwrap.dedent("""
    #include "SpinAPI.h"
    void loop_critical_task();
    void setup_routine() {
        task.createCritical(loop_critical_task, 100);   // 100 us
        task.startCritical();
    }
    void loop_critical_task() {
        meas = read_sensors();
        {   OWN_TIMING("observer");   // section ends with the block
            double x_hat[4] = kalman_predict(x_prev, duty);
            kalman_correct(x_hat, meas.v_low, meas.i_low);
        }
        {   OWN_TIMING("pi_loop");
            duty = pi.calculateWithReturn(v_ref, meas.v_low);
        }
        shield.power.setDutyCycle(LEG1, duty);
    }
""")


def git(repo, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@e", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@e")
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True, env=env).stdout


class SetupCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.s = pathlib.Path(self.tmp.name)
        (self.s / "ownstudio").mkdir()
        (self.s / "ownstudio" / "setup.yaml").write_text("name: t\nboard: twist\n")
        (self.s / "src").mkdir()
        (self.s / "src" / "main.cpp").write_text(MAIN)
        git(self.s, "init", "-q")
        git(self.s, "add", "-A")
        git(self.s, "commit", "-qm", "setup\n\nOwnStudio-Event: create")
        self.events = []

    def tearDown(self):
        self.tmp.cleanup()

    def check(self, steps=None):
        with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_BOARD": "1"}):
            return timing.run_check(self.s, self.events.append, steps or timing.FakeSteps(self.s, log=lambda t: None))

    def edit(self, old, new):
        path = self.s / "src" / "main.cpp"
        path.write_text(path.read_text().replace(old, new))


class TheSetup(SetupCase):
    def test_the_period_and_the_budget_come_from_the_code(self):
        self.assertEqual(timing.control_period_us(self.s), 100.0)
        self.assertEqual(timing.budget_us(self.s), 80.0)

    def test_no_period_in_the_code_means_no_budget(self):
        self.edit("task.createCritical(loop_critical_task, 100);", "")
        self.assertIsNone(timing.budget_us(self.s))

    def test_own_timing_sections_in_code_order_with_their_lines(self):
        sections = timing.own_timing_sections(self.s)
        self.assertEqual([(s["name"], s["line"]) for s in sections], [("observer", 10), ("pi_loop", 14)])
        self.assertIn("kalman_correct", sections[0]["body"])
        self.assertNotIn("calculateWithReturn", sections[0]["body"])

    def test_the_default_states_walk_the_converter_mode(self):
        self.assertEqual(timing.states_of(self.s), [{"name": "IDLE", "writes": {"Converter": {"Mode": 0}}},
                                                     {"name": "RUN", "writes": {"Converter": {"Mode": 1}}}])


class TheReport(SetupCase):
    def test_the_report_is_read_in_chunks_after_the_walk(self):
        board = timing.FakeTimingFirmware(self.s)
        report = timing.walk(board, timing.states_of(self.s), periods=500)
        self.assertEqual(set(report["states"]), {"IDLE", "RUN"})
        self.assertGreater(len(json.dumps(report)), 400)           # so more than two 200-character chunks
        offsets = [v["wReportOffset"] for g, v in board.writes if g == "Timing" and "wReportOffset" in v]
        self.assertEqual(offsets[:3], [0, 200, 400])
        self.assertIn(("Converter", {"Mode": 0}), board.writes[-len(offsets) - 1:])   # the firmware left idle

    def test_every_bar_adds_up_to_its_measured_mean(self):
        report = timing.walk(timing.FakeTimingFirmware(self.s), timing.states_of(self.s))
        for name, state in report["states"].items():
            segs = timing.segments(state)
            self.assertAlmostEqual(sum(s["mean_us"] for s in segs), state["total"]["mean_us"], places=2, msg=name)
            self.assertEqual([s["name"] for s in segs], ["safety check", "ADC dispatch", "sensor reads", "observer",
                                                         "pi_loop", "rest of task", "PWM writes", "not probed"])
            self.assertEqual([s["colour"] for s in segs][3:6], ["#a8345f", "#d55181", "#e58aae"])

    def test_more_than_six_states_are_refused_in_the_boards_words(self):
        states = [{"name": f"S{i}", "writes": {}} for i in range(7)]
        with self.assertRaisesRegex(timing.TimingError, "at most 6 states"):
            timing.walk(timing.FakeTimingFirmware(self.s), states)

    def test_a_layout_this_app_does_not_read_is_refused(self):
        board = timing.FakeTimingFirmware(self.s)
        board.values["rLayout"] = 2
        with self.assertRaisesRegex(timing.TimingError, "layout 2"):
            timing.walk(board, timing.states_of(self.s))


class TheCriteria(SetupCase):
    def report(self, **options):
        return timing.walk(timing.FakeTimingFirmware(self.s, **options), timing.states_of(self.s))

    def test_double_in_the_observer_is_over_budget(self):
        results = {c["id"]: c for c in timing.criteria(self.report(), ["IDLE", "RUN"], 80.0)}
        self.assertEqual(results[".a"]["verdict"], "PASS")
        self.assertEqual(results[".b-RUN"]["verdict"], "FAIL")
        self.assertIn("over", results[".b-RUN"]["text"])
        self.assertEqual(results[".c"]["verdict"], "PASS")

    def test_float_fits(self):
        self.edit("double x_hat", "float x_hat")
        results = timing.criteria(self.report(), ["IDLE", "RUN"], 80.0)
        self.assertEqual(timing.verdict_of(results), "PASS", results)

    def test_a_lost_period_fails_c(self):
        results = {c["id"]: c for c in timing.criteria(self.report(lost=2), ["IDLE", "RUN"], 80.0)}
        self.assertEqual(results[".c"]["verdict"], "FAIL")
        self.assertEqual(results[".c"]["text"], "4 lost periods")

    def test_a_section_slower_than_last_time_fails_d(self):
        before = self.report()
        after = self.report(extra_us=0.0)
        after["states"]["RUN"]["sections"][0]["mean_us"] *= 1.5     # safety check, 1.2 -> 1.8 us: over 10 % + 50 cycles
        results = {c["id"]: c for c in timing.criteria(after, ["IDLE", "RUN"], 80.0, before)}
        self.assertEqual(results[".d"]["verdict"], "FAIL")
        self.assertIn("safety check (RUN) 1.2 → 1.8", results[".d"]["text"])
        results = {c["id"]: c for c in timing.criteria(before, ["IDLE", "RUN"], 80.0, before)}
        self.assertEqual(results[".d"]["verdict"], "PASS")

    def test_a_state_not_reached_fails_a(self):
        results = {c["id"]: c for c in timing.criteria(self.report(), ["IDLE", "RUN", "STEP"], 80.0)}
        self.assertEqual(results[".a"]["verdict"], "FAIL")
        self.assertIn("STEP", results[".a"]["text"])


class TheCheck(SetupCase):
    def test_a_check_files_a_record_a_dot_and_puts_the_firmware_back(self):
        status, folder = self.check()
        self.assertEqual(status, 0, self.events)
        self.assertEqual([p.name for p in sorted(folder.iterdir())], ["record.md", "report.html", "timing.json"])
        record = timing.load_record(folder)
        self.assertEqual(record["verdict"], "FAIL")
        self.assertTrue(record["headline"].startswith("RUN: worst tick"), record["headline"])
        self.assertTrue(folder.relative_to(self.s).as_posix().startswith("ownstudio/reports/timing/"))
        log = git(self.s, "log", "-1", "--format=%s%n%b")
        self.assertIn("OwnStudio-Event: timing", log)
        self.assertIn("OwnStudio-Verdict: FAIL", log)
        from ownstudio_lab import setups
        dot = setups.timeline(self.s)[-1]           # T6: the dot is a timing dot, red
        self.assertEqual((dot.event, dot.verdict), ("timing", "FAIL"))
        steps = [(e["step"], e["state"]) for e in self.events if e["event"] == "step"]
        self.assertEqual(steps, [("build", "running"), ("build", "done"), ("flash", "running"), ("flash", "done"),
                                 ("walk", "running"), ("walk", "done"), ("read", "running"), ("read", "done"), ("restore", "running"), ("restore", "done")])
        board = json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())
        self.assertFalse(board["timing"])          # the firmware match is the user's at the end
        self.assertFalse(board["build"]["rSourceHash"].startswith(timing.TIMING_PREFIX))

    def test_the_figure_leads_the_report_page(self):
        _, folder = self.check()
        page = (folder / "report.html").read_text()
        self.assertLess(page.index("<svg"), page.index("<details>"))

    def test_two_runs_of_the_same_code_agree_within_a_tenth_of_a_microsecond(self):
        _, first = self.check()
        _, second = self.check()
        a, b = timing.load_record(first), timing.load_record(second)
        for state in ("IDLE", "RUN"):
            for x, y in zip(a["segments"][state], b["segments"][state]):
                self.assertLess(abs(x["mean_us"] - y["mean_us"]), 0.1)
        self.assertEqual(b["previous"], str(first))

    def test_a_failed_walk_still_puts_the_firmware_back(self):
        with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_TIMING_FAIL": "walk"}):
            status, folder = self.check()
        self.assertEqual((status, folder), (1, None))
        self.assertIn(("restore", "done"), [(e["step"], e["state"]) for e in self.events if e["event"] == "step"])
        self.assertFalse(json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())["timing"])

    def test_the_stop_file_stops_a_running_check_and_puts_the_firmware_back(self):
        """Windows rush: Stop on Windows writes the stop file (timing-service.ts); the walk is interrupted at once."""
        class Stopped(timing.FakeSteps):
            def walking(self, state):
                timing.stop_file(self.setup).write_text("")
                time.sleep(10)
        t0 = time.monotonic()
        status, folder = self.check(Stopped(self.s, log=lambda t: None))
        self.assertLess(time.monotonic() - t0, 5)
        self.assertEqual((status, folder), (1, None))
        steps = [(e["step"], e["state"]) for e in self.events if e["event"] == "step"]
        self.assertIn(("walk", "failed"), steps)
        self.assertEqual(steps[-1], ("restore", "done"))
        self.assertEqual(self.events[-1]["error"], "stopped")
        self.assertFalse(json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())["timing"])
        self.assertFalse(timing.stop_file(self.s).exists())

    def test_a_stop_file_left_from_before_does_not_stop_the_next_check(self):
        timing.stop_file(self.s).parent.mkdir(parents=True, exist_ok=True)
        timing.stop_file(self.s).write_text("")
        status, folder = self.check()
        self.assertEqual(status, 0)
        self.assertIsNotNone(folder)

    def test_a_failed_restore_leaves_the_timing_image_and_says_so(self):
        with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_TIMING_FAIL": "restore"}):
            status, folder = self.check()
        self.assertEqual(status, 1)
        self.assertIsNotNone(folder)        # the measurement is filed anyway
        self.assertTrue(json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())["timing"])
        self.assertEqual(self.events[-1]["error"], "your firmware is not back on the board")

    def test_a_board_left_with_the_timing_image_is_put_back_on_demand(self):
        """T7: the cable pulled (here: the restore failed); the next connection's "Put my firmware back"."""
        with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_TIMING_FAIL": "restore"}):
            self.check()
        board = json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())
        self.assertTrue(board["build"]["rSourceHash"].startswith(timing.TIMING_PREFIX))
        events = []
        with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_BOARD": "1"}):
            self.assertEqual(timing.restore_firmware(self.s, events.append), 0)
        board = json.loads((self.s / timing.STORYBOARD_FIRMWARE).read_text())
        self.assertFalse(board["timing"])
        self.assertFalse(board["build"]["rSourceHash"].startswith(timing.TIMING_PREFIX))
        self.assertEqual([(e["step"], e["state"]) for e in events if e["event"] == "step"], [("restore", "running"), ("restore", "done")])

    def test_the_timing_image_reports_its_own_identity(self):
        """T7: the TIMING image's rSourceHash is never the sources' own, and fits the examples' 16 characters."""
        own = self.s / ".pio" / "ownstudio"
        own.mkdir(parents=True)
        (own / "build_identity.py").write_text('header = os.path.join(env.subst("$PROJECT_DIR"), ".pio", "ownstudio", "build_identity.h")\n')
        script = timing._timing_identity(self.s, {"commit": "9c1d7a2", "dirty": False, "source_hash": "0123456789abcdef"})
        self.assertIn('".pio", "ownstudio", "timing", "build_identity.h"', script.read_text())
        header = (own / "timing" / "build_identity.h").read_text()
        self.assertIn('#define BUILD_SOURCE_HASH "timing:012345678"', header)
        self.assertEqual(len(timing.timing_hash("0123456789abcdef")), 16)
        self.assertIn('\\"source_hash\\":\\"timing:012345678\\"', header)

    def test_a_core_without_a_timing_env_is_named(self):
        result = mock.Mock(returncode=1, stdout="Error: Unknown environment names 'TIMING'. Valid names are 'USB'", stderr="")
        with self.assertRaisesRegex(timing.TimingError, "has no TIMING image"):
            timing.build_timing(self.s, log=lambda t: None, run=lambda *a, **k: result)

    def test_the_command_line_speaks_json(self):
        env = {**{k: v for k, v in os.environ.items() if not k.startswith("GIT_")}, "OWNSTUDIO_STORYBOARD_BOARD": "1"}
        out = subprocess.run([sys.executable, "-m", "ownstudio_lab.timing", "run", str(self.s), "--json"], env=env,
                             cwd=pathlib.Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=60)
        events = [json.loads(line) for line in out.stdout.splitlines()]
        self.assertEqual(events[-1], {"event": "done", "status": 0}, out.stderr)
        latest = subprocess.run([sys.executable, "-m", "ownstudio_lab.timing", "latest", str(self.s)], env=env,
                                cwd=pathlib.Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=60)
        self.assertEqual(json.loads(latest.stdout)["verdict"], "FAIL")


if __name__ == "__main__":
    unittest.main()


class TheLoadGauge(SetupCase):
    """T3: the bridge reads the firmware's Load group with the link and at every status."""
    def link(self):
        from ownstudio_lab.bridge import _StoryboardLink
        return _StoryboardLink("hash", 29.9, setup=self.s)

    def test_the_load_group_is_read_as_four_numbers(self):
        from ownstudio_lab.bridge import Bridge
        load = Bridge._load(self.link())
        self.assertEqual(set(load), {"max_us", "mean_us", "lost", "gap_us"})
        self.assertLess(load["mean_us"], load["max_us"])

    def test_a_change_in_the_code_moves_the_storyboards_load(self):
        from ownstudio_lab.bridge import Bridge
        link = self.link()
        link.update("Converter", {"Mode": 1})
        slow = Bridge._load(link)["max_us"]
        self.edit("double x_hat", "float x_hat")
        fast = Bridge._load(link)["max_us"]
        self.assertGreater(slow, 80.0)       # frame T-2: 86 %, over budget
        self.assertLess(fast, 60.0)          # frame T-7: green again

    def test_a_firmware_without_load_reads_as_none(self):
        from ownstudio_lab.bridge import Bridge
        from ownstudio_lab.bridge import _StoryboardLink
        self.assertIsNone(Bridge._load(_StoryboardLink("hash", 29.9)))

    def test_the_storyboard_board_says_which_image_it_holds(self):
        link = self.link()
        manifest = self.s / "m.json"
        manifest.write_text(json.dumps({"timing": True, "build": {"commit": "abc", "source_hash": "1234"}}))
        timing.fake_flash(self.s, manifest)
        self.assertEqual(link.get("Build/rSourceHash"), "timing:1234")
