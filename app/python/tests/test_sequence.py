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
        seq.instrument("Load on LOW1", "current", 2.0)
        seq.ask("Load back to 2 A?")
    seq.report("checks")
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
              wires: []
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

    def run_on(self, procedure, kind, answers=()):
        io = FakeIO(answers)
        harness = Harness()
        target = fake_board_target(harness) if kind == "board" else SimTarget(harness)
        status = proc.run_procedure(self.m, procedure, kind, io, allow_power=True, target=target)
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
        self.assertEqual(target.harness.environment_set, {"Load on LOW1.current": 2.0})

    def test_on_the_board_an_instrument_without_a_driver_asks_the_person(self):
        status, io, _ = self.run_on(self.m / "steps.py", "board", answers=[True, True])
        self.assertIn("asked: Set Load on LOW1's current to 2 A, then confirm.", io.logs)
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
