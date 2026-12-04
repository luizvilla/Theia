# SPDX-License-Identifier: LGPL-2.1
"""U13: a board-copied Pulsim project runs the setup's native control C-Block."""
import importlib.util
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest import mock

import yaml

from ownstudio_lab.gui import backend
from ownstudio_lab.simulation import Harness, SimulationError, load_project, project_values, sync_plant_values
from ownstudio_lab.target import load_harness


RUNTIME = importlib.util.find_spec("pulsim") and importlib.util.find_spec("pulsimgui")


@unittest.skipUnless(RUNTIME, "pulsim and pulsimgui are installed by the OwnStudio bundle")
class NativePlant(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = pathlib.Path(self.tmp.name)
        plant = self.setup / "ownstudio" / "plant"
        source = self.setup / "src"
        plant.mkdir(parents=True)
        source.mkdir()
        root = pathlib.Path(__file__).resolve().parents[3]
        shutil.copy2(root / "boards/twist/plant/twist_buck.pulsim", plant)
        shutil.copy2(root / "boards/twist/plant/control_block.cpp", plant)
        shutil.copytree(root / "boards/twist/plant/shim", plant / "shim")
        setup = {
            "name": "native simulation", "board": "twist",
            "plant": {"file": "ownstudio/plant/twist_buck.pulsim",
                      "wrapper": "ownstudio/plant/control_block.cpp", "control_source": "src/control.cpp",
                      "host_include_dirs": ["ownstudio/plant/shim"]},
            "canvas": {
                "nodes": [
                    {"id": "source", "part": "dc-source", "values": {"voltage": 36.0}},
                    {"id": "board", "part": "twist", "values": {"inductance_H": 44e-6}},
                    {"id": "load", "part": "resistor", "values": {"ohm": 12.0}},
                ],
                "wires": [
                    {"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}},
                    {"from": {"node": "board", "port": "LOW1"}, "to": {"node": "load", "port": "in"}},
                ],
            },
        }
        (self.setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(setup, sort_keys=False))
        (source / "control.h").write_text(textwrap.dedent("""
            #pragma once
            struct Measurements { float v1_low, i1_low, v2_low, i2_low, v_high, i_high; };
            void control_init(float period_s);
            float control_step(float reference, const Measurements &m);
            """))
        # V9: setup_routine() says how to simulate: both legs in buck, the control every 100 µs.
        (source / "main.cpp").write_text(textwrap.dedent("""
            #include "TaskAPI.h"
            void loop_critical_task() {}
            void setup_routine()
            {
                shield.power.initBuck(ALL);
                task.createCritical(loop_critical_task, 100);
            }
            """))
        (source / "control.cpp").write_text(textwrap.dedent("""
            #include "control.h"
            void control_init(float) {}
            float control_step(float reference, const Measurements &) { return reference / 36.0F + 0.00123F; }
            """))

    def tearDown(self):
        self.tmp.cleanup()

    def test_canvas_values_are_applied_by_component_name(self):
        project, _, _, values = load_project(self.setup)
        parts = {part.name: part for part in project.get_active_circuit().components.values()}
        self.assertEqual(values, {"Vin": 36.0, "Rload": 12.0, "L": 44e-6, "C": 14.1e-6})
        self.assertEqual(parts["Vin"].parameters["waveform"]["value"], 36.0)
        self.assertEqual(parts["Rload"].parameters["resistance"], 12.0)
        # F2: the file on disk says what was simulated.
        from pulsimgui.models.project import Project
        self.assertEqual(project_values(Project.load(self.setup / "ownstudio/plant/twist_buck.pulsim")), values)

    def test_a_canvas_without_source_and_load_is_not_simulated(self):
        # F3 (Q173b): no silent fallback to the plant's 40 V and 6 ohm.
        setup = yaml.safe_load((self.setup / "ownstudio" / "setup.yaml").read_text())
        setup["canvas"]["wires"] = []
        (self.setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(setup, sort_keys=False))
        with self.assertRaisesRegex(SimulationError, "Add a source on HIGH and a load on LOW1 to simulate."):
            load_project(self.setup)
        # PulsimGui still opens it to edit (Q174); its Run refuses with the same sentence.
        project, _, _, values = load_project(self.setup, to_simulate=False)
        self.assertEqual(values["L"], 44e-6)
        from pulsimgui.services.simulation_service import SimulationService, SimulationSettings

        class Callbacks:
            check_cancelled = staticmethod(lambda: False)
            wait_if_paused = staticmethod(lambda: None)
            data_point = staticmethod(lambda _time, _values: None)
            progress = staticmethod(lambda _value, _message: None)

        _, implementation = backend(self.setup)
        result = implementation().run_transient(SimulationService().convert_gui_circuit(project),
                                                SimulationSettings(t_stop=0.0005, t_step=1e-7, output_points=10), Callbacks())
        self.assertEqual(result.error_message, "Add a source on HIGH and a load on LOW1 to simulate.")

    def test_saved_named_values_sync_back_to_the_canvas(self):
        from pulsimgui.models.project import Project

        plant = self.setup / "ownstudio" / "plant" / "twist_buck.pulsim"
        project = Project.load(plant)
        parts = {part.name: part for part in project.get_active_circuit().components.values()}
        parts["Vin"].parameters["waveform"]["value"] = 31.0
        parts["Rload"].parameters["resistance"] = 27.0
        parts["L"].parameters["inductance"] = 55e-6
        parts["C"].parameters["capacitance"] = 22e-6
        project.save()

        result = sync_plant_values(self.setup)
        setup = yaml.safe_load((self.setup / "ownstudio" / "setup.yaml").read_text())
        nodes = {node["id"]: node for node in setup["canvas"]["nodes"]}
        self.assertEqual(result["changed"], {"Vin": 31.0, "Rload": 27.0, "L": 55e-6, "C": 22e-6})
        self.assertEqual(nodes["source"]["values"]["voltage"], 31.0)
        self.assertEqual(nodes["load"]["values"]["ohm"], 27.0)
        self.assertEqual(nodes["board"]["values"]["inductance_H"], 55e-6)
        self.assertEqual(nodes["board"]["values"]["capacitance_F"], 22e-6)

    def test_a_save_that_changes_only_rload_is_one_change_when_the_twist_keeps_its_defaults(self):
        # F14: the trial's setup has no L or C on the Twist (the canvas shows the defaults). A PulsimGui
        # save of Rload alone named "Rload, L, C" and wrote the defaults in as if they had changed.
        from pulsimgui.models.project import Project
        from ownstudio_lab.plant_values import write_plant

        setup_file = self.setup / "ownstudio" / "setup.yaml"
        setup = yaml.safe_load(setup_file.read_text())
        board = next(node for node in setup["canvas"]["nodes"] if node["id"] == "board")
        board.pop("values", None)
        setup_file.write_text(yaml.safe_dump(setup, sort_keys=False))
        write_plant(self.setup)
        for args in (["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "canvas"]):
            subprocess.run(["git", "-C", str(self.setup), *args], check=True)
        plant = self.setup / "ownstudio" / "plant" / "twist_buck.pulsim"
        project = Project.load(plant)
        parts = {part.name: part for part in project.get_active_circuit().components.values()}
        parts["Rload"].parameters["resistance"] = 22.0
        project.save()

        result = sync_plant_values(self.setup)
        board = next(node for node in yaml.safe_load(setup_file.read_text())["canvas"]["nodes"] if node["id"] == "board")
        self.assertEqual(result["changed"], {"Rload": 22.0})
        self.assertNotIn("values", board)

    def test_a_simulated_run_reports_its_progress_and_can_be_cancelled(self):
        # F4 (Q175): simulated time over the total the procedure expects, with the time left.
        from ownstudio_lab import procedure
        from ownstudio_lab.simulation import SimulationCancelled
        from ownstudio_lab.target import SimTarget

        class IO:
            events = []
            log = staticmethod(lambda _text: None)
            progress = staticmethod(lambda message: IO.events.append(message))

        target = SimTarget(Harness(self.setup, store_every=40))
        ctx = procedure.Context(self.setup, target, io=IO())
        target.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
        with mock.patch.object(procedure, "PROGRESS_INTERVAL_S", 0.0):
            ctx.expect(0.006)
            target.wait(0.006)
        fractions = [e["fraction"] for e in IO.events]
        self.assertGreaterEqual(len(fractions), 3)
        self.assertEqual(fractions, sorted(fractions))
        self.assertGreater(fractions[-1], 0.6)
        self.assertTrue(all(e["total_s"] == 0.006 for e in IO.events))
        self.assertIsNotNone(IO.events[-1]["left_s"])
        target.harness.is_cancelled = lambda: True
        with self.assertRaises(SimulationCancelled):
            target.wait(0.004)
        target.close()

    def test_pulsimgui_backend_uses_the_same_native_harness(self):
        from pulsimgui.services.simulation_service import SimulationService, SimulationSettings

        project, _, _, _ = load_project(self.setup)
        service = SimulationService()
        data = service.convert_gui_circuit(project)
        settings = SimulationSettings(t_stop=0.008, t_step=project.simulation_settings.dt, output_points=500)
        progress = []

        class Callbacks:
            check_cancelled = staticmethod(lambda: False)
            wait_if_paused = staticmethod(lambda: None)
            data_point = staticmethod(lambda _time, _values: None)
            progress = staticmethod(lambda value, _message: progress.append(value))

        info, implementation = backend(self.setup)
        result = implementation().run_transient(data, settings, Callbacks())
        self.assertEqual(info.identifier, "ownstudio-runner")
        self.assertFalse(result.error_message)
        self.assertTrue(result.statistics["ownstudio_runner"])
        self.assertTrue(result.statistics["native_cblock"])
        self.assertIn("rV1Low_V", result.signals)
        self.assertEqual(len(result.time), len(result.signals["rV1Low_V"]))
        self.assertEqual(progress[-1], 100)
        # F4: the bar moves while it simulates, not only at the start and the end.
        self.assertTrue(any(10 < value < 100 for value in progress), progress)

    def test_headless_pulsimgui_run_action_uses_ownstudio_backend(self):
        env = dict(os.environ, QT_QPA_PLATFORM="offscreen")
        result = subprocess.run(
            [sys.executable, "-m", "ownstudio_lab.gui", "open", str(self.setup), "--check-run"],
            capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("GUI Run executed the OwnStudio runner", result.stdout)

    def test_a_records_l_and_c_reach_the_plant(self):
        # V3: a board run's twin is simulated at the L and C its record names, what-if or not.
        harness = Harness(self.setup, inductance_H=83.1e-6, capacitance_F=22e-6, store_every=40)
        try:
            self.assertEqual((harness.q["inductance_H"], harness.q["ceramic_capacitance_F"]), (83.1e-6, 22e-6))
            parts = harness.model.parts
            self.assertEqual((parts["L"].parameters["inductance"], parts["C"].parameters["capacitance"]), (83.1e-6, 22e-6))
        finally:
            harness.close()

    def test_native_block_drives_the_plant_and_exact_edges_are_not_quantized(self):
        harness = Harness(self.setup, store_every=40)
        try:
            harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
            harness.advance(0.001)
            wave = harness.capture()
            self.assertGreater(harness.block.n_fires, 5)
            self.assertGreater(wave["rV1Low_V"][-1], 0.0)
            self.assertTrue(harness.identity()["native_cblock"])
            if harness.exact_edges:
                dt = harness.q["step_s"]
                off_grid = [edge for edge in harness.edge_times if abs(edge / dt - round(edge / dt)) > 1e-5]
                self.assertTrue(off_grid, "the C-Block duty edge was rounded to the fixed-step grid")
        finally:
            harness.close()

    @unittest.skipUnless(os.environ.get("OWNSTUDIO_STEP4_MISSION"),
                         "set OWNSTUDIO_STEP4_MISSION to compare against the accepted step-4 harness")
    def test_step_response_matches_the_step4_harness(self):
        baseline = pathlib.Path(os.environ["OWNSTUDIO_STEP4_MISSION"])
        shutil.copy2(baseline / "firmware" / "control.cpp", self.setup / "src")
        shutil.copy2(baseline / "firmware" / "control.h", self.setup / "src")
        control_library = os.environ.get("OWNSTUDIO_CONTROL_LIBRARY")
        if not control_library:
            self.skipTest("set OWNSTUDIO_CONTROL_LIBRARY to the pinned control_library checkout")
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": control_library}):
            old = load_harness(baseline, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=4)
            new = Harness(self.setup, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=4)
            try:
                for harness in (old, new):
                    harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
                    harness.advance(0.060)
                    harness.environment("load_step", True)
                    harness.advance(0.040)
                    harness.update("Converter", {"Mode": 0})
                old_wave, new_wave = old.capture(), new.capture()
                procedure_path = baseline / "tests" / "procedures" / "step_response.py"
                spec = importlib.util.spec_from_file_location("step4_response", procedure_path)
                procedure = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(procedure)
                old_cases = procedure.evaluate(old.q, old_wave["t"], old_wave["rV1Low_V"])
                new_cases = procedure.evaluate(new.q, new_wave["t"], new_wave["rV1Low_V"])
                tolerances = {"BUCK-STEP-01a": 0.05, "BUCK-STEP-01b": 0.10,
                              "BUCK-STEP-01c": 0.25, "BUCK-STEP-01d": 15.0}
                for accepted, actual in zip(old_cases, new_cases):
                    self.assertEqual(accepted["id"], actual["id"])
                    print(f"\n  {actual['id']}: step 4 {accepted['measured']:.6g}, "
                          f"C-Block {actual['measured']:.6g} {actual['unit']}", end="")
                    self.assertAlmostEqual(actual["measured"], accepted["measured"],
                                           delta=tolerances[actual["id"]], msg=actual["id"])
                self.assertTrue(new.exact_edges)
            finally:
                new.close()


    # V7 (ADR 0018, Q274): control_step takes a reference per leg and returns a duty per leg. The buck example
    # changed to it; the board's C-Block wrapper accepts both shapes, and a setup made before keeps its own
    # wrapper and its old control_step.
    BEFORE_V7 = "001505c"       # the examples' commit before the buck example changed shape (ownstudio/buck-extras)

    def _example(self, revision=None):
        examples = pathlib.Path(os.environ.get("OWNSTUDIO_EXAMPLES", pathlib.Path.home() / "code" / "examples"))
        files = {}
        for name in ("control.h", "control.cpp"):
            path = f"TWIST/DC_DC/buck_voltage_mode/{name}"
            if revision:
                files[name] = subprocess.run(["git", "-C", str(examples), "show", f"{revision}:{path}"],
                                             capture_output=True, text=True, check=True).stdout
            else:
                files[name] = (examples / path).read_text()
        return files

    def _step(self, files, wrapper=None):
        for name, text in files.items():
            (self.setup / "src" / name).write_text(text)
        if wrapper is not None:
            (self.setup / "ownstudio" / "plant" / "control_block.cpp").write_text(wrapper)
        harness = Harness(self.setup, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=8,
                          build_dir=tempfile.mkdtemp(dir=self.tmp.name))
        try:
            harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
            harness.advance(0.012)
            harness.environment("load_step", True)
            harness.advance(0.006)
            wave = harness.capture()
            return [float(v) for v in wave["rV1Low_V"]], harness.block.n_fires
        finally:
            harness.close()

    def test_v7_both_control_step_shapes_simulate_the_same_step(self):
        examples = pathlib.Path(os.environ.get("OWNSTUDIO_EXAMPLES", pathlib.Path.home() / "code" / "examples"))
        control_library = os.environ.get("OWNSTUDIO_CONTROL_LIBRARY")
        if not (examples / "TWIST").is_dir() or not control_library:
            if os.environ.get("OWNSTUDIO_REQUIRE_EXAMPLES"):
                self.fail(f"needs the examples ({examples}) and OWNSTUDIO_CONTROL_LIBRARY")
            self.skipTest("set OWNSTUDIO_CONTROL_LIBRARY and have the OwnTech examples to compare the shapes")
        new, old = self._example(), self._example(self.BEFORE_V7)
        self.assertIn("Duties control_step(const References &r, const Measurements &m);", new["control.h"])
        self.assertIn("float control_step(float reference, const Measurements &m);", old["control.h"])
        root = pathlib.Path(__file__).resolve().parents[3]
        wrapper_before = subprocess.run(["git", "-C", str(root), "show", "d5576c3:boards/twist/plant/control_block.cpp"],
                                        capture_output=True, text=True, check=True).stdout
        self.assertNotIn("References", wrapper_before)
        with mock.patch.dict(os.environ, {"OWNSTUDIO_CONTROL_LIBRARY": control_library}):
            runs = {
                "new shape, board's wrapper": self._step(new),
                "old shape, board's wrapper": self._step(old),
                "a setup made before: old shape, its own old wrapper": self._step(old, wrapper_before),
            }
        reference, fires = runs["new shape, board's wrapper"]
        self.assertGreater(fires, 150)
        # The example's PI is slow on purpose (the mission's exercise): 12 ms in, LOW1 is on its way to 12 V.
        self.assertGreater(max(reference), 8.0, "the loop drives LOW1 up towards 12 V")
        for label, (wave, n) in runs.items():
            self.assertEqual(n, fires, label)
            self.assertEqual(len(wave), len(reference), label)
            worst = max(abs(a - b) for a, b in zip(wave, reference))
            print(f"\n  {label}: {len(wave)} samples, largest difference {worst:.3g} V", end="")
            self.assertLess(worst, 1e-6, label)


if __name__ == "__main__":
    unittest.main()
