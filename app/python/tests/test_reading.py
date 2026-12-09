# SPDX-License-Identifier: LGPL-2.1
"""W1, the reading loop (#87).

Done when: on the fake board, 10 Hz for 10 min with no gap over 2 periods; a failed read is
skipped and counted, never shown; fake and real boards give the same names.

The real-time run lasts OWNSTUDIO_W1_SECONDS (15 s by default; 600 for the "done when" run).
OWNSTUDIO_TEST_TWIST=<serial> also reads the names from that real Twist (reading only).
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest

from fake_board import FakeShellPort
from ownstudio_lab import bridge as bridge_module
from ownstudio_lab.fakes import TWIST_GROUPS, SimulatedBoardLink, StoryboardHarness
from ownstudio_lab.reading import CsvRecorder, ReadingLoop, TextStream, parse_line
from ownstudio_lab.thingset import ThingSet, ThingSetError

PYTHON_DIR = pathlib.Path(__file__).resolve().parents[1]
RECORDED = json.loads((pathlib.Path(__file__).parent / "data" / "twist_0046_names.json").read_text())
# W6 (#92): what the calibration needs beyond Twist ...0046's firmware, published by the run's fake only: the duty set
# directly (Converter/Mode 2, wDuty), the control loop off. The mission firmware must add it for the bench half.
PROPOSED = {"Converter": ["wDuty"]}
SIX = ["Measurements/rV1Low_V", "Measurements/rI1Low_A", "Measurements/rVHigh_V",
       "Measurements/rV2Low_V", "Measurements/rI2Low_A", "Measurements/rDuty"]


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def wait(self, seconds):
        self.t += seconds
        return False


class Loop(unittest.TestCase):
    def make(self, read, paths=SIX, period=0.1):
        self.samples = []
        self.clock = Clock()
        return ReadingLoop(read, paths, self.samples.append, period_s=period, clock=self.clock, wall=self.clock)

    def test_one_request_per_group_whatever_the_number_of_values(self):
        asked = []
        loop = self.make(lambda g: asked.append(g) or {"rV1Low_V": 1.0, "rI1Low_A": 2.0, "rVHigh_V": 3.0,
                                                       "rV2Low_V": 4.0, "rI2Low_A": 5.0, "rDuty": 0.5, "Mode": 0},
                         paths=SIX + ["Converter/Mode"])
        loop.tick()
        self.assertEqual(asked, ["Measurements", "Converter"])
        self.assertEqual(self.samples[0]["values"]["Measurements/rDuty"], 0.5)
        self.assertEqual(len(self.samples[0]["values"]), 7)

    def test_a_failed_read_is_skipped_and_counted_never_shown(self):
        answers = iter([{"rV1Low_V": 1.0}, ThingSetError(None, "no answer"), {"rV1Low_V": 3.0}])

        def read(group):
            a = next(answers)
            if isinstance(a, Exception):
                raise a
            return a
        loop = self.make(read, paths=["Measurements/rV1Low_V"])
        for _ in range(3):
            loop.tick()
        self.assertEqual([s["values"]["Measurements/rV1Low_V"] for s in self.samples], [1.0, 3.0])
        self.assertEqual(loop.failed, 1)
        self.assertEqual(self.samples[-1]["failed"], 1)

    def test_one_group_failing_leaves_the_other(self):
        def read(group):
            if group == "Converter":
                raise OSError("gone")
            return {"rV1Low_V": 1.0}
        loop = self.make(read, paths=["Measurements/rV1Low_V", "Converter/Mode"])
        sample = loop.tick()
        self.assertEqual(sample["values"], {"Measurements/rV1Low_V": 1.0})
        self.assertNotIn("Converter/Mode", sample["values"])
        self.assertEqual(loop.consecutive_failed, 0)

    def test_a_name_the_firmware_does_not_publish_is_reported_missing(self):
        loop = self.make(lambda g: {"rV1Low_V": 1.0}, paths=["Measurements/rV1Low_V", "Measurements/rNope"])
        self.assertEqual(loop.tick()["missing"], ["Measurements/rNope"])

    def test_not_a_number_is_never_sent_as_one(self):
        loop = self.make(lambda g: {"rV1Low_V": float("nan")}, paths=["Measurements/rV1Low_V"])
        sample = loop.tick()
        self.assertIsNone(sample["values"]["Measurements/rV1Low_V"])
        json.loads(json.dumps(sample, allow_nan=False))

    def test_ticks_stay_on_the_grid_and_a_slow_read_never_causes_a_burst(self):
        reads = []

        def read(group):
            reads.append(self.clock.t)
            self.clock.t += 0.35 if len(reads) == 3 else 0.014     # the third read hangs 350 ms
            if len(reads) >= 8:
                loop.stop()
            return {"rV1Low_V": 1.0}
        loop = self.make(read, paths=["Measurements/rV1Low_V"])
        loop.run(wait=self.clock.wait)
        starts = [round(t, 3) for t in reads]
        self.assertEqual(starts[:3], [0.0, 0.1, 0.2])
        self.assertEqual(starts[3:6], [0.55, 0.6, 0.7])     # 0.3 and 0.4 dropped, 0.5 runs at once, then the grid
        self.assertEqual(loop.late, 2)
        gaps = [b - a for a, b in zip(starts, starts[1:])]
        self.assertGreater(min(gaps), 0.03)


class Text(unittest.TestCase):
    def test_lines_the_examples_print(self):
        self.assertEqual(parse_line("1:2.500:12.001:", ["mode", "I1", "V1"]), {"mode": 1, "I1": 2.5, "V1": 12.001})
        self.assertEqual(parse_line("0.25:-3e-2\r"), {"col1": 0.25, "col2": -0.03})
        self.assertEqual(parse_line("V1=12.0, I1=0.5"), {"V1": 12.0, "I1": 0.5})
        for not_data in ["idle mode", "power mode", "", "   ", "end record", "1.2:abc:", "nan:1", "V1=on",
                         " ________________________________________ "]:
            self.assertIsNone(parse_line(not_data), not_data)

    def test_a_stream_of_bytes_into_samples(self):
        out = []
        stream = TextStream(out.append, columns=["mode", "I1", "V1"], wall=lambda: 5.0)
        buffer = bytearray()
        stream.feed_bytes(buffer, b"idle mode\r\n0:0.00")
        stream.feed_bytes(buffer, b"0:0.012:\r\n1:0.5")
        self.assertEqual(out, [{"t": 5.0, "values": {"Serial/mode": 0, "Serial/I1": 0.0, "Serial/V1": 0.012},
                                "failed": 0}])
        self.assertEqual((stream.ignored, stream.last_text, bytes(buffer)), (1, "idle mode", b"1:0.5"))


class Recording(unittest.TestCase):
    """W2: the live bar's ● writes every sample as a CSV row."""

    def test_rows_from_samples_with_empty_cells_where_nothing_was_read(self):
        with tempfile.TemporaryDirectory() as d:
            file = os.path.join(d, "records", "live.csv")
            rec = CsvRecorder(file, [{"path": "Measurements/rVHigh_V", "name": "V_HIGH_V"}, {"path": "Converter/Mode", "name": "MODE"}])
            rec.write({"t": 100.0, "values": {"Measurements/rVHigh_V": 29.9, "Converter/Mode": 0}, "failed": 0})
            rec.write({"t": 100.1, "values": {"Measurements/rVHigh_V": None}, "failed": 1})
            with open(file) as f:
                self.assertEqual(f.read().splitlines()[:2], ["time_s,V_HIGH_V,MODE", "0.000,29.9,0"], "each row is on disk at once")
            self.assertEqual(rec.close(), {"file": file, "rows": 2})
            rec.write({"t": 100.2, "values": {}, "failed": 1})   # after close: ignored
            with open(file) as f:
                self.assertEqual(f.read().splitlines(), ["time_s,V_HIGH_V,MODE", "0.000,29.9,0", "0.100,,"])

    def test_nothing_to_record_is_refused(self):
        with tempfile.TemporaryDirectory() as d, self.assertRaises(ValueError):
            CsvRecorder(os.path.join(d, "x.csv"), [])


class Names(unittest.TestCase):
    """Fake and real boards give the same names."""

    def test_the_fakes_publish_the_recorded_names(self):
        for group in ("Measurements", "Converter", "Build", "Device"):
            self.assertEqual(list(TWIST_GROUPS[group]), RECORDED[group], group)
        scope_fake = SimulatedBoardLink(StoryboardHarness())
        for group in ("Measurements", "Converter"):
            self.assertEqual(list(scope_fake.get(group)), RECORDED[group] + PROPOSED.get(group, []), f"fakes.SimulatedBoardLink {group}")
        app_fake = bridge_module._StoryboardLink("hash", 0.2)
        for group in ("Measurements", "Converter", "Build", "Device"):
            self.assertEqual(list(app_fake.get(group)), RECORDED[group], f"the app's fake Twist {group}")

    @unittest.skipUnless(os.environ.get("OWNSTUDIO_TEST_TWIST"), "no real Twist named (OWNSTUDIO_TEST_TWIST)")
    def test_the_real_twist_publishes_the_recorded_names(self):
        from ownstudio_lab.boards import find_boards
        from ownstudio_lab.thingset import find_thingset_port
        serial = os.environ["OWNSTUDIO_TEST_TWIST"]
        boards = [b for b in find_boards() if b.serial_number == serial]
        self.assertEqual(len(boards), 1, f"Twist {serial} is not connected")
        _, link = find_thingset_port(boards[0])
        with link:   # reading only
            for group in ("Measurements", "Converter", "Build", "Device"):
                self.assertEqual(link.names(group), RECORDED[group], group)


class LateAnswers(unittest.TestCase):
    def test_an_answer_after_the_timeout_is_never_taken_for_the_next_one(self):
        port = FakeShellPort(tree={"A": {"x": 1}, "B": {"y": 2}})
        link = ThingSet(port, timeout=0.3)
        link.start()
        held = []
        real_write = port.write

        def slow_write(data):       # the answer to ?A arrives only after its timeout
            real_write(data)
            if b"?A" in data:
                held.append(port.out)
                port.out = b""
        port.write = slow_write
        with self.assertRaises(ThingSetError):
            link.get("A", timeout=0.05)
        port.out += held[0]         # the late answer lands
        port.write = real_write
        self.assertEqual(link.get("B"), {"y": 2})


class Bridge(unittest.TestCase):
    """The loop in the bridge process, on the app's fake Twist, in real time."""

    def run_bridge(self, seconds, fail_every):
        env = {**os.environ, "OWNSTUDIO_STORYBOARD_BOARD": "1", "OWNSTUDIO_STORYBOARD_READ_MS": "14",
               "OWNSTUDIO_STORYBOARD_READ_FAIL_EVERY": str(fail_every), "PYTHONUNBUFFERED": "1",
               "OWNSTUDIO_STORYBOARD_SETUP": str(PYTHON_DIR)}
        proc = subprocess.Popen([sys.executable, "-m", "ownstudio_lab.bridge"], cwd=PYTHON_DIR, env=env,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        events, answers = [], {}

        def pump():
            for line in proc.stdout:
                message = json.loads(line)
                if message.get("event") == "values":
                    events.append((time.monotonic(), message))
                elif "id" in message:
                    answers[message["id"]] = message
        threading.Thread(target=pump, daemon=True).start()

        def call(i, method, **params):
            proc.stdin.write(json.dumps({"id": i, "method": method, "params": params}) + "\n")
            proc.stdin.flush()
            deadline = time.monotonic() + 10
            while i not in answers and time.monotonic() < deadline:
                time.sleep(0.01)
            return answers[i]
        try:
            self.assertIn("result", call(1, "connect", serial_number="STORYBOARD"))
            call(2, "watch", paths=SIX, period_s=0.1)
            self.csv = os.path.join(tempfile.mkdtemp(), "live.csv")
            assert "result" in call(5, "record", file=self.csv, columns=[{"path": p, "name": p.split("/")[1]} for p in SIX])
            end = time.monotonic() + seconds
            i = 10
            while time.monotonic() < end:     # requests from the app meanwhile, as the panels make
                time.sleep(0.5)
                i += 1
                answer = call(i, "get", path="Converter/Mode")   # the fake's failures hit these too
                if "result" in answer:
                    self.assertEqual(answer["result"], 0)
                else:
                    self.assertIn("fails on purpose", answer["error"])
            counts = call(3, "unwatch")["result"]
            recorded = self.recorded = call(4, "stop_recording")["result"]
        finally:
            proc.stdin.close()
            proc.wait(timeout=10)
            proc.stdout.close()
        return events, counts

    def test_ten_hertz_with_no_gap_over_two_periods_and_failed_reads_counted(self):
        seconds = float(os.environ.get("OWNSTUDIO_W1_SECONDS", "15"))
        events, counts = self.run_bridge(seconds, fail_every=37)
        stamps = [m["t"] for _, m in events]
        gaps = [b - a for a, b in zip(stamps, stamps[1:])]
        rate = len(events) / seconds
        print(f"\nW1: {seconds:.0f} s, {len(events)} samples ({rate:.2f} per s), max gap {max(gaps) * 1000:.0f} ms, "
              f"{counts['failed']} failed reads of {counts['reads']}, {counts['late']} late ticks", file=sys.stderr)
        self.assertGreater(rate, 9.5)
        self.assertLessEqual(max(gaps), 0.2 + 0.005, "a gap over two periods (5 ms allowed for the computer's timer)")
        self.assertGreater(counts["failed"], 0, "the fake made some reads fail on purpose")
        self.assertEqual(events[-1][1]["failed"], counts["failed"])
        with open(self.csv) as f:
            rows = f.read().splitlines()
        self.assertEqual(rows[0], "time_s," + ",".join(p.split("/")[1] for p in SIX))
        self.assertEqual(self.recorded["rows"], len(rows) - 1)
        self.assertGreaterEqual(len(rows) - 1, len(events) - 2, "every sample recorded (two may fall outside record and stop)")
        for _, message in events:
            self.assertEqual(sorted(message["values"]), sorted(SIX))
            self.assertTrue(all(isinstance(v, (int, float)) for v in message["values"].values()))


if __name__ == "__main__":
    unittest.main()
