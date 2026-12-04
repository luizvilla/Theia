# SPDX-License-Identifier: LGPL-2.1
"""V8 (ADR 0028, Q269): the Twist plant is the board's two legs, the source and the load attached as the canvas wires them.

Done when: the time of a 100 ms run is measured and reported first; one leg matches today's result within the
step-4 tolerances; two legs at 180° cancel ripple as calculated.
"""
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock

import numpy as np
import yaml

from ownstudio_lab.simulation import Harness

ROOT = pathlib.Path(__file__).resolve().parents[3]
EXAMPLES = pathlib.Path(os.environ.get("OWNSTUDIO_EXAMPLES", pathlib.Path.home() / "code" / "examples"))
BUCK = EXAMPLES / "TWIST" / "DC_DC" / "buck_voltage_mode"
BEFORE_V8 = "0a7a708"       # Theia's commit before the two-leg plant: today's runner, plant and wrapper
RUNTIME = importlib.util.find_spec("pulsim") and importlib.util.find_spec("pulsimgui")
CONTROL_LIBRARY = os.environ.get("OWNSTUDIO_CONTROL_LIBRARY")
# The step-4 equivalence gate (test_step_response_matches_the_step4_harness): steady, minimum, settling, ripple.
TOLERANCES = {"BUCK-STEP-01a": 0.05, "BUCK-STEP-01b": 0.10, "BUCK-STEP-01c": 0.25, "BUCK-STEP-01d": 15.0}

SOURCE = {"id": "source", "part": "dc-source", "values": {"voltage": 40.0}}
LOAD = {"id": "load", "part": "resistor", "values": {"ohm": 12.0}}
HIGH = {"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}}
LOW1 = {"from": {"node": "board", "port": "LOW1"}, "to": {"node": "load", "port": "in"}}
LOW2 = {"from": {"node": "board", "port": "LOW2"}, "to": {"node": "load", "port": "in"}}

# Today's runner, in its own process: the 100 ms step-4 run, timed.
BASELINE = textwrap.dedent("""
    import json, sys, time
    import numpy as np
    from ownstudio_lab.simulation import Harness
    setup, out = sys.argv[1], sys.argv[2]
    start = time.perf_counter()
    harness = Harness(setup, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=4)
    harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
    harness.advance(0.060)
    harness.environment("load_step", True)
    harness.advance(0.040)
    wave = harness.capture()
    seconds = time.perf_counter() - start
    np.savez(out, t=wave["t"], v=wave["rV1Low_V"])
    print(json.dumps({"seconds": seconds, "q": harness.q}))
    harness.close()
    """)


def step_procedure():
    spec = importlib.util.spec_from_file_location("buck_step_response", BUCK / "mission/tests/procedures/step_response.py")
    procedure = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(procedure)
    return procedure


@unittest.skipUnless(RUNTIME, "pulsim and pulsimgui are installed by the OwnStudio bundle")
class TwoLegs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (BUCK / "control.cpp").is_file() or not CONTROL_LIBRARY:
            if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
                raise AssertionError(f"V8 needs the buck example ({BUCK}) and OWNSTUDIO_CONTROL_LIBRARY")
            raise unittest.SkipTest("set OWNSTUDIO_CONTROL_LIBRARY and have the OwnTech examples")
        cls.tmp = tempfile.TemporaryDirectory()
        cls.timings: dict[str, float] = {}

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "tmp"):
            if cls.timings:
                print("\n  100 ms run: " + ", ".join(f"{k} {v:.1f} s" for k, v in cls.timings.items()), end="")
            cls.tmp.cleanup()

    def make_setup(self, name: str, wires: list, plant_root: pathlib.Path = ROOT) -> pathlib.Path:
        setup = pathlib.Path(self.tmp.name) / name
        plant, source = setup / "ownstudio" / "plant", setup / "src"
        plant.mkdir(parents=True)
        source.mkdir()
        shutil.copy2(plant_root / "boards/twist/plant/twist_buck.pulsim", plant)
        shutil.copy2(plant_root / "boards/twist/plant/control_block.cpp", plant)
        shutil.copytree(plant_root / "boards/twist/plant/shim", plant / "shim")
        for file in ("control.h", "control.cpp", "main.cpp"):
            shutil.copy2(BUCK / file, source)
        (setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump({
            "name": name, "board": "twist",
            "plant": {"file": "ownstudio/plant/twist_buck.pulsim", "wrapper": "ownstudio/plant/control_block.cpp",
                      "control_source": "src/control.cpp", "host_include_dirs": ["ownstudio/plant/shim"]},
            "canvas": {"nodes": [SOURCE, {"id": "board", "part": "twist"}, LOAD], "wires": wires},
        }, sort_keys=False))
        return setup

    def today(self) -> tuple[dict, np.ndarray, np.ndarray]:
        """Today's result: the runner, plant and wrapper of BEFORE_V8, run in their own process."""
        old = pathlib.Path(self.tmp.name) / "before-v8"
        if not old.exists():
            old.mkdir()
            archive = subprocess.run(["git", "-C", str(ROOT), "archive", BEFORE_V8, "app/python/ownstudio_lab", "boards/twist/plant"],
                                     capture_output=True, check=True).stdout
            subprocess.run(["tar", "-x", "-C", str(old)], input=archive, check=True)
        setup = self.make_setup("today", [HIGH, LOW1], plant_root=old)
        out = pathlib.Path(self.tmp.name) / "today.npz"
        env = {**os.environ, "PYTHONPATH": str(old / "app/python"), "OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}
        run = subprocess.run([sys.executable, "-c", BASELINE, str(setup), str(out)], capture_output=True, text=True, env=env)
        self.assertEqual(run.returncode, 0, run.stderr[-2000:])
        result = json.loads(run.stdout.strip().splitlines()[-1])
        self.timings["today (one-leg plant)"] = result["seconds"]
        wave = np.load(out)
        return result["q"], wave["t"], wave["v"]

    def run_step(self, setup: pathlib.Path, label: str, **kwargs) -> Harness:
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}):
            start = time.perf_counter()
            harness = Harness(setup, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=4, **kwargs)
            harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
            harness.advance(0.060)
            harness.environment("load_step", True)
            harness.advance(0.040)
            harness.wave = harness.capture()
            self.timings[label] = time.perf_counter() - start
            harness.close()
        return harness

    def test_1_the_100_ms_run_is_timed_and_one_leg_matches_today_within_the_step4_tolerances(self):
        q_today, t_today, v_today = self.today()
        new = self.run_step(self.make_setup("one-leg", [HIGH, LOW1]), "two-leg plant, load on LOW1")
        self.assertEqual([leg["active"] for leg in new.legs], [True, False], "leg 2 is not switched")
        procedure = step_procedure()
        cases_today = procedure.evaluate(q_today, t_today, v_today)
        cases_new = procedure.evaluate(new.q, new.wave["t"], new.wave["rV1Low_V"])
        for accepted, actual in zip(cases_today, cases_new):
            self.assertEqual(accepted["id"], actual["id"])
            print(f"\n  {actual['id']}: today {accepted['measured']:.6g}, two-leg plant {actual['measured']:.6g} {actual['unit']}", end="")
            self.assertAlmostEqual(actual["measured"], accepted["measured"], delta=TOLERANCES[actual["id"]], msg=actual["id"])
        self.assertEqual(len(cases_new), len(TOLERANCES))
        # Leg 2 has no load and its gates stay off: nothing flows in it.
        self.assertLess(float(np.max(np.abs(new.wave["rI2Low_A"]))), 1e-6)

    def ripple(self, phase_shift_deg: float) -> dict:
        """Two legs on one resistor, closed loop: the summed inductor ripple at the end, measured and calculated."""
        setup = self.make_setup(f"two-legs-{phase_shift_deg:g}", [HIGH, LOW1, LOW2])
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}):
            start = time.perf_counter()
            harness = Harness(setup, v_in=40.0, load_ohm=6.0, store_every=1, phase_shift_deg=phase_shift_deg)
            try:
                self.assertEqual([leg["active"] for leg in harness.legs], [True, True], "both legs switched")
                harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
                harness.advance(0.020)
                wave = harness.capture()
                if phase_shift_deg == 180:
                    self.timings["two legs, 20 ms"] = time.perf_counter() - start
                period, inductance = harness.period, harness.q["inductance_H"]
                # One PI gives both legs its duty; each leg takes it at the start of its own (shifted) period.
                self.assertEqual(harness.leg_command(1), harness.leg_command(2), "one PI, the same duty for both legs")
                duty = float(np.mean([d for _, d in wave["duty"][-10:]]))
            finally:
                harness.close()
        t = wave["t"]
        window = t >= t[-1] - 20 * period                       # the last 20 switching periods
        total = (wave["rI1Low_A"] + wave["rI2Low_A"])[window]
        v_out = float(np.mean(wave["rV1Low_V"][window]))
        cycles = np.floor((t[window] - t[window][0]) / period)
        measured = float(np.mean([np.ptp(total[cycles == k]) for k in np.unique(cycles)[1:-1]]))
        v_in = harness.q["port_high_V"]
        # The high side conducts for D T less the dead time at its turn-on (the PWM adapter's complementary pair).
        on_time = duty * period - harness.q["dead_time_s"]
        if phase_shift_deg % 360 == 180:
            # One leg on at a time (D < 0.5): the sum rises at (Vin - 2 Vout) / L while it is on.
            calculated = (v_in - 2 * v_out) * on_time / inductance
        else:
            # In phase, the two legs' ripples add.
            calculated = 2 * (v_in - v_out) * on_time / inductance
        return {"measured": measured, "calculated": calculated, "duty": duty, "v_out": v_out,
                "leg": float(np.mean([np.ptp(wave["rI1Low_A"][window][cycles == k]) for k in np.unique(cycles)[1:-1]]))}

    def test_2_two_legs_at_180_degrees_cancel_ripple_as_calculated(self):
        shifted, aligned = self.ripple(180), self.ripple(0)
        for label, r in (("180°", shifted), ("0°", aligned)):
            print(f"\n  {label}: D {r['duty']:.4f}, LOW {r['v_out']:.3f} V, one leg {r['leg']:.3f} A, "
                  f"sum {r['measured']:.3f} A measured, {r['calculated']:.3f} A calculated", end="")
            self.assertAlmostEqual(r["measured"], r["calculated"], delta=0.05 * r["calculated"], msg=label)
        self.assertLess(shifted["measured"], 0.4 * aligned["measured"], "180° cancels most of the ripple")

    def test_3_a_load_on_each_leg_drives_both_legs_each_into_its_own(self):
        # Luiz's trial: 10 ohm on LOW1, 33 ohm on LOW2. One PI, the same duty on both legs. The dead time sets them
        # apart: leg 1's current never reverses, so the low-side diode carries it in the dead time before each
        # high-side turn-on (duty D - td/T); leg 2's goes negative at its valley, so the high-side diode does
        # (duty D). LOW2 sits Vin td/T above LOW1, and leg 2's current is LOW2 over its own load.
        setup = self.make_setup("load-each-leg", [HIGH, LOW1, {"from": {"node": "board", "port": "LOW2"},
                                                               "to": {"node": "load2", "port": "in"}}])
        data = yaml.safe_load((setup / "ownstudio" / "setup.yaml").read_text())
        data["canvas"]["nodes"][2]["values"] = {"ohm": 10.0}
        data["canvas"]["nodes"].append({"id": "load2", "part": "resistor", "values": {"ohm": 33.0}})
        (setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(data, sort_keys=False))
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": CONTROL_LIBRARY}):
            harness = Harness(setup, store_every=4)
            dead_time, period, v_in = harness.dead, harness.period, harness.q["port_high_V"]
            parts = harness.model.parts
            capacitance = (float(parts["C2"].parameters["capacitance"]) + float(parts["C_elec2"].parameters["capacitance"]))
            try:
                self.assertEqual([leg["active"] for leg in harness.legs], [True, True], "both legs switched")
                harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
                harness.advance(0.015)
                wave = harness.capture()
                measured = harness.get("Measurements")
            finally:
                harness.close()
        window = wave["t"] >= wave["t"][-1] - 1e-3
        v1, v2 = float(np.mean(wave["rV1Low_V"][window])), float(np.mean(wave["rV2Low_V"][window]))
        i2 = float(np.mean(wave["rI2Low_A"][window]))
        gap = v_in * dead_time / period
        print(f"\n  a load on each leg: LOW1 {v1:.3f} V (10 ohm), LOW2 {v2:.3f} V (33 ohm), "
              f"{v2 - v1:.3f} V apart ({gap:.3f} V calculated), leg 2 {i2:.3f} A", end="")
        self.assertGreater(v1, 5.0, "the loop drives LOW1 up")
        self.assertGreater(float(np.min(wave["rI2Low_A"][window])), -5.0)
        self.assertLess(float(np.min(wave["rI2Low_A"][window])), 0.0, "leg 2's current reverses at its valley")
        self.assertGreater(float(np.min(wave["rI1Low_A"][window])), 0.0, "leg 1's never does")
        self.assertAlmostEqual(v2 - v1, gap, delta=0.1 * gap)
        # LOW2 still rises with the loop: leg 2 also charges its capacitors (ceramics and electrolytic).
        slope = float(np.polyfit(wave["t"][window], wave["rV2Low_V"][window], 1)[0])
        self.assertAlmostEqual(i2, v2 / 33.0 + capacitance * slope, delta=0.02 * i2)
        self.assertAlmostEqual(measured["rV2Low_V"], float(wave["rV2Low_V"][-1]), places=6)


if __name__ == "__main__":
    unittest.main()
