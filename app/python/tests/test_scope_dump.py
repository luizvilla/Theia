# SPDX-License-Identifier: LGPL-2.1
"""W13 (#102): a ScopeMimicry dump over serial, decoded (frames 40-42)."""
import math
import os
import tempfile
import unittest

from ownstudio_lab.scope_dump import DumpReader, decode, fake_dump, hex_float, trigger_index, write_csv

CHANNELS = ["I1_low", "V1_low", "duty_cycle"]
SAMPLES = [[0.1 * i, 12 + 0.01 * i, 0.4] for i in range(16)]


class TheDump(unittest.TestCase):
    def read(self, lines, expected=None):
        got, progress, failed = [], [], []
        reader = DumpReader(got.append, lambda r, t: progress.append((r, t)), failed.append, expected_samples=expected)
        taken = [reader.feed(line) for line in lines]
        return got, progress, failed, taken

    def test_hex_floats_are_big_endian(self):
        self.assertEqual(hex_float("3f800000"), 1.0)
        self.assertEqual(hex_float("41400000"), 12.0)

    def test_both_kinds_of_dump_read_oldest_first(self):
        for own_loop in (False, True):
            got, _, failed, _ = self.read(fake_dump(CHANNELS, SAMPLES, final=5, own_loop=own_loop))
            self.assertEqual(failed, [])
            capture = got[0]
            self.assertEqual(capture["channels"], CHANNELS)
            self.assertEqual(capture["final_index"], 5)
            self.assertEqual(len(capture["samples"]), 16)
            nans = 0
            for row, want in zip(capture["samples"], SAMPLES):
                for a, b in zip(row, want):
                    if math.isnan(a):
                        nans += 1        # dump_datas leaves out the ring's last slot
                    else:
                        self.assertAlmostEqual(a, b, places=5)
            self.assertEqual(nans, 0 if own_loop else 1)

    def test_the_dump_lines_are_taken_others_are_not(self):
        lines = ["1:12.0:", *fake_dump(CHANNELS, SAMPLES, final=0), "2:12.1:"]
        _, _, _, taken = self.read(lines)
        self.assertEqual(taken[0], False)
        self.assertEqual(taken[-1], False)
        self.assertTrue(all(taken[1:-1]))

    def test_progress_against_the_size_the_code_declares(self):
        many = [[float(i), 0.0, 1.0] for i in range(256)]
        _, progress, _, _ = self.read(fake_dump(CHANNELS, many, final=10), expected=256)
        self.assertEqual(progress[0], (0, 768))
        self.assertIn((704, 768), progress)

    def test_a_broken_dump_says_why_and_stops_taking_lines(self):
        lines = fake_dump(CHANNELS, SAMPLES, final=3)
        lines[10] = "hello"
        got, _, failed, taken = self.read(lines + ["1:12.0:"])
        self.assertEqual(got, [])
        self.assertRegex(failed[0], r"is not a value")
        self.assertEqual(taken[-1], False)

    def test_cancel_drops_it(self):
        """Cancel drops the dump: the rest of it is still taken (never text or values), nothing is decoded, and the
        board's own lines come back afterwards; also when the board never sends "end record"."""
        lines = fake_dump(CHANNELS, SAMPLES, final=3)
        got, failed = [], []
        reader = DumpReader(got.append, failed=failed.append)
        for line in lines[:8]:
            reader.feed(line)
        self.assertTrue(reader.receiving)
        reader.cancel()
        self.assertFalse(reader.receiving)
        self.assertTrue(all(reader.feed(line) for line in lines[8:]))
        self.assertEqual((got, failed), ([], []))
        self.assertFalse(reader.feed("1:12.0:"))
        for line in lines[:8]:
            reader.feed(line)
        reader.cancel()
        self.assertTrue(reader.feed(lines[8]))
        self.assertFalse(reader.feed("power mode"))
        self.assertFalse(reader.feed("3f800000"))
        self.assertTrue(reader.feed(lines[0]))        # a new dump reads again
        self.assertTrue(reader.receiving)

    def test_counts_that_do_not_fit(self):
        self.assertRegex(decode(CHANNELS, 0, [1.0] * 7), r"not a whole number")
        self.assertRegex(decode(CHANNELS, 99, [1.0] * 9), r"outside")

    def test_trigger_and_csv(self):
        self.assertEqual(trigger_index(SAMPLES, 0.2), 3)
        self.assertIsNone(trigger_index(SAMPLES, None))
        got, _, _, _ = self.read(fake_dump(CHANNELS, SAMPLES, final=2, own_loop=True))
        path = write_csv(got[0], os.path.join(tempfile.mkdtemp(), "c.csv"), period_s=1e-4, commit="584efeb")
        with open(path, newline="") as f:
            text = f.read()
        self.assertNotIn("\r", text)
        lines = text.splitlines()
        self.assertEqual(lines[0], "# firmware 584efeb")
        self.assertEqual(lines[1], "t_s,I1_low,V1_low,duty_cycle")
        self.assertEqual(lines[3].split(",")[0], "0.0001")
