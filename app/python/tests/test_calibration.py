# SPDX-License-Identifier: LGPL-2.1
"""W6 (#92, frames 35-39, Q266, Q291): calibrate sensors, the fake-board half.

Done when (fake board): the whole procedure runs, including a refused correction (more than 25 % from the
devicetree, Core2 #44) and a failed witness check that puts the old values back. The board's interface is W9's
`Sensors/<name>/` group (decision log, note on Q296). Never a real board: the fake Twist only.
"""
import json
import pathlib
import tempfile
import unittest
from unittest import mock

import yaml

from ownstudio_lab import calibration
from ownstudio_lab.bridge import BridgeError, _StoryboardLink, Bridge
from ownstudio_lab.boards import Board
from ownstudio_lab.fakes import (FakeSensorError, FakeSensors, StoryboardHarness, TWIST_SENSORS, fake_board_target)
from ownstudio_lab.procedure import Context, power_guard
from ownstudio_lab.target import TargetError

ERROR = (1.03, -0.4)        # frame 35: V_LOW1 reads 3 % high and 0.4 V low


def bench(folder, ohm=33, volts=30, wired=True):
    """A setup whose canvas has a source on HIGH and a resistor on LOW1 (frame 35's bench)."""
    setup = pathlib.Path(folder)
    (setup / "ownstudio").mkdir(parents=True, exist_ok=True)
    nodes = [{"id": "source", "part": "dc-source", "values": {"voltage": volts, "limit": 1}},
             {"id": "board", "part": "twist"}, {"id": "resistor", "part": "resistor", "values": {"ohm": ohm}}]
    wires = [{"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}},
             {"from": {"node": "resistor", "port": "in"}, "to": {"node": "board", "port": "LOW1"}}] if wired else []
    (setup / "ownstudio" / "setup.yaml").write_text(yaml.dump({"board": "twist", "canvas": {"nodes": nodes, "wires": wires}}))
    return setup


def memory(folder, errors=None, stored=None):
    path = pathlib.Path(folder) / "sensors.json"
    path.write_text(json.dumps({"errors": errors or {"V1_LOW": list(ERROR)}, "stored": stored or {}}))
    return path


class ScriptedIO:
    """The person at the bench: types what a true meter shows (the board's reading undone), or what `meter` says."""

    def __init__(self, meter=None, keep_far=True, reads=ERROR):
        self.meter, self.keep_far, self.reads = meter, keep_far, reads     # reads: the sensor's error in use
        self.events, self.asked, self.log_lines, self.board = [], [], [], None

    def emit(self, message):
        self.events.append(message)
        if message.get("stage") == "asking":
            self.board = message["board"]

    def log(self, text):
        self.log_lines.append(text)

    def ask(self, kind, question):
        self.asked.append((kind, question))
        if kind == "confirm":
            return self.keep_far
        true = (self.board - self.reads[1]) / self.reads[0]
        return self.meter(true, len([a for a in self.asked if a[0] == "number"])) if self.meter else round(true, 3)

    def record(self, path, verdict):
        self.verdict = verdict


def run(setup, sensors_file, phase="points", allow=True, **io):
    target = fake_board_target(StoryboardHarness(high=29.9), guard=power_guard(calibration.PROCEDURE["power_on"], allow),
                               sensors=FakeSensors(sensors_file))
    script = ScriptedIO(**io)
    ctx = Context(setup, target, campaign=setup / "campaign", io=script, options={"sensor": "V1_LOW", "phase": phase})
    calibration.run(target, ctx)
    return script, target


class ThePlan(unittest.TestCase):
    def test_frame_35_points_come_from_the_canvas(self):
        with tempfile.TemporaryDirectory() as folder:
            plan = calibration.points_for(calibration._canvas(bench(folder)), "LOW1")
            self.assertEqual(plan["points"], [3, 6, 9])           # 33 Ω, 5 W assumed: 12 V at most, never 12 V itself
            self.assertEqual(plan["witness"], 7.5)
            self.assertIn("5 W resistor assumed", plan["load"])

    def test_no_bench_no_points(self):
        with tempfile.TemporaryDirectory() as folder:
            plan = calibration.points_for(calibration._canvas(bench(folder, wired=False)), "LOW1")
            self.assertIn("no DC source on HIGH", plan["reason"])

    def test_only_the_voltages_on_low_are_offered(self):
        with tempfile.TemporaryDirectory() as folder:
            rows = {r["sensor"]: r for r in calibration.plan(bench(folder))["sensors"]}
            self.assertEqual(rows["V1_LOW"]["points"], [3, 6, 9])
            self.assertIn("ammeter", rows["I1_LOW"]["meter"])
            self.assertIn("later round", rows["I1_LOW"]["reason"])
            self.assertIn("source set to each value", rows["V_HIGH"]["reason"])


class TheCorrection(unittest.TestCase):
    def test_the_fit_finds_the_sensor_as_it_is(self):
        sensors = FakeSensors(path="")
        sensors.state["errors"] = {"V1_LOW": list(ERROR)}
        gain, offset, _ = TWIST_SENSORS["V1_LOW"]
        points = [{"meter": v, "board": sensors.reading("V1_LOW", v)} for v in (3.04, 6.02, 9.05)]
        result = calibration.fit(points, gain, offset)
        true_gain, true_offset = sensors._true("V1_LOW")
        self.assertAlmostEqual(result["gain"], true_gain, places=9)
        self.assertAlmostEqual(result["offset"], true_offset, places=6)
        self.assertLess(result["worst_V"], 1e-9)
        self.assertAlmostEqual(points[0]["board"], 2.73, places=2)    # frame 37: 3.04 V on the meter, 2.73 V on the board
        self.assertIsNone(calibration.refusal(result, gain, offset))

    def test_a_point_off_the_line_is_refused(self):
        gain, offset, _ = TWIST_SENSORS["V1_LOW"]
        points = [{"meter": 3.0, "board": 3.0}, {"meter": 6.0, "board": 6.2}, {"meter": 9.0, "board": 9.0}]
        refused = calibration.refusal(calibration.fit(points, gain, offset), gain, offset)
        self.assertIn("off the line", refused)

    def test_more_than_25_percent_from_the_devicetree_is_refused(self):
        gain, offset, _ = TWIST_SENSORS["V1_LOW"]
        points = [{"meter": 1.4 * v, "board": v} for v in (3.0, 6.0, 9.0)]
        refused = calibration.refusal(calibration.fit(points, gain, offset), gain, offset)
        self.assertIn("more than 25 % from the devicetree's", refused)
        self.assertIn("Core2 #44", refused)

    def test_a_far_typed_value_is_questioned(self):
        self.assertTrue(calibration.questioned(30.4, 3.0))     # a wrong range
        self.assertFalse(calibration.questioned(3.04, 2.73))


class TheFakeBoard(unittest.TestCase):
    def test_storing_is_refused_while_the_converter_switches(self):
        sensors = FakeSensors(path="", switching=lambda: True)
        sensors.update("V1_LOW", {"wGain": 0.044, "wOffset": -90.0})
        with self.assertRaisesRegex(FakeSensorError, "converter is on"):
            sensors.store("V1_LOW")

    def test_a_stored_calibration_is_used_after_a_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            path = memory(folder)
            sensors = FakeSensors(path)
            before = sensors.reading("V1_LOW", 6.0)
            true_gain, true_offset = sensors._true("V1_LOW")
            sensors.update("V1_LOW", {"wGain": true_gain, "wOffset": true_offset, "wDate": "2026-12-09"})
            sensors.store("V1_LOW")
            node = sensors.get("V1_LOW")
            self.assertEqual(node["wGain"], true_gain)                      # read back from the memory
            self.assertEqual(node["rStatus"], "stored: in use after a restart")
            self.assertEqual(sensors.reading("V1_LOW", 6.0), before)        # not yet in use
            FakeSensors(path)                                                # another process reads the same memory
            sensors.reset()
            self.assertAlmostEqual(sensors.reading("V1_LOW", 6.0), 6.0, places=9)
            self.assertEqual(sensors.get("V1_LOW/rOrigin"), "user")
            self.assertEqual(sensors.get("V1_LOW/rDate"), "2026-12-09")
            self.assertEqual(FakeSensors(path).get("V1_LOW/rStatus"), "in use")


class TheRuns(unittest.TestCase):
    def test_points_off_the_loop_then_the_correction(self):
        with tempfile.TemporaryDirectory() as folder:
            setup, path = bench(folder), memory(folder)
            script, target = run(setup, path)
            points = [e for e in script.events if e.get("stage") == "asking"]
            self.assertEqual([p["volts"] for p in points], [3, 6, 9])
            live = [e for e in script.events if e.get("event") == "values"]
            self.assertTrue(live and all("Measurements/rV1Low_V" in e["values"] for e in live))   # the live bar keeps reading
            duties = [w[1] for w in target.link.writes if w[0] == "Converter" and "wDuty" in (w[1] or {})]
            self.assertEqual(duties[0], {"wDuty": 0.0, "Mode": calibration.OPEN_LOOP})   # open loop, from 0
            steps = [d["wDuty"] for d in duties]
            self.assertTrue(all(abs(b - a) <= calibration.RAMP_STEP + 1e-9 for a, b in zip(steps, steps[1:])))
            self.assertEqual(target.link.writes[-1], ("Converter", {"Mode": 0}))      # the power off after the last point
            result = script.events[-1]
            self.assertEqual(result["stage"], "correction")
            self.assertIsNone(result["refused"])
            true_gain, true_offset = FakeSensors(path)._true("V1_LOW")
            self.assertAlmostEqual(result["gain"] / true_gain, 1.0, places=3)
            self.assertLess(result["worst_V"], 0.01)
            self.assertEqual(script.verdict, "PASS")
            self.assertEqual(json.loads(path.read_text())["stored"], {})           # nothing stored by the run

    def test_without_the_power_token_nothing_switches_on(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(TargetError, "one-time token"):
                run(bench(folder), memory(folder), allow=False)

    def test_a_far_value_is_asked_again_when_not_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            typed = iter([30.4])
            script, _ = run(bench(folder), memory(folder), keep_far=False,
                            meter=lambda true, n: next(typed, round(true, 3)))
            kinds = [kind for kind, _ in script.asked]
            self.assertEqual(kinds[:3], ["number", "confirm", "number"])
            self.assertIn("That is far", script.asked[1][1])
            self.assertIsNone(script.events[-1]["refused"])

    def test_a_correction_more_than_25_percent_off_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            script, _ = run(bench(folder), memory(folder), meter=lambda true, n: round(1.4 * true, 3))
            self.assertIn("more than 25 %", script.events[-1]["refused"])
            self.assertEqual(script.verdict, "FAIL")

    def test_the_witness_point_after_a_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            setup, path = bench(folder), memory(folder)
            sensors = FakeSensors(path)
            gain, offset = sensors._true("V1_LOW")
            sensors.update("V1_LOW", {"wGain": gain, "wOffset": offset})
            sensors.store("V1_LOW")
            good, _ = run(setup, path, phase="witness", reads=(1.0, 0.0))     # calibrated: it reads true
            self.assertEqual(good.events[-1]["point"]["volts"], 7.5)
            self.assertTrue(good.events[-1]["ok"])
            bad, _ = run(setup, path, phase="witness", reads=(1.0, 0.0), meter=lambda true, n: round(true - 0.2, 3))
            self.assertFalse(bad.events[-1]["ok"])
            self.assertEqual(bad.verdict, "FAIL")


class TheBridge(unittest.TestCase):
    def bridge(self, path):
        board = Board("STORYBOARD", "TWIST_V1_4_2", {"1.2": "storyboard"})
        links = []

        def open_link(board):
            links.append(_StoryboardLink("h", 29.9))
            links[-1].sensors = FakeSensors(path, switching=lambda: bool(links[-1].groups["Converter"]["Mode"]))
            return "storyboard", links[-1]
        bridge = Bridge(find=lambda: [board], open_link=open_link, sleep=lambda s: None)
        bridge.connect("STORYBOARD")
        return bridge, links

    def test_store_with_the_power_off_read_back_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            setup, path = bench(folder), memory(folder)
            bridge, links = self.bridge(path)
            plan = bridge.calibration_plan(str(setup))
            row = next(r for r in plan["sensors"] if r["sensor"] == "V1_LOW")
            self.assertEqual(row["board"]["rOrigin"], "devicetree")
            gain, offset = FakeSensors(path)._true("V1_LOW")
            bridge.update("Converter", {"Mode": 1})
            with self.assertRaisesRegex(BridgeError, "converter is on"):
                bridge.sensor_store("V1_LOW", gain, offset)
            bridge.update("Converter", {"Mode": 0})
            with self.assertRaisesRegex(BridgeError, "25 %"):
                bridge.sensor_store("V1_LOW", gain * 1.4, offset)
            node = bridge.sensor_store("V1_LOW", gain, offset, "2026-12-09")
            self.assertEqual((node["wGain"], node["rGain"]), (gain, TWIST_SENSORS["V1_LOW"][0]))
            sensors = bridge.board_restart()
            self.assertEqual(len(links), 2)                                  # linked again after the restart
            self.assertEqual((sensors["V1_LOW"]["rGain"], sensors["V1_LOW"]["rOrigin"]), (gain, "user"))
            self.assertAlmostEqual(bridge.get("Measurements/rV1Low_V"), 0.0, places=9)
            # a failed witness check: the board had none, so the stored one is erased
            node = bridge.sensor_restore("V1_LOW", row["board"])
            self.assertEqual(node["rStatus"], "erased: the devicetree's in use after a restart")
            sensors = bridge.board_restart()
            self.assertEqual((sensors["V1_LOW"]["rGain"], sensors["V1_LOW"]["rOrigin"]),
                             (TWIST_SENSORS["V1_LOW"][0], "devicetree"))
            # a board that had one gets it stored again
            bridge.sensor_store("V1_LOW", gain, offset, "2026-12-08")
            before = bridge.board_restart()["V1_LOW"]
            bridge.sensor_store("V1_LOW", gain * 1.01, offset)
            bridge.sensor_restore("V1_LOW", before)
            after = bridge.board_restart()["V1_LOW"]
            self.assertEqual((after["rGain"], after["rDate"]), (gain, "2026-12-08"))

    def test_a_firmware_without_the_sensors_group_says_so(self):
        with tempfile.TemporaryDirectory() as folder:
            board = Board("B", "TWIST_V1_4_2", {"1.2": "b"})

            class Old(_StoryboardLink):
                def get(self, path, timeout=None):
                    if path.startswith("Sensors"):
                        from ownstudio_lab.thingset import ThingSetError
                        raise ThingSetError(0xA4, "Invalid endpoint")
                    return super().get(path, timeout)
            bridge = Bridge(find=lambda: [board], open_link=lambda b: ("p", Old("h", 29.9)))
            bridge.connect("B")
            self.assertIn("does not publish its calibration", bridge.calibration_plan(str(bench(folder)))["problem"])


if __name__ == "__main__":
    unittest.main()


class TheRunner(unittest.TestCase):
    def test_the_runner_knows_the_calibration_by_name(self):
        """procedure.py calibrate-sensors --option sensor=V1_LOW --option phase=points: without a power token it
        refuses to switch on, on the fake Twist (OWNSTUDIO_STORYBOARD_BOARD)."""
        import io
        import os
        from unittest import mock
        from ownstudio_lab import procedure
        with tempfile.TemporaryDirectory() as folder:
            setup, path = bench(folder), memory(folder)
            out = io.StringIO()
            real = procedure.JsonIO
            with mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_BOARD": "1", "OWNSTUDIO_STORYBOARD_SENSORS": str(path)}), \
                    mock.patch.object(procedure, "JsonIO", lambda: real(out=out, inp=io.StringIO(""))):
                status = procedure.main([str(setup), "calibrate-sensors", "--target", "board", "--json",
                                         "--option", "sensor=V1_LOW", "--option", "phase=points",
                                         "--campaign", str(setup / "campaign")])
            events = [json.loads(line) for line in out.getvalue().splitlines()]
            self.assertEqual(status, 2)
            self.assertIn("one-time power token", events[-1]["error"])
            self.assertEqual(json.loads(path.read_text())["stored"], {})


# W9: the buck example's sensors_objects.cpp (examples, ownstudio/buck-extras) publishes what the fake Twist does,
# so what OwnStudio is tested against on the fake is what the board answers.
import os as _os
import pathlib as _pathlib
import re as _re

_EXAMPLES = _pathlib.Path(_os.environ.get("OWNSTUDIO_EXAMPLES") or _pathlib.Path.home() / "code" / "examples")
_SENSORS_CPP = _EXAMPLES / "TWIST" / "DC_DC" / "buck_voltage_mode" / "sensors_objects.cpp"


@unittest.skipUnless(_SENSORS_CPP.is_file(), f"the buck example's sensors_objects.cpp is not at {_SENSORS_CPP}")
class SensorsFirmwareNamesTest(unittest.TestCase):
    def setUp(self):
        self.text = _SENSORS_CPP.read_text()
        start = self.text.index("#define SENSOR_GROUP")
        self.group = self.text[start:self.text.index("SENSOR_GROUP(0,")]

    def test_every_sensor_the_fake_has(self):
        from ownstudio_lab.fakes import TWIST_SENSORS
        names = _re.findall(r'^SENSOR_GROUP\(\d+, "(\w+)"\)', self.text, _re.M)
        self.assertEqual(sorted(names), sorted(TWIST_SENSORS))

    def test_the_items_of_the_fake_node(self):
        from ownstudio_lab.fakes import FakeSensors
        items = set(_re.findall(r'THINGSET_ADD_ITEM_\w+\([^"]*"(\w+)"', self.group))
        self.assertEqual(items, set(FakeSensors(path="").node("V1_LOW")))

    def test_the_functions_and_the_open_loop(self):
        fns = set(_re.findall(r'THINGSET_ADD_FN_\w+\([^"]*"(\w+)"', self.group))
        self.assertEqual(fns, {"xStore", "xForget"})
        self.assertRegex(self.text, r'THINGSET_ADD_ITEM_FLOAT\(ID_CONVERTER, \w+, "wDuty"')
        self.assertRegex(self.text, r'THINGSET_ADD_FN_VOID\(ID_DEVICE, \w+, "xReset"')


class Settling(unittest.TestCase):
    """W10's bench session (2026-12-14): the real V_LOW1 at duty 0.083 never stayed within 0.01 V for 2 s (its
    reading moves by a few hundredths at each read), so point 1 never came. Steady now means its average stops
    moving, and the board's value is that average."""

    class Target:
        def __init__(self, values):
            self.values, self.t = values, 0.0

        def now(self):
            return self.t

        def wait(self, seconds):
            self.t += seconds

        def get(self, group):
            return {"rV1Low_V": self.values(self.t)}

    def steady(self, values):
        from ownstudio_lab import calibration
        ctx = mock.Mock(watch=[], io=mock.Mock(spec=[]))
        return calibration._steady(self.Target(values), "Measurements/rV1Low_V", ctx, 1)

    def test_a_noisy_steady_reading_settles_to_its_average(self):
        import math
        noise = lambda t: 2.46 + 0.06 * math.sin(t * 37.0) + 0.03 * math.sin(t * 91.0)   # ±0.09 V, as on the bench
        self.assertAlmostEqual(self.steady(noise), 2.46, delta=0.02)

    def test_a_drifting_reading_does_not(self):
        from ownstudio_lab.calibration import CalibrationError
        with self.assertRaisesRegex(CalibrationError, "did not settle"):
            self.steady(lambda t: 2.0 + 0.05 * t)      # 0.05 V/s: still charging


class SpanAndTolerance(unittest.TestCase):
    """W10's bench session (2026-12-14): V_LOW1 moves 0.045 V per ADC count; points over about 50 counts gave gains
    0.04445, 0.04467 and 0.04702 from one run to the next (11.68 V on the meter where the board read 11.98 V)."""

    BENCH = [{"volts": 2.0, "duty": 0.083, "meter": 2.01, "board": 2.0432},      # run 3, read with 0.044665, -89.3652
             {"volts": 3.5, "duty": 0.146, "meter": 2.925, "board": 2.8463},
             {"volts": 5.0, "duty": 0.208, "meter": 4.27, "board": 4.18}]

    def test_a_narrow_span_corrects_the_offset_only(self):
        c = calibration.fit(self.BENCH, 0.044665, -89.3652)
        self.assertTrue(c["offset_only"])
        self.assertLess(c["span_counts"], calibration.MIN_SPAN_COUNTS)
        self.assertEqual(c["gain"], 0.044665)
        raws = [(p["board"] + 89.3652) / 0.044665 for p in self.BENCH]
        expected = sum(p["meter"] - 0.044665 * r for p, r in zip(self.BENCH, raws)) / 3
        self.assertAlmostEqual(c["offset"], expected, places=6)

    def test_a_wide_span_fits_gain_and_offset(self):
        gain, offset = 0.0445, -91.0
        points = [{"volts": v, "duty": 0, "meter": v, "board": (v - 0.9 + 0.0) * 1.0} for v in (4.3, 8.5, 12.4)]
        c = calibration.fit(points, gain, offset)
        self.assertFalse(c["offset_only"])
        self.assertGreater(c["span_counts"], calibration.MIN_SPAN_COUNTS)

    def test_the_line_tolerance_is_two_counts_of_the_sensor(self):
        self.assertAlmostEqual(calibration.tolerance_V(0.045), 0.09)
        self.assertEqual(calibration.tolerance_V(0.001), calibration.LINE_TOLERANCE_V)   # never under 0.05 V
        within = {"worst_V": 0.07, "gain": 0.045, "offset": -92.0, "tolerance_V": 0.09}
        self.assertIsNone(calibration.refusal(within, 0.045, -92.203))
        beyond = dict(within, worst_V=0.12)
        self.assertIn("0.12 V off the line", calibration.refusal(beyond, 0.045, -92.203))
        self.assertTrue(calibration.witness_ok(3.369, 3.30, 0.09))
        self.assertFalse(calibration.witness_ok(3.369, 3.25, 0.09))


class SoftStart(unittest.TestCase):
    """W6 at the bench (2026-12-14): the witness point restarted the board, then set duty 0.5 at once on an empty
    capacitor; the inrush crossed Core's 7 A comparator, the fault latched, and the board read 0.18 V for 12 V.
    The duty now ramps, and an output that never came is said, not taken as a sensor error."""

    class Target(Settling.Target):
        def __init__(self, values=lambda t: 0.0, mode=0, duty=0.0):
            super().__init__(values)
            self.mode, self.duty, self.sent = mode, duty, []

        def get(self, group):
            if group == "Converter":
                return {"Mode": self.mode, "wDuty": self.duty}
            return {"rV1Low_V": self.values(self.t)}

        def update(self, group, values):
            self.sent.append(dict(values))
            self.mode = int(values.get("Mode", self.mode))
            self.duty = float(values.get("wDuty", self.duty))

    def test_from_off_the_duty_starts_at_zero_and_ramps(self):
        from ownstudio_lab import calibration
        target = self.Target()
        calibration._ramp(target, 0.5)
        self.assertEqual(target.sent[0], {"wDuty": 0.0, "Mode": calibration.OPEN_LOOP})
        duties = [s["wDuty"] for s in target.sent]
        self.assertEqual(duties[-1], 0.5)
        self.assertTrue(all(abs(b - a) <= calibration.RAMP_STEP + 1e-9 for a, b in zip(duties, duties[1:])))
        self.assertGreaterEqual(target.t, 0.5 / calibration.RAMP_STEP * calibration.RAMP_PERIOD_S - 1e-9)

    def test_between_points_it_ramps_from_the_duty_it_has(self):
        from ownstudio_lab import calibration
        target = self.Target(mode=calibration.OPEN_LOOP, duty=0.2)
        calibration._ramp(target, 0.3)
        duties = [s["wDuty"] for s in target.sent]
        self.assertAlmostEqual(duties[0], 0.22)
        self.assertEqual(duties[-1], 0.3)
        self.assertNotIn("Mode", target.sent[0])

    def test_an_output_that_never_came_is_said(self):
        from ownstudio_lab import calibration
        ctx = mock.Mock(watch=[], io=mock.Mock(spec=[]))
        with self.assertRaisesRegex(calibration.CalibrationError, "(?s)did not switch.*safety"):
            calibration._measure(self.Target(lambda t: 0.18), ctx, "Measurements/rV1Low_V", "LOW1", 12.0, 24.0, 1, 1)
