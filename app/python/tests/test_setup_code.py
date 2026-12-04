# SPDX-License-Identifier: LGPL-2.1
"""V9 (Q255): the simulator obeys setup_routine(); what the plant cannot model is refused with one sentence.

Done when: changing the period, frequency or dead time in main.cpp changes the simulation; each refused mode
refuses with its sentence.
"""
import collections
import importlib.util
import os
import pathlib
import shutil
import tempfile
import unittest
from unittest import mock

import numpy as np
import yaml

from ownstudio_lab.setup_code import read_reading, settings_from
from ownstudio_lab.simulation import Harness, SimulationError

ROOT = pathlib.Path(__file__).resolve().parents[3]
EXAMPLES = pathlib.Path(os.environ.get("OWNSTUDIO_EXAMPLES", pathlib.Path.home() / "code" / "examples"))
TWIST = EXAMPLES / "TWIST" / "DC_DC"
BUCK = TWIST / "buck_voltage_mode"
CONTROL_LIBRARY = os.environ.get("OWNSTUDIO_CONTROL_LIBRARY")
RUNTIME = importlib.util.find_spec("pulsim") and importlib.util.find_spec("pulsimgui")
READER = pathlib.Path(os.environ.get("OWNSTUDIO_SETUP_READER")
                      or ROOT / "app/packages/ownstudio-core/lib/node/read-setup-cli.js")
DEFAULTS = {"frequency_hz": 200000, "dead_time_ns": {"LEG1": [100, 100], "LEG2": [100, 100]},
            "phase_shift_deg": {"LEG1": 0, "LEG2": 0}}
WIRES = [{"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}},
         {"from": {"node": "board", "port": "LOW1"}, "to": {"node": "load", "port": "in"}}]
LOW2 = {"from": {"node": "board", "port": "LOW2"}, "to": {"node": "load", "port": "in"}}


def needs(*paths):
    missing = [str(p) for p in paths if not pathlib.Path(p).exists()]
    if missing or not shutil.which(os.environ.get("OWNSTUDIO_NODE") or "node"):
        if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
            raise AssertionError(f"V9 needs Node, the setup reader and the examples: missing {missing}")
        raise unittest.SkipTest(f"V9 needs Node, the setup reader and the examples (missing {missing})")


class Refusals(unittest.TestCase):
    """Each mode the plant cannot model is refused with its sentence, naming its line (frame 24)."""

    @classmethod
    def setUpClass(cls):
        needs(READER, TWIST)
        cls.tmp = tempfile.TemporaryDirectory()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def settings(self, text: str):
        setup = pathlib.Path(self.tmp.name) / "s"
        (setup / "src").mkdir(parents=True, exist_ok=True)
        (setup / "src" / "main.cpp").write_text(text)
        return settings_from(read_reading(setup), DEFAULTS)

    def example(self, name: str) -> str:
        return (TWIST / name / "main.cpp").read_text()

    def test_each_mode_the_plant_cannot_model_is_refused_with_its_sentence(self):
        self.assertEqual(self.settings(self.example("boost_voltage_mode")),
                         "main.cpp:112 sets boost: not simulated yet. Buck, one leg or both, is.")
        self.assertEqual(self.settings(self.example("buck_current_mode")),
                         "main.cpp:106 sets current mode: not simulated yet. Buck, one leg or both, is.")
        buck = self.example("buck_voltage_mode")
        self.assertEqual(self.settings(buck.replace("setup_routine()", "my_setup()")),
                         "main.cpp has no setup_routine(): a custom setup is not simulated yet. Buck, one leg or both, is.")
        computed = buck.replace("task.createCritical(loop_critical_task, control_task_period);",
                                "task.createCritical(loop_critical_task, 1000000 / f_ctrl);")
        self.assertNotEqual(computed, buck)
        self.assertEqual(self.settings(computed),
                         "main.cpp:127 calculates the control period (1000000 / f_ctrl): not simulated yet; write it as a number to simulate.")
        no_task = buck.replace("task.createCritical(loop_critical_task, control_task_period);", "")
        self.assertEqual(self.settings(no_task),
                         "setup_routine() starts no control task (task.createCritical): nothing runs the control to simulate.")

    def test_the_lab_refuses_what_the_simulator_refuses_on_every_example(self):
        """The Lab greys its button with simulation-coverage.ts's sentence: the same as the simulator's, on all 38."""
        import json
        import subprocess
        node = os.environ.get("OWNSTUDIO_NODE") or shutil.which("node")
        # As setup-reader.spec.ts walks them: every main.cpp but the mission's and git's.
        mains = sorted(m for m in EXAMPLES.rglob("main.cpp") if not {".git", "mission"} & set(m.relative_to(EXAMPLES).parts))
        self.assertEqual(len(mains), 38, "the examples are 38")
        refused = []
        for main in mains:
            lab = json.loads(subprocess.run([node, str(READER), str(main), "--refusal"], capture_output=True, text=True,
                                            check=True, env={**os.environ, "ELECTRON_RUN_AS_NODE": "1"}).stdout)
            setup = pathlib.Path(self.tmp.name) / "s"
            (setup / "src").mkdir(parents=True, exist_ok=True)
            shutil.copy2(main, setup / "src" / "main.cpp")
            simulator = settings_from(read_reading(setup), DEFAULTS)
            self.assertEqual(lab, simulator if isinstance(simulator, str) else None, main.relative_to(EXAMPLES))
            refused += [simulator] if isinstance(simulator, str) else []
        print(f"\n  {len(mains)} examples: {len(mains) - len(refused)} simulated, {len(refused)} refused, the same sentence in the Lab", end="")

    def test_the_buck_example_is_simulated_with_its_own_settings_and_the_boards_defaults(self):
        settings = self.settings(self.example("buck_voltage_mode"))
        self.assertEqual((settings.control_period_s, settings.frequency_hz), (100e-6, 200000))
        self.assertEqual(settings.dead_time_s, {"LEG1": (100e-9, 100e-9), "LEG2": (100e-9, 100e-9)})
        self.assertEqual(settings.legs, ["LEG1", "LEG2"])
        self.assertEqual(settings.origin["period"], "main.cpp:127")
        self.assertEqual(settings.origin["frequency"], "the board's default")


class ControlCompiles(unittest.TestCase):
    """V10: the Simulation checklist's "Control code" line: the simulator's own compile, without making the library."""

    def test_control_cpp_compiles_and_a_broken_one_names_its_line(self):
        needs(BUCK)
        if not CONTROL_LIBRARY:
            if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
                raise AssertionError("V10 needs OWNSTUDIO_CONTROL_LIBRARY")
            self.skipTest("set OWNSTUDIO_CONTROL_LIBRARY")
        from ownstudio_lab.simulation import check_control
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}):
            setup = pathlib.Path(tmp)
            (setup / "src").mkdir()
            shutil.copytree(ROOT / "boards/twist/plant", setup / "ownstudio" / "plant")
            for file in ("control.h", "control.cpp", "main.cpp"):
                shutil.copy2(BUCK / file, setup / "src")
            (setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump({"plant": {
                "file": "ownstudio/plant/twist_buck.pulsim", "wrapper": "ownstudio/plant/control_block.cpp",
                "control_source": "src/control.cpp", "host_include_dirs": ["ownstudio/plant/shim"]}}))
            self.assertEqual(check_control(setup), {"ok": True})
            text = (setup / "src" / "control.cpp").read_text()
            lines = text.splitlines()
            at = next(i for i, line in enumerate(lines) if line.strip().startswith("return "))
            lines[at] = lines[at].replace("return ", "retrun ", 1)
            (setup / "src" / "control.cpp").write_text("\n".join(lines) + "\n")
            result = check_control(setup)
            self.assertEqual((result["ok"], result["file"], result["line"]), (False, "src/control.cpp", at + 1))
            self.assertIn("retrun", result["message"])
            # V14: checked again unchanged, the answer comes from .pio/ownstudio/control-check.json, not the compiler.
            with mock.patch("ownstudio_lab.simulation._check_control", side_effect=AssertionError("compiled again")):
                self.assertEqual(check_control(setup)["line"], at + 1)
            # V14 (off-path): an empty control.cpp parses, but the simulator calls control_init() and control_step().
            (setup / "src" / "control.cpp").write_text("")
            result = check_control(setup)
            self.assertEqual((result["ok"], result["file"]), (False, "src/control.cpp"))
            self.assertEqual(result["message"], "control.cpp has no control_init() and control_step(): the simulator calls them")
            (setup / "src" / "control.cpp").unlink()
            self.assertEqual(check_control(setup)["ok"], False)


@unittest.skipUnless(RUNTIME, "pulsim and pulsimgui are installed by the OwnStudio bundle")
class SimulationFollowsTheCode(unittest.TestCase):
    """Changing the period, the frequency, the dead time or the phase shift in main.cpp changes the simulation."""

    @classmethod
    def setUpClass(cls):
        needs(READER, BUCK)
        if not CONTROL_LIBRARY:
            if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
                raise AssertionError("V9 needs OWNSTUDIO_CONTROL_LIBRARY")
            raise unittest.SkipTest("set OWNSTUDIO_CONTROL_LIBRARY")
        cls.tmp = tempfile.TemporaryDirectory()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_code(self, name: str, edit=lambda text: text, wires=WIRES, seconds=0.003) -> Harness:
        setup = pathlib.Path(self.tmp.name) / name
        plant, source = setup / "ownstudio" / "plant", setup / "src"
        plant.mkdir(parents=True)
        source.mkdir()
        for file in ("twist_buck.pulsim", "control_block.cpp"):
            shutil.copy2(ROOT / "boards/twist/plant" / file, plant)
        shutil.copytree(ROOT / "boards/twist/plant/shim", plant / "shim")
        for file in ("control.h", "control.cpp"):
            shutil.copy2(BUCK / file, source)
        main = BUCK.joinpath("main.cpp").read_text()
        edited = edit(main)
        if edit.__name__ != "<lambda>":
            self.assertNotEqual(edited, main, f"{name}: the edit changes main.cpp")
        (source / "main.cpp").write_text(edited)
        (setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump({
            "name": name, "board": "twist",
            "plant": {"file": "ownstudio/plant/twist_buck.pulsim", "wrapper": "ownstudio/plant/control_block.cpp",
                      "control_source": "src/control.cpp", "host_include_dirs": ["ownstudio/plant/shim"]},
            "canvas": {"nodes": [{"id": "source", "part": "dc-source", "values": {"voltage": 40.0}},
                                 {"id": "board", "part": "twist"}, {"id": "load", "part": "resistor", "values": {"ohm": 12.0}}],
                       "wires": wires}}, sort_keys=False))
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}):
            harness = Harness(setup, store_every=1)
            try:
                harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
                harness.advance(seconds)
                harness.wave = harness.capture()
            finally:
                harness.close()
        return harness

    @staticmethod
    def gaps(harness: Harness) -> set:
        """The intervals between successive gate edges, in ns, rounded: the falling dead time is one of them."""
        return {round(d * 1e9) for d in np.diff(sorted(set(harness.edge_times)))}

    @staticmethod
    def rises(harness: Harness) -> set:
        """Where in its PWM period the high side turns on, in ns: the place most edges fall after the period starts
        (the rising dead time); the low side's turn-off at the start and the duty's own edges are spread elsewhere."""
        phases = collections.Counter(round(t % harness.period * 1e9) for t in harness.edge_times)
        phases.pop(0, None)
        phases.pop(round(harness.period * 1e9), None)
        return {phases.most_common(1)[0][0]}

    @staticmethod
    def differs(a: Harness, b: Harness) -> float:
        n = min(len(a.wave["rV1Low_V"]), len(b.wave["rV1Low_V"]))
        return float(np.max(np.abs(a.wave["rV1Low_V"][:n] - b.wave["rV1Low_V"][:n])))

    def test_period_frequency_dead_time_and_phase_shift_come_from_main_cpp(self):
        base = self.run_code("base")
        self.assertEqual((base.q["control_period_s"], base.q["switching_freq_Hz"]), (100e-6, 200000))
        self.assertEqual(self.rises(base), {100}, "the board's 100 ns rising dead time")
        self.assertIn(100, self.gaps(base), "the board's 100 ns falling dead time")
        ticks = np.diff([t for t, _ in base.wave["duty"]])
        self.assertAlmostEqual(float(np.median(ticks)), 100e-6, delta=1e-9)

        def period(text):
            return text.replace("static uint32_t control_task_period = 100;", "static uint32_t control_task_period = 200;")
        slow = self.run_code("period", period)
        ticks = np.diff([t for t, _ in slow.wave["duty"]])
        self.assertAlmostEqual(float(np.median(ticks)), 200e-6, delta=1e-9, msg="the control runs every 200 µs")
        print(f"\n  control period 200 µs: the control runs every {np.median(ticks) * 1e6:.1f} µs, "
              f"LOW1 differs by up to {self.differs(base, slow):.3f} V", end="")
        self.assertGreater(self.differs(base, slow), 1e-3)

        def frequency(text):
            return text.replace("shield.power.initBuck(ALL);", "shield.power.initBuck(ALL);\n    shield.power.setFrequency(100000);")
        half = self.run_code("frequency", frequency)
        self.assertEqual(half.period, 1e-5)
        starts = sorted(t for t in set(half.edge_times) if abs(t / 1e-5 - round(t / 1e-5)) < 1e-6)
        self.assertAlmostEqual(float(np.median(np.diff(starts))), 1e-5, delta=1e-12, msg="a PWM period of 10 µs")
        print(f"\n  100 kHz: PWM period {np.median(np.diff(starts)) * 1e6:.1f} µs, LOW1 differs by up to {self.differs(base, half):.3f} V", end="")
        self.assertGreater(self.differs(base, half), 1e-3)

        def dead_time(text):
            return text.replace("shield.power.initBuck(ALL);", "shield.power.initBuck(ALL);\n    shield.power.setDeadTime(ALL, 300, 200);")
        dead = self.run_code("dead-time", dead_time)
        self.assertEqual(dead.settings.dead_time_s["LEG1"], (300e-9, 200e-9))
        self.assertEqual(self.rises(dead), {300}, "the high side waits 300 ns")
        self.assertIn(200, self.gaps(dead), "the low side waits 200 ns")
        print(f"\n  dead time 300/200 ns: the high side turns on {self.rises(dead)} ns into its period, "
              f"LOW1 differs by up to {self.differs(base, dead):.3f} V", end="")
        self.assertGreater(self.differs(base, dead), 1e-3)

        def phase(text):
            return text.replace("shield.power.initBuck(ALL);", "shield.power.initBuck(ALL);\n    shield.power.setPhaseShift(LEG2, 180);")
        shifted = self.run_code("phase", phase, wires=WIRES + [LOW2], seconds=0.001)
        self.assertEqual([leg["offset"] for leg in shifted.legs], [0.0, 2.5e-6], "leg 2 half a period later")

    def test_a_loaded_leg_that_setup_routine_does_not_set_up_is_refused(self):
        def leg1_only(text):
            return text.replace("shield.power.initBuck(ALL);", "shield.power.initBuck(LEG1);")
        with self.assertRaises(SimulationError) as caught:
            self.run_code("leg1-only", leg1_only, wires=WIRES + [LOW2])
        self.assertEqual(str(caught.exception), "The load on LOW2 is on LEG2, which setup_routine() does not set up in buck: "
                                                "set it up in the Driver, or move the load.")
        with self.assertRaises(SimulationError) as caught:
            self.run_code("boost", lambda text: text.replace("shield.power.initBuck(ALL);", "shield.power.initBoost(ALL);"))
        self.assertRegex(str(caught.exception), r"^main\.cpp:\d+ sets boost: not simulated yet\. Buck, one leg or both, is\.$")


if __name__ == "__main__":
    unittest.main()
