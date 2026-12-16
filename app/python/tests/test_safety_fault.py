# SPDX-License-Identifier: LGPL-2.1
"""W16 (#118): Core's latched safety fault, as its ThingSet group Safety publishes it (Core-staging#190).

The fake Twist latches, describes and clears a fault in Core's own words; the bridge reads it at every look and
clears it with the PWM off; a run is refused while a fault is latched, and a run stopped by a trip says so.
Never powers a real board: the board here is the fake one, a simulator behind a ThingSet link.
"""
import json
import os
import pathlib
import tempfile
import unittest
from unittest import mock

from ownstudio_lab import bridge as bridge_module
from ownstudio_lab import capture
from ownstudio_lab import procedure as proc
from ownstudio_lab.boards import Board
from ownstudio_lab.fakes import FakeSafety, fake_board_target
from test_sequence import FakeIO, Harness, Setup

CORE_TRIP = "hardware trip: I1_LOW high limit (COMP3->FLT1); clear: PWM off, clearFault()"


class _Latch(unittest.TestCase):
    """A file standing for the board's latch, as the window tests use it (OWNSTUDIO_STORYBOARD_SAFETY)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.file = pathlib.Path(self.tmp.name) / "safety.json"
        env = mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_SAFETY": str(self.file)})
        env.start()
        self.addCleanup(env.stop)

    def latch(self, **state):
        self.file.write_text(json.dumps(state))


class CoresWords(_Latch):
    def test_no_file_no_fault(self):
        self.assertEqual(FakeSafety(path="").group(), {"rFault": "no fault", "rClearRefusedUntilReboot": False, "rClearResult": ""})

    def test_a_latched_trip_reads_as_core_says_it(self):
        self.latch(fault="I1_LOW")
        self.assertEqual(FakeSafety().get("rFault"), CORE_TRIP)

    def test_clear_gives_cores_four_answers(self):
        on = [True]
        safety = FakeSafety(switching=lambda: on[0])
        self.latch(fault="I1_LOW", cause=True)
        self.assertEqual(safety.clear(), -1)
        self.assertEqual(safety.result, "refused: a PWM output is still enabled; turn the PWM off, then clear")
        on[0] = False
        self.assertEqual(safety.clear(), -1)
        self.assertEqual(safety.result, f"refused: the cause is still there ({CORE_TRIP}); bring it back inside its limit, then clear")
        self.latch(fault="I1_LOW", reboot=True)
        self.assertEqual(safety.clear(), -2)
        self.assertTrue(safety.group()["rClearRefusedUntilReboot"])
        self.assertIn("refused until a reboot (hardware trip: I1_LOW high limit (COMP3->FLT1); repeat fault after a clear: "
                      "reboot required): reset or power-cycle the board", safety.result)
        safety.reset()          # the reboot: the fault stays latched (backup registers), the clear becomes possible
        self.assertEqual(safety.get("rFault"), CORE_TRIP)
        self.assertEqual(safety.clear(), 0)
        self.assertEqual((safety.result, safety.get("rFault")), ("cleared", "no fault"))
        self.assertEqual(json.loads(self.file.read_text()), {})
        self.assertEqual((safety.clear(), safety.result), (0, "no fault to clear"))


class TheBridge(_Latch):
    def bridge(self):
        link = bridge_module._StoryboardLink("hash", 29.9)
        board = Board("STORYBOARD", "TWIST_V1_4_2", {"1.2": "storyboard"})
        b = bridge_module.Bridge(find=lambda: [board], open_link=lambda _: ("storyboard", link), emit=lambda _: None)
        b.connect("STORYBOARD")
        self.addCleanup(b.disconnect)
        return b, link

    def test_the_link_and_every_status_read_the_fault(self):
        b, _ = self.bridge()
        self.assertEqual(b.linked["safety"], {"fault": "no fault", "reboot": False})
        self.latch(fault="I1_LOW")
        self.assertEqual(b.status()["link"]["safety"], {"fault": CORE_TRIP, "reboot": False})

    def test_clear_switches_the_pwm_off_first(self):
        b, link = self.bridge()
        self.latch(fault="I1_LOW")
        link.groups["Converter"]["Mode"] = 1
        answer = b.safety_clear()
        self.assertEqual(link.groups["Converter"]["Mode"], 0)
        self.assertEqual(answer, {"code": 0, "result": "cleared", "safety": {"fault": "no fault", "reboot": False}})

    def test_a_firmware_without_the_safety_group(self):
        b, link = self.bridge()
        link.get = lambda path, timeout=None: (_ for _ in ()).throw(KeyError(path)) if path.startswith("Safety") else {}
        self.assertIsNone(b.status()["link"]["safety"])
        with self.assertRaisesRegex(bridge_module.BridgeError, "does not publish Core's Safety group"):
            b.safety_clear()


class TheRun(Setup):
    def setUp(self):
        super().setUp()
        self.file = self.m / "safety.json"
        env = mock.patch.dict(os.environ, {"OWNSTUDIO_STORYBOARD_SAFETY": str(self.file)})
        env.start()
        self.addCleanup(env.stop)

    def run_capture(self):
        io = FakeIO()
        io.faults = []
        io.fault = io.faults.append
        target = fake_board_target(Harness())
        return io, target, lambda: proc.run_procedure(self.m, pathlib.Path(capture.__file__), "board", io, allow_power=True, target=target)

    def test_a_latched_fault_refuses_the_run_before_power(self):
        self.file.write_text(json.dumps({"fault": "I1_LOW"}))
        io, target, run = self.run_capture()
        with self.assertRaises(proc.ProcedureError) as refused:
            run()
        self.assertIn(CORE_TRIP, str(refused.exception))
        self.assertIn("press Clear", str(refused.exception))
        self.assertNotIn(("Converter", {"Mode": 1}), target.link.writes)
        self.assertEqual(io.records, [])

    def test_a_trip_during_the_run_is_its_result(self):
        self.file.write_text(json.dumps({"trips": {"I1_LOW": 1.0}}))
        io, target, run = self.run_capture()
        try:
            status = run()
        except proc.ProcedureError as err:
            self.assertIn("stopped by the board", str(err))
            status = None
        self.assertIn(status, (1, None))
        self.assertEqual(io.faults, [CORE_TRIP])
        self.assertEqual(json.loads(self.file.read_text())["fault"], "I1_LOW")

    def test_no_fault_runs_as_before(self):
        io, _, run = self.run_capture()
        self.assertEqual(run(), 0)
        self.assertEqual(io.faults, [])


if __name__ == "__main__":
    unittest.main()
