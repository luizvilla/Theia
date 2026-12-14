# SPDX-License-Identifier: LGPL-2.1
"""Targets and the procedure runner, on a fake mission (first-order 'converter') and a fake board."""
import io
import json
import pathlib
import subprocess
import tempfile
import textwrap
import unittest
import time
from unittest import mock

import numpy as np

from ownstudio_lab import procedure as proc
from ownstudio_lab import capture
from ownstudio_lab import testing
from ownstudio_lab.fakes import fake_board_target
from ownstudio_lab.target import BoardTarget, SimTarget, TargetError, load_harness

HARNESS = '''
class Harness:
    def __init__(self, mission, tau=0.01):
        self.t, self.v, self.mode, self.ref, self.tau, self.trace = 0.0, 0.0, 0, 12.0, tau, []
    def get(self, group):
        return {"Converter": {"Mode": self.mode, "wVoltageRef_V": self.ref},
                "Measurements": {"rV1Low_V": self.v}}[group]
    def update(self, group, values):
        self.mode = values.get("Mode", self.mode); self.ref = values.get("wVoltageRef_V", self.ref)
    def advance(self, seconds):
        steps = int(round(seconds / 1e-4))
        for _ in range(steps):
            target = self.ref if self.mode == 1 else 0.0
            self.v += (target - self.v) * 1e-4 / self.tau; self.t += 1e-4; self.trace.append((self.t, self.v))
    def now(self): return self.t
    def capture(self):
        t, v = zip(*self.trace) if self.trace else ((), ()); self.trace = []; return {"t": list(t), "v": list(v)}
    def environment(self, name, value):
        raise ValueError(name)
    def identity(self): return {"model": "first order", "tau_s": self.tau}
'''

PROCEDURE = '''
PROCEDURE = {"title": "Step", "targets": ["simulator", "board"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1}}
def run(target, ctx):
    target.update("Converter", {"wVoltageRef_V": 10.0, "Mode": 1})
    target.wait(0.1)
    v = target.get("Measurements")["rV1Low_V"]
    ctx.log(f"v = {v:.3f}")
    ok = ctx.confirm("Looks right?")
    ctx.record("step", "STEP", "L1", [{"id": "T1", "title": "settles", "criterion": "within 1 %",
                "measured": v, "expected": 10.0, "unit": "V", "passed": abs(v - 10) < 0.1 and ok}])
'''

CATALOGUE = "tabs: [{id: a, title: A}]\ntests:\n  - {id: T1, tab: a, level: L1, title: t, criterion: c, status: implemented, target: simulator}\n"


class FakeIO:
    def __init__(self, answers):
        self.answers, self.logs, self.records = list(answers), [], []

    def log(self, text):
        self.logs.append(text)

    def ask(self, kind, question):
        return self.answers.pop(0)

    def record(self, path, verdict):
        self.records.append((path, verdict))

    def done(self, status, error=None):
        pass


class FakeLink:
    def __init__(self):
        self.groups = {"Converter": {"Mode": 0, "wVoltageRef_V": 12.0}, "Measurements": {"rV1Low_V": 9.95},
                       "Build": {"rCommit": "abc", "rDirty": False, "rSourceHash": "1234"}}
        self.writes, self.closed = [], False

    def get(self, group):
        return dict(self.groups[group])

    def update(self, group, values):
        self.writes.append((group, values))
        self.groups[group].update(values)

    def close(self):
        self.closed = True


class Board:
    serial_number = "S1"


class Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = pathlib.Path(self.tmp.name)
        (self.m / "tests").mkdir()
        (self.m / "tests" / "sim_harness.py").write_text(HARNESS)
        (self.m / "tests" / "catalogue.yaml").write_text(CATALOGUE)
        (self.m / "step.py").write_text(PROCEDURE)
        subprocess.run(["git", "init", "-q", str(self.m)], check=True)

    def tearDown(self):
        self.tmp.cleanup()


class Simulator(Fixture):
    def test_runs_and_files_a_record(self):
        fake = FakeIO([True])
        status = proc.run_procedure(self.m, self.m / "step.py", "simulator", fake)
        self.assertEqual(status, 0)
        path, verdict = fake.records[0]
        rec = json.loads((path / "record.json").read_text())
        self.assertEqual((verdict, rec["target"], rec["versions"]["model"]), ("PASS", "simulator", "first order"))
        self.assertTrue(path.parent.name.startswith("20"))     # a campaign folder

    def test_failed_case_gives_status_1(self):
        self.assertEqual(proc.run_procedure(self.m, self.m / "step.py", "simulator", FakeIO([False])), 1)

    def test_wait_is_simulated_time(self):
        harness = load_harness(self.m, tau=0.02)
        harness.update("Converter", {"Mode": 1})
        harness.advance(0.02)
        self.assertAlmostEqual(harness.now(), 0.02)


class Board_(Fixture):
    def test_power_needs_allow_power(self):
        with self.assertRaises(proc.ProcedureError):
            proc.run_procedure(self.m, self.m / "step.py", "board", FakeIO([True]))

    def test_guard_refuses_the_power_on_write(self):
        link = FakeLink()
        target = BoardTarget(Board(), link, proc.power_guard({"group": "Converter", "name": "Mode", "value": 1}, False))
        with self.assertRaises(TargetError):
            target.update("Converter", {"Mode": 1})
        self.assertEqual(link.writes, [])

    def test_board_run_with_permission_switches_off_at_the_end(self):
        link = FakeLink()
        target = BoardTarget(Board(), link, sleep=lambda s: None)
        fake = FakeIO([True])
        status = proc.run_procedure(self.m, self.m / "step.py", "board", fake, allow_power=True, target=target)
        self.assertEqual(status, 0)
        self.assertEqual(link.writes[-1], ("Converter", {"Mode": 0}))
        self.assertTrue(link.closed)
        rec = json.loads((fake.records[0][0] / "record.json").read_text())
        self.assertEqual(rec["board"]["serial_number"], "S1")

    def test_firmware_without_scope_cannot_arm(self):
        with self.assertRaises(TargetError):
            BoardTarget(Board(), FakeLink(), sleep=lambda s: None).arm()


SCOPE_PROCEDURE = '''
PROCEDURE = {"title": "Scope", "targets": ["simulator", "board"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1}}
def run(target, ctx):
    target.update("Converter", {"wVoltageRef_V": 10.0, "Mode": 1})
    target.wait(0.1)
    target.arm()
    target.update("Converter", {"wVoltageRef_V": 12.0})
    target.wait(0.1)
    ctx.wave = target.capture()
    ctx.record("scope", "SCOPE", "L1", [{"id": "T1", "title": "t", "criterion": "c", "verdict": "INFO"}])
'''


class Waveforms(Fixture):
    """The same procedure gets its waveform the same way from the simulator and a board with a scope."""

    def run_on(self, kind):
        (self.m / "scope.py").write_text(SCOPE_PROCEDURE)
        harness = load_harness(self.m)
        target = fake_board_target(harness) if kind == "board" else SimTarget(harness)
        seen = {}
        original = proc.Context.record

        def keep(ctx, *args, **kwargs):
            seen["wave"] = ctx.wave
            return original(ctx, *args, **kwargs)
        proc.Context.record = keep
        try:
            proc.run_procedure(self.m, self.m / "scope.py", kind, FakeIO([]), allow_power=True, target=target)
        finally:
            proc.Context.record = original
        return seen["wave"], target

    def test_board_capture_is_aligned_on_the_trigger(self):
        wave, target = self.run_on("board")
        t, ref = wave["t"], wave["wVoltageRef_V"]
        self.assertEqual(len(t), 1024)
        self.assertAlmostEqual(t[205], 0.0)
        self.assertTrue((ref[t < 0] == 10.0).all() and (ref[t >= 0] == 12.0).all())
        self.assertEqual(wave["t_trigger"], 0.0)
        self.assertGreater(wave["rV1Low_V"][-1], 11.5)
        self.assertEqual(target.link.writes[-1], ("Converter", {"Mode": 0}))    # switched off at the end

    def test_simulator_marks_the_same_trigger(self):
        wave, _ = self.run_on("simulator")
        self.assertAlmostEqual(wave["t_trigger"], 0.1, places=6)
        self.assertEqual(wave["source"], "simulator")

    def test_capture_without_trigger_times_out(self):
        harness = load_harness(self.m)
        target = fake_board_target(harness)
        target.arm()
        with self.assertRaises(TargetError):
            target.capture(timeout=0.05)


class DefaultCapture(Fixture):
    def test_fake_board_capture_files_setup_record_report_and_waveform(self):
        ownstudio = self.m / "ownstudio"
        ownstudio.mkdir()
        (ownstudio / "setup.yaml").write_text(textwrap.dedent("""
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
        subprocess.run(["git", "-C", str(self.m), "add", "-A"], check=True)
        subprocess.run(["git", "-C", str(self.m), "-c", "user.name=test", "-c", "user.email=test@example.invalid",
                        "commit", "-qm", "fixture"], check=True)
        boards = pathlib.Path(__file__).resolve().parents[3] / "boards"
        fake = FakeIO([])
        target = fake_board_target(load_harness(self.m))
        with mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(boards)}):
            status = proc.run_procedure(self.m, pathlib.Path(capture.__file__), "board", fake,
                                        allow_power=True, target=target)
        self.assertEqual(status, 0)
        record_folder, verdict = fake.records[0]
        self.assertEqual(verdict, "PASS")            # #119: the output reached its 10 V before the step
        self.assertEqual(record_folder.parents[1], ownstudio / "records")
        waveform = (record_folder / "waveform.csv").read_text().splitlines()
        self.assertEqual(waveform[0], "t_s,V_LOW1_V,I_LOW1_A")
        self.assertEqual(len(waveform), 1025)
        record = json.loads((record_folder / "record.json").read_text())
        self.assertEqual(record["conditions"]["load_ohm"], 33)
        # V1: the gains the run was built with, for the Lab's predicted step at the run's own conditions.
        self.assertEqual((record["conditions"]["kp"], record["conditions"]["ti_s"]), (0.000215, 7.5175e-5))
        # V3: the L and C the canvas had (the board's own here: no what-if is named).
        self.assertEqual((record["conditions"]["inductance_H"], record["conditions"]["capacitance_F"]), (33e-6, 14.1e-6))
        self.assertNotIn("what_if", record["conditions"])
        report = self.m / record["report"]
        self.assertTrue(report.is_file())
        self.assertIn("Captured waveform", report.read_text())
        status_lines = subprocess.run(["git", "-C", str(self.m), "status", "--porcelain"],
                                      capture_output=True, text=True, check=True).stdout
        self.assertEqual(status_lines, "")          # F20: the run is a dot, with its report; the record stays ignored
        dot = subprocess.run(["git", "-C", str(self.m), "log", "-1", "--format=%s%n%b"],
                             capture_output=True, text=True, check=True).stdout
        self.assertIn("Capture: reference step on the board FAKE (PASS)", dot)
        self.assertIn("OwnStudio-Event: run", dot)
        self.assertIn(f"OwnStudio-Record: {record_folder.relative_to(self.m)}", dot)
        self.assertEqual(target.link.writes[-1], ("Converter", {"Mode": 0}))

    def test_a_run_outside_a_setup_makes_no_dot(self):
        fake = FakeIO([True])
        proc.run_procedure(self.m, self.m / "step.py", "simulator", fake)
        log = subprocess.run(["git", "-C", str(self.m), "log", "--oneline"], capture_output=True, text=True).stdout
        self.assertEqual(log, "")


class CaptureMetrics(unittest.TestCase):
    """F20: the default capture's metrics on synthetic 10 → 12 V steps sampled at 100 µs."""
    T = np.arange(-0.02, 0.08, 1e-4)

    def step(self, start=10.0, tau=0.01, noise=0.0, overshoot=0.0, seed=1):
        t = self.T
        v = np.where(t < 0, start, 12.0 - (12.0 - start) * np.exp(-np.clip(t, 0, None) / tau))
        if overshoot:                       # underdamped: about 37 % above 12 V at t = 0.94 tau
            v = np.where(t < 0, start, 12.0 - (12.0 - start) * np.exp(-np.clip(t, 0, None) / tau)
                         * np.cos(3 * np.clip(t, 0, None) / tau))
        return {"t": t, "v": v + np.random.default_rng(seed).normal(0.0, noise, len(t))}

    def cases(self, wave):
        return {c["id"]: c for c in capture._metrics(wave, "v", 10.0, 12.0)}

    def test_the_ripple_where_the_simulation_resolves_it_and_why_a_board_capture_does_not(self):
        """V11 (Q261): peak to peak over the simulation's own last 0.2 ms; the scope's 100 µs samples cannot see it."""
        t = np.arange(0.0, 0.01, 1e-7)
        fine = {"t": t, "v": 12.0 + 0.0205 * np.sin(2 * np.pi * 200e3 * t)}
        case = capture._ripple(fine, "v", "simulator", 1e-4)
        self.assertAlmostEqual(case["measured"], 41.0, delta=0.1)
        self.assertEqual(case["unit"], "mV")
        board = capture._ripple({"t": np.arange(0.0, 0.01, 1e-4), "v": np.full(100, 12.0)}, "v", "board", 1e-4)
        self.assertEqual(board["reason"], "not resolved: the scope samples every 100 µs, slower than the switching")
        self.assertNotIn("measured", board)

    def test_rise_time_of_a_first_order_step(self):
        cases = self.cases(self.step())
        self.assertAlmostEqual(cases["CAPTURE.start"]["measured"], 10.0)
        self.assertAlmostEqual(cases["CAPTURE.rise"]["measured"], 22.0, delta=0.5)   # 2.2 tau
        self.assertEqual(cases["CAPTURE.overshoot"]["measured"], 0.0)

    def test_a_step_that_never_reached_its_reference_fails_with_a_sentence(self):
        """#119: the bench session's capture, 0.064 V for a 10 V reference: the converter did not run."""
        start = self.cases(self.step(start=0.06405))["CAPTURE.start"]
        self.assertEqual(testing.case_verdict(start), "FAIL")
        self.assertEqual(start["reason"], "the output never reached 10 V (0.06 V): the converter did not run")
        half = self.cases(self.step(start=7.0))["CAPTURE.start"]
        self.assertEqual(testing.case_verdict(half), "FAIL")
        self.assertEqual(half["reason"], "the output never reached 10 V (7 V)")

    def test_a_step_that_reached_its_reference_passes_and_the_other_rows_inform(self):
        for level in (9.989, 9.999):          # the bench session's two good captures
            cases = self.cases(self.step(start=level, noise=0.01))
            self.assertEqual(testing.case_verdict(cases["CAPTURE.start"]), "PASS", level)
            self.assertNotIn("reason", cases["CAPTURE.start"])
            self.assertEqual(cases["CAPTURE.start"]["criterion"], "within ± 1 V of 10 V")
            for other in ("CAPTURE.final", "CAPTURE.rise", "CAPTURE.overshoot"):
                self.assertEqual(testing.case_verdict(cases[other]), "INFO", other)

    def test_a_capture_without_a_step_judges_nothing(self):
        wave = self.step()
        cases = {c["id"]: c for c in capture._metrics(wave, "v", 0.0, 0.0)}
        self.assertEqual(testing.case_verdict(cases["CAPTURE.start"]), "INFO")

    def test_one_noisy_sample_is_not_an_overshoot(self):
        for seed in range(20):
            self.assertEqual(self.cases(self.step(noise=0.13, seed=seed))["CAPTURE.overshoot"]["measured"], 0.0, seed)
        cases = self.cases(self.step(noise=0.13))
        self.assertEqual(cases["CAPTURE.overshoot"]["measured"], 0.0)
        self.assertIn("noise ±", cases["CAPTURE.overshoot"]["criterion"])
        self.assertAlmostEqual(cases["CAPTURE.rise"]["measured"], 22.0, delta=2.0)

    def test_a_real_overshoot_is_measured_through_the_noise(self):
        cases = self.cases(self.step(noise=0.13, overshoot=True))
        self.assertAlmostEqual(cases["CAPTURE.overshoot"]["measured"], 37.0, delta=3.0)

    def test_a_start_up_is_not_compared_with_a_step(self):
        t = self.T
        wave = {"t": t, "v": 12.0 - 12.0 * np.exp(-(t + 0.02) / 0.012)}      # rising from 0 V through the window
        cases = self.cases(wave)
        self.assertEqual(cases["CAPTURE.rise"]["reason"], "not settled before the step")
        self.assertEqual(cases["CAPTURE.overshoot"]["reason"], "not settled before the step")
        self.assertIn("measured", cases["CAPTURE.final"])

    def test_a_switching_ripple_is_averaged_not_aliased(self):
        t = np.arange(0.0, 0.01, 1e-7)                              # 100 ns steps, 200 kHz ripple around 1 A
        ripple = 1.0 + 0.5 * ((t * 200e3) % 1.0 - 0.5)
        wave = capture._aligned_waveform({"t": t, "i": ripple, "t_trigger": 0.0}, 1e-4)
        self.assertAlmostEqual(float(np.mean(wave["i"][1:-1])), 1.0, delta=0.01)
        self.assertLess(float(np.ptp(wave["i"][1:-1])), 0.01)

    def test_the_simulators_trace_is_cut_to_the_scope_window(self):
        t = np.arange(-0.1, 0.08, 1e-4)
        wave = capture._window({"t": t, "v": t * 2, "duty": np.zeros((3, 2)), "t_trigger": 0.0}, 0.02)
        self.assertAlmostEqual(wave["t"][0], -0.02)
        self.assertEqual(len(wave["t"]), len(wave["v"]))
        self.assertEqual(wave["duty"].shape, (3, 2))


TWIN_PROCEDURE = '''
PROCEDURE = {"title": "Twin", "targets": ["simulator", "board"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1},
             "twin": {"tau": "tau_s"}}
def run(target, ctx):
    target.update("Converter", {"wVoltageRef_V": 10.0, "Mode": 1})
    target.wait(0.02)
    v = target.get("Measurements")["rV1Low_V"]
    tau = 0.05 if target.kind == "board" else target.harness.tau
    ctx.record(f"twin-{target.kind}", "TWIN", "L1", [{"id": "T1", "title": "t", "criterion": "c", "measured": v,
               "expected": 10.0, "unit": "V", "passed": True}], conditions={"tau_s": tau})
'''


class Twin(Fixture):
    def test_board_run_brings_its_simulation_at_the_same_conditions(self):
        (self.m / "twin.py").write_text(TWIN_PROCEDURE)
        target = fake_board_target(load_harness(self.m))
        fake = FakeIO([])
        status = proc.run_procedure(self.m, self.m / "twin.py", "board", fake, allow_power=True, target=target, twin=True)
        self.assertEqual(status, 0)
        (board_path, _), (sim_path, _) = fake.records
        self.assertEqual(board_path.parent, sim_path.parent)                  # one campaign
        board, sim = (json.loads((p / "record.json").read_text()) for p in (board_path, sim_path))
        self.assertEqual((board["target"], sim["target"]), ("board", "simulator"))
        self.assertEqual((board["twin"], sim["twin"]), (sim_path.name, board_path.name))
        self.assertEqual(sim["conditions"], {"tau_s": 0.05})                 # the board's conditions
        self.assertIn("Conditions: tau_s = 0.05", (board_path / "record.md").read_text())

    def test_no_twin_without_the_flag(self):
        (self.m / "twin.py").write_text(TWIN_PROCEDURE)
        fake = FakeIO([])
        proc.run_procedure(self.m, self.m / "twin.py", "board", fake, allow_power=True,
                           target=fake_board_target(load_harness(self.m)))
        self.assertEqual(len(fake.records), 1)

    def test_a_filed_board_record_can_be_simulated_later(self):
        (self.m / "twin.py").write_text(TWIN_PROCEDURE)
        board_io = FakeIO([])
        proc.run_procedure(self.m, self.m / "twin.py", "board", board_io, allow_power=True,
                           target=fake_board_target(load_harness(self.m)))
        board_path, _ = board_io.records[0]
        self.assertNotIn("twin", json.loads((board_path / "record.json").read_text()))

        sim_io = FakeIO([])
        status = proc.simulate_record(self.m, self.m / "twin.py", board_path, sim_io,
                                      SimTarget(load_harness(self.m, tau=0.05)))
        self.assertEqual(status, 0)
        sim_path, _ = sim_io.records[0]
        board, sim = (json.loads((p / "record.json").read_text()) for p in (board_path, sim_path))
        self.assertEqual(board["twin"], sim_path.name)
        self.assertEqual(sim["twin"], board_path.name)
        self.assertEqual(sim["conditions"], {"tau_s": 0.05})

    def test_a_simulator_record_cannot_be_replayed_as_a_board_run(self):
        fake = FakeIO([True])
        proc.run_procedure(self.m, self.m / "step.py", "simulator", fake)
        with self.assertRaisesRegex(proc.ProcedureError, "only a board record"):
            proc.simulate_record(self.m, self.m / "step.py", fake.records[0][0], FakeIO([]))


class PowerToken(unittest.TestCase):
    def test_missing_invented_and_reused_tokens_are_refused(self):
        self.assertFalse(proc.consume_power_token(None, None))
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "token"
            path.write_text("issued-by-dialog")
            self.assertFalse(proc.consume_power_token(path, "invented"))
            self.assertFalse(path.exists())
            path.write_text("issued-by-dialog")
            self.assertTrue(proc.consume_power_token(path, "issued-by-dialog"))
            self.assertFalse(proc.consume_power_token(path, "issued-by-dialog"))


class Json(unittest.TestCase):
    def test_ask_and_answer(self):
        out = io.StringIO()
        j = proc.JsonIO(out, io.StringIO(json.dumps({"id": 1, "answer": 12.5}) + "\n"))
        self.assertEqual(j.ask("number", "Meter?"), 12.5)
        self.assertEqual(json.loads(out.getvalue())["kind"], "number")

    def test_cancel(self):
        j = proc.JsonIO(io.StringIO(), io.StringIO(json.dumps({"id": 1, "answer": None}) + "\n"))
        with self.assertRaises(proc.ProcedureError):
            j.ask("confirm", "Go?")

    def test_notes_come_at_any_time_and_never_answer_a_question(self):
        """W8 (Q295): edits made during a run reach the runner between answers."""
        lines = [{"note": "15:02:11 canvas: Resistor 33 Ω → 10 Ω"}, {"id": 1, "answer": True}, {"note": "15:02:40 code: main.cpp"}]
        j = proc.JsonIO(io.StringIO(), io.StringIO("".join(json.dumps(m) + "\n" for m in lines)))
        self.assertTrue(j.ask("confirm", "Go?"))
        for _ in range(50):
            if len(j.notes) == 2:
                break
            time.sleep(0.01)
        self.assertEqual(j.notes, ["15:02:11 canvas: Resistor 33 Ω → 10 Ω", "15:02:40 code: main.cpp"])
        with self.assertRaisesRegex(proc.ProcedureError, "no answer"):
            j.ask("confirm", "Again?")

    def test_the_record_lists_what_changed_during_the_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            mission = pathlib.Path(tmp)
            subprocess.run(["git", "init", "-q", str(mission)], check=True)
            out = mission / "rec"
            testing.write_record(out, "P", "L1", "board", [{"id": "C.1", "title": "t", "verdict": "INFO"}], mission,
                                 notes=["15:02:11 canvas: Resistor 33 Ω → 10 Ω"])
            self.assertEqual(json.loads((out / "record.json").read_text())["changed_during_run"],
                             ["15:02:11 canvas: Resistor 33 Ω → 10 Ω"])
            self.assertIn("  - 15:02:11 canvas: Resistor 33 Ω → 10 Ω", (out / "record.md").read_text())


if __name__ == "__main__":
    unittest.main()
