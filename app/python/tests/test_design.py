# SPDX-License-Identifier: LGPL-2.1
"""Plan U16: the Twist's design sheets, installed in every setup and run from it."""
import json
import math
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

from ownstudio_lab import setups as su
from test_setups import fake_core

BOARDS = pathlib.Path(__file__).resolve().parents[3] / "boards"
DESIGN = BOARDS / "twist" / "design"
CONTROL_CPP = """#include "control.h"
static const float kp = 0.000215F;
static const float Ti = 7.5175e-5F;
static const float Td = 0.0F;
float control_step(float r, const Measurements &m) { return 0.0F; }
"""


class Documentation(unittest.TestCase):
    def test_every_function_of_the_sheets_is_documented(self):
        """#64: what each computes, its parameters by name, and what it returns."""
        import ast
        for path in sorted(DESIGN.glob("*.py")):
            for node in ast.parse(path.read_text(encoding="utf-8")).body:
                if not isinstance(node, ast.FunctionDef):
                    continue
                doc = ast.get_docstring(node) or ""
                self.assertIn("@brief", doc, f"{path.name}: {node.name}")
                for arg in node.args.args:
                    self.assertRegex(doc, rf"@param {arg.arg}\b", f"{path.name}: {node.name}")
                if not (isinstance(node.returns, ast.Constant) and node.returns.value is None):
                    self.assertIn("@return", doc, f"{path.name}: {node.name}")


def wired_setup(root, ohm=27.5, volts=30.0, board_values=None):
    """A setup folder as the sheets see it: canvas, board plant, control.cpp and the sheets."""
    setup = pathlib.Path(root) / "setup"
    (setup / "ownstudio").mkdir(parents=True)
    (setup / "src").mkdir()
    shutil.copytree(BOARDS / "twist" / "plant", setup / "ownstudio" / "plant")
    shutil.copytree(DESIGN, setup / "ownstudio" / "design", ignore=shutil.ignore_patterns("__pycache__"))
    (setup / "src" / "control.cpp").write_text(CONTROL_CPP)
    board = {"id": "board", "part": "twist"}
    if board_values:
        board["values"] = board_values
    data = {"name": "t", "board": "twist", "plant": {"file": "ownstudio/plant/twist_buck.pulsim"},
            "design": {"directory": "ownstudio/design"},
            "canvas": {"nodes": [board, {"id": "source", "part": "dc-source", "values": {"voltage": volts}},
                                 {"id": "load", "part": "resistor", "values": {"ohm": ohm}}],
                       "wires": [{"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}},
                                 {"from": {"node": "board", "port": "LOW1"}, "to": {"node": "load", "port": "in"}}]}}
    (setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(data, sort_keys=False))
    return setup


def sheet(setup, name, *args, check=True):
    # The sheet runs from the setup, as the app runs it, with this tree's ownstudio_lab (V9 reads main.cpp with it).
    env = {**os.environ, "PYTHONPATH": str(pathlib.Path(__file__).resolve().parents[1])}
    out = subprocess.run([sys.executable, str(setup / "ownstudio" / "design" / f"{name}.py"), "--json", *map(str, args)],
                         cwd=setup, capture_output=True, text=True, env=env)
    if check:
        if out.returncode:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    return out


class OutputFilter(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = wired_setup(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def result(self, data, rid):
        return next(r for r in data["results"] if r["id"] == rid)

    def test_reads_the_canvas_and_the_plant(self):
        data = sheet(self.setup, "output_filter")
        self.assertEqual(data["inputs"]["v_in_V"], 30.0)            # the canvas source, not the plant's 40 V
        self.assertEqual(data["inputs"]["load_ohm"], 27.5)          # the canvas resistor
        self.assertEqual(data["inputs"]["f_sw_Hz"], 200e3)          # the plant's PWM
        self.assertEqual(data["values"]["inductance_H"], 33e-6)     # the plant default: the canvas says nothing
        self.assertEqual(data["board"], {"inductance_H": 33e-6, "capacitance_F": 14.1e-6})

    def test_the_frequency_and_period_come_from_setup_routine(self):
        """V9: what main.cpp sets is what the sheets use, as the simulator does; what it does not set is the board's."""
        main = self.setup / "src" / "main.cpp"
        main.write_text("void loop_critical_task() {}\nvoid setup_routine()\n{\n    shield.power.initBuck(ALL);\n"
                        "    shield.power.setFrequency(100000);\n    shield.power.setDeadTime(LEG1, 250, 150);\n"
                        "    task.createCritical(loop_critical_task, 200);\n}\n")
        from ownstudio_lab import setup_code
        try:
            setup_code.read_reading(self.setup)
        except setup_code.SetupCodeError as exc:
            if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
                raise
            self.skipTest(str(exc))
        data = sheet(self.setup, "output_filter")
        self.assertEqual(data["inputs"]["f_sw_Hz"], 100e3)
        sys.path.insert(0, str(self.setup / "ownstudio" / "design"))
        try:
            import operating_point
            op = operating_point.read(self.setup)
        finally:
            sys.path.pop(0)
            sys.modules.pop("operating_point", None)
        self.assertEqual((op["control_period_s"], op["dead_time_s"]), (200e-6, 250e-9))
        self.assertEqual(op["source"]["code"]["frequency"], "main.cpp:5")
        main.write_text(main.read_text().replace("    shield.power.setFrequency(100000);\n", ""))
        self.assertEqual(sheet(self.setup, "output_filter")["inputs"]["f_sw_Hz"], 200e3, "the board's default")

    def test_ripple_is_the_textbook_formula(self):
        data = sheet(self.setup, "output_filter")
        d_i = (30 - 12) * (12 / 30) / (33e-6 * 200e3)
        self.assertAlmostEqual(self.result(data, "ripple_i")["value"], d_i, places=9)
        self.assertAlmostEqual(self.result(data, "ripple_v")["value"], d_i / (8 * 14.1e-6 * 200e3), places=9)
        self.assertTrue(self.result(data, "ripple_v")["meets"])     # 48 mV under the 100 mV limit

    def test_a_larger_L_lowers_the_ripple_and_the_canvas_value_is_used(self):
        base = self.result(sheet(self.setup, "output_filter"), "ripple_v")["value"]
        tried = self.result(sheet(self.setup, "output_filter", "--L", 47e-6), "ripple_v")["value"]
        self.assertAlmostEqual(tried, base * 33 / 47, places=9)
        other = wired_setup(pathlib.Path(self.tmp.name) / "b", board_values={"inductance_H": 47e-6})
        self.assertAlmostEqual(self.result(sheet(other, "output_filter"), "ripple_v")["value"], tried, places=12)

    def test_reversed_current_is_explained_not_called_an_error(self):
        valley = self.result(sheet(self.setup, "output_filter"), "i_valley")
        self.assertLess(valley["value"], 0)                          # 0.44 A load, 1.09 A ripple
        self.assertIn("synchronous", valley["note"])
        self.assertIsNone(valley["meets"])

    def test_the_curve_passes_through_the_current_point(self):
        data = sheet(self.setup, "output_filter")
        xs, ys = data["curve"]["inductance_H"], data["curve"]["ripple_V"]
        self.assertAlmostEqual(xs[0], 10e-6)
        self.assertAlmostEqual(xs[-1], 150e-6)
        self.assertTrue(all(a > b for a, b in zip(ys, ys[1:])))      # ripple falls as L grows

    def test_running_a_sheet_leaves_no_bytecode_in_the_setup(self):
        sheet(self.setup, "output_filter")
        sheet(self.setup, "control_loop")
        self.assertFalse((self.setup / "ownstudio" / "design" / "__pycache__").exists())

    def test_a_boost_operating_point_is_refused_with_a_sentence(self):
        out = sheet(self.setup, "output_filter", "--v-out", 40, check=False)
        self.assertEqual(out.returncode, 2)
        self.assertIn("between 0 and V_in", out.stderr)


class ControlLoop(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = wired_setup(self.tmp.name)
        self.control = self.setup / "src" / "control.cpp"

    def tearDown(self):
        self.tmp.cleanup()

    def test_gains_come_from_control_cpp_and_margins_are_finite(self):
        data = sheet(self.setup, "control_loop")
        self.assertEqual(data["gains_in_control_cpp"], {"kp": 0.000215, "ti": 7.5175e-5})
        self.assertEqual(data["inputs"]["period_s"], 1e-4)           # the plant's C-Block sample time
        self.assertTrue(math.isfinite(data["margins"]["phase_margin_deg"]))
        self.assertAlmostEqual(data["f_Hz"][-1], 5000, places=6)     # up to the control Nyquist frequency

    def test_trying_gains_does_not_write_and_apply_writes_only_the_two_numbers(self):
        before = self.control.read_text()
        sheet(self.setup, "control_loop", "--kp", 0.001, "--ti", 2e-4)
        self.assertEqual(self.control.read_text(), before)
        data = sheet(self.setup, "control_loop", "--kp", 0.001, "--ti", 2e-4, "--apply")
        self.assertEqual(data["gains_in_control_cpp"], {"kp": 0.001, "ti": 2e-4})
        after = [l for l in self.control.read_text().splitlines() if not l.startswith("// OwnStudio Apply")]
        changed = [(a, b) for a, b in zip(before.splitlines(), after) if a != b]
        self.assertEqual(changed, [("static const float kp = 0.000215F;", "static const float kp = 0.001F;"),
                                   ("static const float Ti = 7.5175e-5F;", "static const float Ti = 0.0002F;")])

    def test_an_unchanged_gain_keeps_its_spelling(self):
        sheet(self.setup, "control_loop", "--kp", 0.0005, "--apply")
        self.assertIn("static const float Ti = 7.5175e-5F;", self.control.read_text())

    def test_a_control_cpp_it_cannot_change_safely_is_refused(self):
        self.control.write_text(CONTROL_CPP + "static const float kp = 1.0F;\n")
        before = self.control.read_text()
        out = sheet(self.setup, "control_loop", "--kp", 0.001, "--apply", check=False)
        self.assertEqual(out.returncode, 2)
        self.assertIn("exactly one", out.stderr)
        self.assertEqual(self.control.read_text(), before)

    def test_a_higher_gain_raises_the_crossover(self):
        low = sheet(self.setup, "control_loop")["margins"]["crossover_Hz"]
        high = sheet(self.setup, "control_loop", "--kp", 0.00215)["margins"]["crossover_Hz"]
        self.assertGreater(high, low)


class ApplyComment(unittest.TestCase):
    """V2 (Q264, frame 21): Apply writes one comment line above the gains, replaced each time; the sheet
    says when hand edits make it out of date; the user's own comments are untouched."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = wired_setup(self.tmp.name)
        self.control = self.setup / "src" / "control.cpp"
        self.control.write_text("#include \"control.h\"\n/* PI coefficients for an 8.6 ms step response. */\n"
                                "static const float kp = 0.000215F;\n// my note on Ti\nstatic const float Ti = 7.5175e-5F;\n")

    def tearDown(self):
        self.tmp.cleanup()

    def comments(self):
        return [l for l in self.control.read_text().splitlines() if l.startswith("// OwnStudio Apply")]

    def test_one_comment_above_the_gains_replaced_each_time(self):
        sheet(self.setup, "control_loop", "--kp", 0.0003, "--apply")
        lines = self.control.read_text().splitlines()
        k = lines.index("static const float kp = 0.0003F;")
        self.assertTrue(lines[k - 1].startswith("// OwnStudio Apply"), lines[k - 1])
        self.assertRegex(lines[k - 1], r"Kp 0\.0003, Ti 7\.5175e-05 s .*crossover .* Hz, phase margin .*°, at 30 V, 27\.5 Ω")
        data = sheet(self.setup, "control_loop", "--kp", 0.0004, "--ti", 1e-4, "--apply")
        self.assertEqual(len(self.comments()), 1)
        self.assertIn("Kp 0.0004, Ti 0.0001 s", self.comments()[0])
        self.assertEqual(data["apply_comment"]["state"], "current")
        for mine in ("/* PI coefficients for an 8.6 ms step response. */", "// my note on Ti", '#include "control.h"'):
            self.assertIn(mine, self.control.read_text())

    def test_windows_line_endings_and_tab_indents_are_kept(self):
        # A setup checked out on Windows has CRLF lines: Apply must not rewrite every line ending.
        original = ("#include \"control.h\"\r\nvoid f() {\r\n\tstatic const float kp = 0.000215F;\r\n"
                    "\tstatic const float Ti = 7.5175e-5F;\r\n}\r\n")
        self.control.write_bytes(original.encode())
        sheet(self.setup, "control_loop", "--kp", 0.0003, "--apply")
        after = self.control.read_bytes().decode()
        self.assertEqual(after.count("\r\n"), after.count("\n"), repr(after))
        lines = after.split("\r\n")
        k = lines.index("\tstatic const float kp = 0.0003F;")
        self.assertTrue(lines[k - 1].startswith("\t// OwnStudio Apply"), lines[k - 1])
        self.assertEqual([l for l in lines if l not in original.split("\r\n")], [lines[k - 1], lines[k]])

    def test_a_moved_or_copied_comment_is_never_duplicated(self):
        sheet(self.setup, "control_loop", "--kp", 0.0003, "--apply")
        text = self.control.read_text()
        self.control.write_text(self.comments()[0] + "\n" + text)          # copied to the top by hand
        sheet(self.setup, "control_loop", "--kp", 0.0005, "--apply")
        self.assertEqual(len(self.comments()), 1)

    def test_the_sheet_says_when_hand_edits_make_it_out_of_date(self):
        self.assertEqual(sheet(self.setup, "control_loop")["apply_comment"]["state"], "none")
        sheet(self.setup, "control_loop", "--kp", 0.0003, "--apply")
        self.control.write_text(self.control.read_text().replace("kp = 0.0003F", "kp = 0.00031F"))
        comment = sheet(self.setup, "control_loop")["apply_comment"]
        self.assertEqual(comment["state"], "out of date")
        self.assertEqual(comment["line"], 3)

    def test_unchanged_gains_still_refresh_nothing_else(self):
        """Apply with the gains already there writes no number; the comment is still one line."""
        sheet(self.setup, "control_loop", "--apply")
        self.assertIn("static const float Ti = 7.5175e-5F;", self.control.read_text())
        self.assertEqual(len(self.comments()), 1)


def loop_module():
    sys.path.insert(0, str(DESIGN))
    try:
        import control_loop
        return control_loop
    finally:
        sys.path.remove(str(DESIGN))


class PredictedStep(unittest.TestCase):
    """V1 (#69, Q260): the sheet's formulas stepped in time; never control.cpp, never a verdict."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = wired_setup(self.tmp.name)
        self.loop = loop_module()

    def tearDown(self):
        self.tmp.cleanup()

    def test_matches_a_hand_solved_case_within_one_percent(self):
        """A plant made first order (C negligible, so G = Vin/(1 + s·L/R)) and Ti = L/R cancels its pole:
        the closed loop is first order, τ = Ti/(Kp·Vin), and v(t) = v0 + Δ·(1 − e^(−t/τ)) by hand."""
        L, R, v_in, tau = 0.1, 10.0, 30.0, 5e-3
        op = {"v_in_V": v_in, "load_ohm": R, "inductance_H": L, "ceramic_capacitance_F": 1e-9,
              "electrolytic_capacitance_F": 1e-9, "electrolytic_esr_ohm": 1.0,
              "switching_freq_Hz": 1e6, "control_period_s": 1e-5}
        ti = L / R
        kp = ti / (tau * v_in)
        step = self.loop.predicted_step(op, kp, ti, 10.0, 12.0, before_s=0.002, after_s=0.08)
        worst = 0.0
        for t, v in zip(step["t_s"], step["v_out_V"]):
            hand = 10.0 if t <= 0 else 10.0 + 2.0 * (1 - math.exp(-t / tau))
            worst = max(worst, abs(v - hand))
        self.assertLess(worst, 0.01 * 2.0, f"worst difference {worst:.4f} V on a 2 V step")
        self.assertAlmostEqual(step["metrics"]["rise_ms"], tau * math.log(9) * 1e3, delta=0.01 * tau * math.log(9) * 1e3)
        self.assertEqual(step["metrics"]["overshoot_pct"], 0.0)

    def test_the_duty_is_limited_to_zero_one(self):
        """A step the source cannot reach: the duty stays at 1, the output at most the source."""
        op = self.loop.operating_point.read(self.setup)
        step = self.loop.predicted_step(op, 0.000215, 7.5175e-5, 10.0, 40.0)
        self.assertLessEqual(max(step["duty"]), 1.0)
        self.assertGreaterEqual(min(step["duty"]), 0.0)
        self.assertEqual(max(step["duty"]), 1.0)
        self.assertLess(max(step["v_out_V"]), 30.0 * 1.02)
        down = self.loop.predicted_step(op, 0.05, 7.5175e-5, 12.0, 0.0)  # Kp·(−12 V) < −d: saturates
        self.assertEqual(min(down["duty"]), 0.0)

    def test_starts_settled_and_ends_at_the_reference(self):
        op = self.loop.operating_point.read(self.setup)
        step = self.loop.predicted_step(op, 0.000215, 7.5175e-5, 10.0, 12.0)
        before = [v for t, v in zip(step["t_s"], step["v_out_V"]) if t <= 0]
        self.assertAlmostEqual(min(before), 10.0, places=6)
        self.assertAlmostEqual(max(before), 10.0, places=6)
        self.assertAlmostEqual(step["v_out_V"][-1], 12.0, delta=0.012)          # within 0.1 % at 80 ms
        self.assertAlmostEqual(step["i_L_A"][0], 10.0 / 27.5, places=6)

    def test_the_new_duty_waits_one_pwm_period(self):
        """Sampled at the start of the control period, applied from the next PWM period (5 µs on the Twist)."""
        op = self.loop.operating_point.read(self.setup)
        step = self.loop.predicted_step(op, 0.000215, 7.5175e-5, 10.0, 12.0, before_s=1e-4, after_s=2e-4)
        at = {round(t * 1e6): k for k, t in enumerate(step["t_s"])}
        i, duty = step["i_L_A"], step["duty"]
        self.assertAlmostEqual(i[at[5]], i[at[0]], places=9)          # 0–5 µs: still the settled duty
        self.assertGreater(i[at[100]], i[at[5]] + 1e-4)               # 5 µs on: the new one drives it
        self.assertGreater(duty[at[5]], duty[at[0]])
        self.assertEqual(duty[at[5]], duty[at[100]])                  # held to the next control period

    def test_agrees_with_the_simulation_and_the_board_of_2026_11_20(self):
        """F20 (step-5-f14-report.md): at 29.9 V and 10 Ω, rise 25.7 ms simulated, 25.3–25.6 ms on the board."""
        op = self.loop.operating_point.read(wired_setup(self.tmp.name + "/b", ohm=10.0, volts=29.9))
        rise = self.loop.predicted_step(op, 0.000215, 7.5175e-5, 10.0, 12.0)["metrics"]["rise_ms"]
        self.assertAlmostEqual(rise, 25.7, delta=0.05 * 25.7)

    def test_the_sheet_steps_the_twist_capture(self):
        """The defaults are boards/twist/board.yaml's default capture, so sheet and Lab show the same step."""
        capture = yaml.safe_load((BOARDS / "twist" / "board.yaml").read_text())["default_capture"]
        pre = capture["pretrigger_s"]
        self.assertEqual((self.loop.STEP_FROM_V, self.loop.STEP_TO_V), (capture["reference"]["from"], capture["reference"]["to"]))
        self.assertEqual((self.loop.STEP_BEFORE_S, self.loop.STEP_AFTER_S), (pre, round(capture["duration_s"] - pre, 9)))

    def test_the_sheet_carries_it_and_it_follows_the_sliders(self):
        data = sheet(self.setup, "control_loop")
        self.assertEqual((data["step"]["from_V"], data["step"]["to_V"]), (10.0, 12.0))   # the board's capture
        slow = data["step"]["metrics"]["rise_ms"]
        fast = sheet(self.setup, "control_loop", "--kp", 0.0005)["step"]["metrics"]["rise_ms"]
        self.assertLess(fast, slow)

    def test_the_lab_asks_at_a_run_own_conditions(self):
        """--v-in, --load, --step-from/--step-to: the record's, not the canvas's."""
        canvas = sheet(self.setup, "control_loop")["step"]
        run = sheet(self.setup, "control_loop", "--v-in", 24, "--load", 10, "--step-from", 5, "--step-to", 6)["step"]
        self.assertEqual((run["from_V"], run["to_V"], run["v_in_V"], run["load_ohm"]), (5.0, 6.0, 24.0, 10.0))
        self.assertAlmostEqual(run["i_L_A"][0], 0.5, places=6)
        self.assertNotEqual(run["metrics"]["rise_ms"], canvas["metrics"]["rise_ms"])

    def test_an_older_record_is_predicted_with_the_gains_of_its_commit(self):
        """Records made before V1 filed no gains: control.cpp as committed when the run was made."""
        git = lambda *a: subprocess.run(["git", "-C", str(self.setup), *a], check=True, capture_output=True, text=True).stdout.strip()
        git("init", "-q")
        git("add", "-A")
        git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "run")
        commit = git("rev-parse", "HEAD")
        sheet(self.setup, "control_loop", "--kp", 0.0009, "--apply")             # changed after the run
        then = sheet(self.setup, "control_loop", "--gains-at", commit)["step"]
        self.assertEqual((then["kp"], then["ti_s"]), (0.000215, 7.5175e-5))
        out = sheet(self.setup, "control_loop", "--gains-at", "0" * 40, check=False)
        self.assertEqual(out.returncode, 2)
        self.assertIn("no src/control.cpp at", out.stderr)

    def test_never_a_verdict(self):
        step = sheet(self.setup, "control_loop")["step"]
        self.assertNotIn("verdict", json.dumps(step).lower())
        self.assertNotIn("passed", json.dumps(step).lower())


class Install(unittest.TestCase):
    """The sheets join a setup at creation, or later for a setup made before U16."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.tmp.name
        self.mirror = os.path.join(root, "cache", "core.git")
        su.update_mirror(fake_core(root), self.mirror)
        self.root = root

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_new_setup_carries_the_sheets_in_its_first_commit(self):
        dest = su.create_setup(self.mirror, os.path.join(self.root, "new"), "twist", board_root=str(BOARDS))
        info = su.design_sheets(dest)
        self.assertFalse(info["installed"])
        self.assertEqual([s["id"] for s in info["sheets"]], ["output_filter", "control_loop"])
        files = su.git(dest, "show", "--name-only", "--format=", "HEAD").split()
        self.assertIn("ownstudio/design/output_filter.py", files)
        self.assertFalse(any("__pycache__" in f for f in files))
        self.assertFalse(su.is_dirty(dest))

    def test_an_older_setup_gets_them_once_as_a_design_dot(self):
        dest = su.create_setup(self.mirror, os.path.join(self.root, "old"), "twist")
        with self.assertRaises(su.SetupError):
            su.design_sheets(dest)                                   # no board folder to take them from
        info = su.design_sheets(dest, str(BOARDS))
        self.assertTrue(info["installed"])
        self.assertEqual(su.timeline(dest)[-1].event, "design")
        self.assertFalse(su.is_dirty(dest))
        self.assertFalse(su.design_sheets(dest, str(BOARDS))["installed"])
        self.assertEqual(len(su.timeline(dest)), 2)


if __name__ == "__main__":
    unittest.main()


class Agents(unittest.TestCase):
    """Plan U17: every new setup tells the user's agents how to work in it, and their files stay out of git."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        mirror = os.path.join(self.tmp.name, "cache", "core.git")
        su.update_mirror(fake_core(self.tmp.name), mirror)
        self.setup = su.create_setup(mirror, os.path.join(self.tmp.name, "s"), "twist", board_root=str(BOARDS))

    def tearDown(self):
        self.tmp.cleanup()

    def test_agents_md_and_claude_md_are_in_the_first_commit(self):
        files = su.git(self.setup, "show", "--name-only", "--format=", "HEAD").split()
        self.assertIn("AGENTS.md", files)
        self.assertIn("CLAUDE.md", files)
        text = pathlib.Path(self.setup, "AGENTS.md").read_text()
        self.assertIn("never switch the converter on", text.lower())
        self.assertEqual(pathlib.Path(self.setup, "CLAUDE.md").read_text(), "@AGENTS.md\n")

    def test_claude_code_hooks_and_backups_do_not_dirty_the_setup(self):
        for path in (".claude/hooks/file-backup-hook.js", ".claude/settings.local.json", ".claude/.edit-baks/s1/x.cpp"):
            target = pathlib.Path(self.setup, path)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("x")
        self.assertFalse(su.is_dirty(self.setup))

    def test_the_simulator_command_in_agents_md_names_a_real_procedure(self):
        from ownstudio_lab import capture, procedure
        # AGENTS.md names the command OwnStudio writes (#65); the command names the procedure.
        self.assertIn("\nownstudio-simulate\n", (BOARDS / "twist" / "AGENTS.md").read_text(encoding="utf-8"))
        written = (pathlib.Path(__file__).resolve().parents[2] / "packages/ownstudio-core/src/node/bundled-tools.ts").read_text(encoding="utf-8")
        self.assertIn(f"procedure . {procedure.DEFAULT_CAPTURE} --target simulator", written)