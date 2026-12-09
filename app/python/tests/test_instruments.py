# SPDX-License-Identifier: LGPL-2.1
"""W5 (#91): instruments on the canvas and their drivers.

Done when: a fake SCPI load is driven by a sequence; without a driver the same sequence asks and
waits. Never powers a real board: the board is the fake one, the load a fake SCPI instrument.
"""
import pathlib
import subprocess
import tempfile
import textwrap
import threading
import time
import unittest
from unittest import mock

import yaml

from ownstudio_lab import instruments as bench
from ownstudio_lab import procedure as proc
from ownstudio_lab.fake_instruments import FakeScpi
from ownstudio_lab.fakes import StoryboardHarness, fake_board_target

HERE = pathlib.Path(__file__).resolve().parent
BOARDS = HERE.parents[2] / "boards"

LOAD_STEPS = '''
from ownstudio_lab.sequence import TWIN, Sequence
PROCEDURE = {"title": "Load steps", "targets": ["board", "simulator"],
             "power_on": {"group": "Converter", "name": "Mode", "value": 1}, "twin": TWIN}
def run(target, ctx):
    seq = Sequence(target, ctx, "Load steps")
    seq.setup_check()
    seq.set("reference", 12.0)
    with seq.power():
        for I_load in [2.0, 0.5]:
            seq.instrument("Electronic load on LOW1", "current", I_load)
            seq.wait(0.05)
        seq.check("V_LOW1", 12.0, 5.0, relative=True)
    seq.report("load-steps")
'''


class SlowIO:
    """A person who answers after a while: the run must wait for them."""
    def __init__(self, delay=0.0):
        self.delay, self.logs, self.asked, self.records = delay, [], [], []

    def log(self, text):
        self.logs.append(text)

    def ask(self, kind, question):
        self.asked.append((time.monotonic(), question))
        time.sleep(self.delay)
        return True

    def record(self, path, verdict):
        self.records.append((pathlib.Path(path), verdict))

    def emit(self, message):
        pass

    def done(self, status, error=None):
        pass


class Bench(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.m = pathlib.Path(self.tmp.name)
        (self.m / "ownstudio").mkdir()
        (self.m / "src").mkdir()
        (self.m / "src" / "control.cpp").write_text("static const float kp = 0.000215F;\n")
        (self.m / "load_steps.py").write_text(LOAD_STEPS)
        subprocess.run(["git", "init", "-q", str(self.m)], check=True)
        env = mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(BOARDS)})
        env.start()
        self.addCleanup(env.stop)
        self.load = FakeScpi("electronic-load").serve()
        self.addCleanup(self.load.close)

    def canvas(self, driver=None, extra=""):
        load = {"id": "eload", "part": "electronic-load"}
        if driver is not None:
            load["driver"] = driver
        setup = yaml.safe_load(textwrap.dedent("""
            name: bench
            board: twist
            canvas:
              nodes:
                - {id: source, part: dc-source, values: {voltage: 30, limit: 1}}
                - {id: board, part: twist}
              wires:
                - {from: {node: source, port: out}, to: {node: board, port: HIGH}}
                - {from: {node: eload, port: in}, to: {node: board, port: LOW1}}
            """))
        setup["canvas"]["nodes"].append(load)
        if extra:
            setup["canvas"]["nodes"] += yaml.safe_load(extra)
        (self.m / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(setup, sort_keys=False))
        return setup

    def run_board(self, io):
        self.harness = StoryboardHarness()
        target = fake_board_target(self.harness)
        return proc.run_procedure(self.m, self.m / "load_steps.py", "board", io, allow_power=True, target=target)


class DoneWhen(Bench):
    def test_a_fake_scpi_load_is_driven_by_a_sequence(self):
        self.canvas({"kind": "scpi", "address": self.load.address})
        io = SlowIO()
        status = self.run_board(io)
        self.assertEqual(status, 0, io.logs)
        self.assertEqual(io.asked, [], "a load with a driver is never asked about")
        self.assertEqual([l for l in self.load.lines if l.startswith("CURR")], ["CURR 2", "CURR 0.5"])
        self.assertEqual(self.load.lines[:1], ["*IDN?"], "the driver is opened and asked who it is at the setup check")
        self.assertIn("Electronic load on LOW1: current set to 0.5 A by its driver", io.logs)
        record = yaml.safe_load((io.records[-1][0] / "record.json").read_text())
        self.assertEqual(record["versions"]["instrument: Electronic load on LOW1"], "OwnTech,FAKE-LOAD,0,1.0")

    def test_without_a_driver_the_same_sequence_asks_and_waits(self):
        self.canvas(None)
        io = SlowIO(delay=0.3)
        started = time.monotonic()
        status = self.run_board(io)
        self.assertEqual(status, 0, io.logs)
        self.assertEqual([q for _, q in io.asked], ["Set Electronic load on LOW1's current to 2 A, then confirm.",
                                                    "Set Electronic load on LOW1's current to 0.5 A, then confirm."])
        self.assertGreaterEqual(time.monotonic() - started, 0.6, "the run waits for each answer")
        self.assertEqual(self.load.lines, [], "nothing is sent to an instrument without a driver")


class Drivers(Bench):
    def test_a_driver_that_does_not_answer_stops_the_run_before_any_power(self):
        self.canvas({"kind": "scpi", "address": "127.0.0.1:1"})
        io = SlowIO()
        with self.assertRaisesRegex(Exception, r"Electronic load on LOW1's driver: nothing answered at 127\.0\.0\.1:1 .*"
                                    r"Check its address in its Inspector, or set its driver to none to be asked\."):
            self.run_board(io)
        self.assertEqual(self.harness.get("Converter")["Mode"], 0, "the converter was never switched on")

    def test_a_refused_command_stops_the_run_with_the_instrument_s_error(self):
        self.canvas({"kind": "scpi", "address": self.load.address})
        self.load.errors.append('-222,"Data out of range"')
        with self.assertRaisesRegex(Exception, r"could not set its current to 2 A: the instrument refused CURR 2: -222,\"Data out of range\""):
            self.run_board(SlowIO())

    def test_a_source_limit_is_always_asked(self):
        source = FakeScpi("dc-source").serve()
        self.addCleanup(source.close)
        setup = self.canvas()
        setup["canvas"]["nodes"][0]["driver"] = {"kind": "scpi", "address": source.address}
        (self.m / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(setup, sort_keys=False))
        (self.m / "load_steps.py").write_text(LOAD_STEPS.replace(
            'seq.set("reference", 12.0)', 'seq.instrument("DC source on HIGH", "voltage", 30.0)\n    '
            'seq.instrument("DC source on HIGH", "limit", 2.0)\n    seq.set("reference", 12.0)'))
        io = SlowIO()
        self.run_board(io)
        self.assertIn("VOLT 30", source.lines)
        self.assertFalse([l for l in source.lines if l.startswith("CURR")], "a driver never changes the limit (Q220)")
        self.assertEqual(io.asked[0][1], "Set DC source on HIGH's limit to 2 A, then confirm.")

    def test_a_meter_reads_over_serial(self):
        meter = FakeScpi("multimeter", voltage=12.003).serve_serial()
        self.addCleanup(meter.close)
        setup = self.canvas(extra=f"[{{id: dmm, part: multimeter, driver: {{kind: scpi, address: '{meter.address}@115200'}}}}]")
        instrument = bench.canvas_instruments(setup)["Multimeter"]
        driver = bench.open_driver(self.m, instrument)
        try:
            self.assertEqual(driver.identify(), "OwnTech,FAKE-METER,0,1.0")
            self.assertAlmostEqual(driver.read("voltage"), 12.003)
        finally:
            driver.close()
        self.assertEqual(meter.lines, ["*IDN?", "MEAS:VOLT:DC?"])

    def test_a_python_driver_of_the_setup(self):
        (self.m / "ownstudio" / "drivers").mkdir()
        (self.m / "ownstudio" / "drivers" / "my_load.py").write_text(textwrap.dedent("""
            SENT = []
            class Driver:
                def __init__(self, address): self.address = address
                def identify(self): return "my load at " + self.address
                def set(self, setting, value): SENT.append((setting, value))
                def read(self, quantity): return 0.0
                def close(self): pass
            """))
        self.canvas({"kind": "python", "file": "ownstudio/drivers/my_load.py", "address": "lab-load-3"})
        io = SlowIO()
        self.assertEqual(self.run_board(io), 0, io.logs)
        self.assertIn("Electronic load on LOW1: my load at lab-load-3, driven by OwnStudio", io.logs)
        self.assertEqual(io.asked, [])

    def test_the_inspector_test_names_the_instrument(self):
        setup = self.canvas({"kind": "scpi", "address": self.load.address})
        self.assertEqual(bench.identify(self.m, bench.canvas_instruments(setup)["Electronic load on LOW1"]),
                         "OwnTech,FAKE-LOAD,0,1.0")
        with self.assertRaisesRegex(bench.InstrumentError, "is not an address"):
            bench.open_link("http://lab/load")


class InspectorTest(Bench):
    def test_the_bridge_answers_the_inspector_s_test(self):
        from ownstudio_lab.bridge import Bridge
        bridge = Bridge(find=lambda: [])
        ok = bridge.handle({"id": 1, "method": "identify_instrument", "params": {
            "mission": str(self.m), "part": "electronic-load", "driver": {"kind": "scpi", "address": self.load.address}}})
        self.assertEqual(ok, {"id": 1, "result": {"identity": "OwnTech,FAKE-LOAD,0,1.0"}})
        refused = bridge.handle({"id": 2, "method": "identify_instrument", "params": {
            "mission": str(self.m), "part": "electronic-load", "driver": {"kind": "scpi", "address": "127.0.0.1:1"}}})
        self.assertTrue(refused["error"].startswith("nothing answered at 127.0.0.1:1"), refused)


class Names(unittest.TestCase):
    def test_names_from_the_canvas(self):
        setup = {"board": "twist", "canvas": {
            "nodes": [{"id": "s", "part": "dc-source"}, {"id": "b", "part": "twist"}, {"id": "r", "part": "resistor"},
                      {"id": "l1", "part": "electronic-load"}, {"id": "l2", "part": "electronic-load"},
                      {"id": "l3", "part": "electronic-load"}, {"id": "m1", "part": "multimeter"}, {"id": "m2", "part": "multimeter"}],
            "wires": [{"from": {"node": "s", "port": "out"}, "to": {"node": "b", "port": "HIGH"}},
                      {"from": {"node": "b", "port": "LOW2"}, "to": {"node": "l2", "port": "in"}},
                      {"from": {"node": "r", "port": "in"}, "to": {"node": "b", "port": "LOW1"}}]}}
        self.assertEqual(list(bench.canvas_instruments(setup)),
                         ["DC source on HIGH", "Electronic load", "Electronic load on LOW2", "Electronic load 2",
                          "Multimeter", "Multimeter 2"])


if __name__ == "__main__":
    unittest.main()
