# SPDX-License-Identifier: LGPL-2.1
"""W4 (#90): a sequence drawn in blocks, as the Python OwnStudio generates from it.

The capture sequence (tests/data/capture_sequence.py, which sequence-steps.spec.ts checks is what
the blocks generate) must file today's capture record on both targets. Never powers a real board:
the board here is the fake one, a simulator behind a ThingSet link.
"""
import json
import pathlib
import subprocess
import tempfile
import textwrap
import unittest
from unittest import mock

from ownstudio_lab import capture
from ownstudio_lab import procedure as proc
from ownstudio_lab.fakes import StoryboardHarness, fake_board_target
from ownstudio_lab.target import SimTarget

HERE = pathlib.Path(__file__).resolve().parent
CAPTURE_SEQUENCE = HERE / "data" / "capture_sequence.py"
BOARDS = HERE.parents[2] / "boards"

STEPS = '''
from ownstudio_lab.sequence import TWIN, Sequence
PROCEDURE = {"title": "Checks", "targets": ["board", "simulator"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1}, "twin": TWIN}
def run(target, ctx):
    seq = Sequence(target, ctx, "Checks")
    seq.setup_check()
    seq.monitor("V_HIGH")
    seq.set("reference", 12.0)
    with seq.power():
        seq.wait(0.2)
        seq.check("V_LOW1", 12.0, 2.0, relative=True)
        seq.check("V_LOW1", 10.0, 0.5, relative=False)
        seq.instrument("Electronic load on LOW1", "current", 2.0)
        seq.ask("Load back to 2 A?")
    seq.report("checks")
'''


IDLE = '''
from ownstudio_lab.sequence import TWIN, Sequence
PROCEDURE = {"title": "Idle", "targets": ["board", "simulator"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1}, "twin": TWIN}
def run(target, ctx):
    seq = Sequence(target, ctx, "Idle")
    seq.setup_check()
    seq.set("reference", 10.0)
    with seq.power():
        seq.wait(3.0)
    seq.report("idle")
'''


class Harness(StoryboardHarness):
    """The fake converter, with a plant an instrument block can set (the real simulator has load_step only)."""
    def __init__(self):
        super().__init__()
        self.environment_set = {}

    def environment(self, name, value):
        self.environment_set[name] = value


class FakeIO:
    def __init__(self, answers=()):
        self.answers, self.logs, self.records, self.events = list(answers), [], [], []

    def log(self, text):
        self.logs.append(text)

    def ask(self, kind, question):
        self.logs.append(f"asked: {question}")
        return self.answers.pop(0)

    def record(self, path, verdict):
        self.records.append((pathlib.Path(path), verdict))

    def emit(self, message):
        self.events.append(message)

    def done(self, status, error=None):
        pass


class Setup(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = pathlib.Path(self.tmp.name)
        (self.m / "ownstudio").mkdir()
        (self.m / "ownstudio" / "setup.yaml").write_text(textwrap.dedent("""
            name: fake bench
            board: twist
            canvas:
              nodes:
                - {id: source, part: dc-source, values: {voltage: 30, limit: 1}}
                - {id: board, part: twist}
                - {id: load, part: resistor, values: {ohm: 33}}
                - {id: eload, part: electronic-load}
              wires:
                - {from: {node: eload, port: in}, to: {node: board, port: LOW1}}
            """))
        (self.m / "src").mkdir()
        (self.m / "src" / "control.cpp").write_text("static const float kp = 0.000215F;\nstatic const float Ti = 7.5175e-5F;\n")
        (self.m / "steps.py").write_text(STEPS)
        subprocess.run(["git", "init", "-q", str(self.m)], check=True)
        env = mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(BOARDS)})
        env.start()
        self.addCleanup(env.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def run_on(self, procedure, kind, answers=(), watch=None):
        io = FakeIO(answers)
        harness = Harness()
        target = fake_board_target(harness) if kind == "board" else SimTarget(harness)
        status = proc.run_procedure(self.m, procedure, kind, io, allow_power=True, target=target, watch=watch)
        return status, io, target

    def filed(self, io):
        folder, verdict = io.records[-1]
        record = json.loads((folder / "record.json").read_text())
        kept = {key: record.get(key) for key in ("procedure", "level", "target", "verdict", "conditions", "cases", "board")}
        return kept, (folder / "waveform.csv").read_text() if (folder / "waveform.csv").exists() else None


class CaptureRedrawn(Setup):
    def test_the_capture_sequence_files_todays_record_on_both_targets(self):
        for kind in ("board", "simulator"):
            with self.subTest(kind):
                status, io, _ = self.run_on(pathlib.Path(capture.__file__), kind)
                self.assertEqual(status, 0)
                today = self.filed(io)
                status, io, target = self.run_on(CAPTURE_SEQUENCE, kind)
                self.assertEqual(status, 0)
                drawn = self.filed(io)
                self.assertEqual(drawn[0], today[0])
                self.assertEqual(drawn[1], today[1])
                self.assertEqual(len(drawn[1].splitlines()), 1025 if kind == "board" else len(today[1].splitlines()))
                self.assertEqual(io.records[-1][0].name, f"capture-{kind}")
                if kind == "board":
                    self.assertEqual(target.link.writes[-1], ("Converter", {"Mode": 0}))


class NothingRan(Setup):
    """#119 (W10's bench session): what the converter did not do is said, before power when it can be."""

    def test_a_capture_whose_converter_did_not_run_fails_with_a_sentence(self):
        class Dead(Harness):            # Mode is written, the output stays at the sensor's offset
            def advance(self, seconds):
                for _ in range(max(1, int(round(seconds / 1e-4)))):
                    self.t, self.v = self.t + 1e-4, 0.06405
                    self.trace.append((self.t, self.v))
        io = FakeIO()
        target = fake_board_target(Dead())
        status = proc.run_procedure(self.m, pathlib.Path(capture.__file__), "board", io, allow_power=True, target=target)
        self.assertEqual(status, 1)
        self.assertEqual(io.records[-1][1], "FAIL")
        self.assertIn("the output never reached 10 V (0.06 V): the converter did not run", io.logs)

    def test_a_sequence_with_nothing_to_capture_or_check_is_refused_before_power(self):
        (self.m / "idle.py").write_text(IDLE)
        io = FakeIO()
        target = fake_board_target(Harness())
        with self.assertRaises(Exception) as refused:
            proc.run_procedure(self.m, self.m / "idle.py", "board", io, allow_power=True, target=target)
        self.assertNotIn(("Converter", {"Mode": 1}), target.link.writes)
        self.assertIn("nothing to report: the sequence captures and checks nothing", str(refused.exception))
        self.assertEqual(io.records, [])


class DuringTheRun(Setup):
    """Round 3 (frame 34): the run tells the app which block runs and what the live bar reads."""

    def test_each_block_names_its_line_of_the_procedure(self):
        _, io, _ = self.run_on(CAPTURE_SEQUENCE, "simulator")
        lines = CAPTURE_SEQUENCE.read_text().splitlines()
        stepped = [lines[e["line"] - 1].strip() for e in io.events if e["event"] == "step"]
        self.assertEqual(stepped, ["seq.setup_check()", 'seq.set("reference", 10.0)', "with seq.power():", "seq.wait(0.08)",
                                   'with seq.capture("V_LOW1", "I_LOW1"):', 'seq.set("reference", 12.0)', 'seq.report("capture")'])

    def test_the_live_bar_values_are_read_during_the_waits_and_kept_in_the_record(self):
        (self.m / "long.py").write_text(STEPS.replace("seq.wait(0.2)", "seq.wait(0.5)"))
        status, io, _ = self.run_on(self.m / "long.py", "board", answers=[True, True], watch=["Measurements/rV1Low_V"])
        values = [e for e in io.events if e["event"] == "values"]
        self.assertGreaterEqual(len(values), 1)
        self.assertEqual(set(values[-1]["values"]), {"Measurements/rV1Low_V", "Measurements/rVHigh_V"})   # watched and monitored
        folder, _ = io.records[-1]
        live = (folder / "live.csv").read_text().splitlines()
        self.assertEqual(live[0], "time_s,V_LOW1_V,V_HIGH_V")
        self.assertGreaterEqual(len(live) - 1, 5)           # 0.5 s at 10 Hz
        self.assertAlmostEqual(float(live[-1].split(",")[1]), 12.0, delta=0.5)

    def test_reading_during_the_run_leaves_todays_capture_record_as_it_was(self):
        status, io, _ = self.run_on(pathlib.Path(capture.__file__), "board")
        today = self.filed(io)
        status, io, _ = self.run_on(CAPTURE_SEQUENCE, "board", watch=["Measurements/rVHigh_V"])
        self.assertEqual(self.filed(io), today)


class Blocks(Setup):
    def test_a_check_passes_and_fails_with_its_tolerance(self):
        status, io, _ = self.run_on(self.m / "steps.py", "simulator", answers=[True])
        self.assertEqual(status, 1)                     # one check failed: the run's status says so
        record, _ = self.filed(io)
        checks = {case["id"]: case for case in record["cases"]}
        self.assertEqual(checks["CHECK.1"]["title"], "V_LOW1 is 12 V ± 2 %")
        self.assertTrue(checks["CHECK.1"]["passed"])
        self.assertEqual(checks["CHECK.2"]["criterion"], "within ± 0.5 V")
        self.assertFalse(checks["CHECK.2"]["passed"])
        self.assertEqual(record["verdict"], "FAIL")

    def test_a_monitor_block_names_its_value_for_the_live_bar(self):
        _, io, _ = self.run_on(self.m / "steps.py", "simulator", answers=[True])
        self.assertIn({"event": "monitor", "objects": ["Measurements/rVHigh_V"]}, io.events)

    def test_on_the_simulator_an_instrument_sets_the_plant(self):
        _, _, target = self.run_on(self.m / "steps.py", "simulator", answers=[True])
        self.assertEqual(target.harness.environment_set, {"Electronic load on LOW1.current": 2.0})

    def test_on_the_board_an_instrument_without_a_driver_asks_the_person(self):
        status, io, _ = self.run_on(self.m / "steps.py", "board", answers=[True, True])
        self.assertIn("asked: Set Electronic load on LOW1's current to 2 A, then confirm.", io.logs)
        self.assertEqual(status, 1)

    def test_no_to_a_question_stops_the_run_and_switches_power_off(self):
        with self.assertRaisesRegex(Exception, 'stopped: the answer to "Load back to 2 A\\?" was No'):
            self.run_on(self.m / "steps.py", "board", answers=[True, False])

    def test_a_name_the_board_does_not_have_is_refused_with_the_names_it_has(self):
        (self.m / "bad.py").write_text(STEPS.replace('seq.monitor("V_HIGH")', 'seq.monitor("TEMP9")'))
        with self.assertRaisesRegex(Exception, "TEMP9 is not one of this board's values \\(V_HIGH, I_HIGH"):
            self.run_on(self.m / "bad.py", "simulator", answers=[True])


if __name__ == "__main__":
    unittest.main()
