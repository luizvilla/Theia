# SPDX-License-Identifier: LGPL-2.1
"""W13 (#102, ADR 0037, frames 40-42): a ScopeMimicry capture sent over the serial console, as a capture.

Fourteen classic examples dump their scope when asked (`r`), between two lines:

    begin record
    #I1_low,V1_low,I2_low,V2_low,duty_cycle,V_high,      the channel names (connectChannel's), in order
    ## 409          (ScopeMimicry.dump_datas)   or   # 409   (the examples' own loop): the last sample written
    3f800000        one value a line: a float's 32 bits in hex, the channels of a sample one after the other
    ...
    end record

The memory is a ring: the sample after the last one written is the oldest. ScopeMimicry's own dump_datas sends one
value less than the memory holds; the missing last value is left empty (NaN). The names come from the board itself,
so a capture follows a changed scope as soon as it is flashed; the code reading (its size) gives the progress bar its
total before the end.
"""
from __future__ import annotations

import csv
import math
import re
import struct

BEGIN = "begin record"
END = "end record"
_FINAL = re.compile(r"^##?\s*(\d+)\s*$")
_HEX = re.compile(r"^[0-9A-Fa-f]{8}$")


def hex_float(text):
    return struct.unpack(">f", bytes.fromhex(text))[0]


class DumpReader:
    """Lines of the console in; while a dump is arriving it takes them (they are not text, nor values).

    feed(line) gives True when the line belonged to a dump. `progress(received, total)` is called every 64 values
    (total from `expected_samples` × channels, or None when the code reading has no size); `done(capture)` at
    "end record", `failed(reason)` when the dump does not read. cancel() drops a dump being received: its remaining
    lines are still taken (dropped) until "end record", or until a line that is not part of a dump."""

    def __init__(self, done, progress=None, failed=None, expected_samples=None):
        self.done, self.progress, self.failed = done, progress or (lambda *_: None), failed or (lambda *_: None)
        self.expected_samples = expected_samples
        self.state = "idle"
        self.channels, self.final, self.values = [], None, []

    @property
    def receiving(self):
        return self.state not in ("idle", "dropping")

    def cancel(self):
        """A dump being received is dropped: the rest of it never reaches the roll or the values."""
        dropping = self.receiving
        self._reset()
        if dropping:
            self.state = "dropping"

    def _reset(self):
        self.state, self.channels, self.final, self.values = "idle", [], None, []

    def _total(self):
        return self.expected_samples * len(self.channels) if self.expected_samples and self.channels else None

    def feed(self, line):
        text = line.strip()
        if self.state == "dropping":
            if text == END:
                self._reset()
                return True
            if text != BEGIN:
                if _HEX.match(text) or text.startswith("#"):
                    return True
                self._reset()         # the board went back to its own lines: this one is text again
                return False
            self._reset()
        if self.state == "idle":
            if text == BEGIN:
                self.state, self.channels, self.final, self.values = "names", [], None, []
                return True
            return False
        if text == BEGIN:            # a new dump before the end of the last one: start again
            self.state, self.channels, self.final, self.values = "names", [], None, []
            return True
        if self.state == "names":
            if not text.startswith("#") or _FINAL.match(text):
                return self._fail("the dump does not start with the channel names")
            self.channels = [n.strip() for n in text.lstrip("#").split(",") if n.strip()]
            self.state = "final"
            self.progress(0, self._total())
            return True
        if self.state == "final":
            found = _FINAL.match(text)
            if not found:
                return self._fail("the dump has no final index after the names")
            self.final, self.state = int(found.group(1)), "values"
            return True
        if text == END:
            capture = decode(self.channels, self.final, self.values)
            self._reset()
            if isinstance(capture, str):
                self.failed(capture)
            else:
                self.done(capture)
            return True
        if not _HEX.match(text):
            return self._fail(f"line {len(self.values) + 3} of the dump is not a value: {text[:30]!r}")
        self.values.append(hex_float(text))
        if len(self.values) % 64 == 0:
            self.progress(len(self.values), self._total())
        return True

    def _fail(self, reason):
        self.cancel()
        self.failed(reason)
        return True


def decode(channels, final, values):
    """The capture: {"channels", "samples" (oldest first, one list of values per sample), "final_index"}; or why not."""
    n = len(channels)
    if not n:
        return "the dump names no channel"
    if len(values) % n == n - 1:        # dump_datas sends one value less than the memory holds
        values = values + [math.nan]
    if len(values) % n:
        return f"the dump has {len(values)} values, not a whole number of samples of {n} channels"
    rows = [values[i:i + n] for i in range(0, len(values), n)]
    if not rows or final is None or not 0 <= final < len(rows):
        return f"the final index {final} is outside the {len(rows)} samples"
    first = (final + 1) % len(rows)
    return {"channels": list(channels), "samples": rows[first:] + rows[:first], "final_index": final}


def trigger_index(samples, delay):
    """Where the trigger sits in the oldest-first samples: `set_delay`'s fraction of them come before it."""
    if delay is None or not samples:
        return None
    return max(0, min(len(samples) - 1, round(delay * len(samples))))


def write_csv(capture, path, period_s=None, commit=None):
    """The capture as a record file: a time column (when the period is known) and one column per channel, by name."""
    with open(path, "w", newline="", encoding="utf-8") as f:
        if commit:
            f.write(f"# firmware {commit}\n")
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow((["t_s"] if period_s else []) + capture["channels"])
        for i, row in enumerate(capture["samples"]):
            writer.writerow(([f"{i * period_s:.6g}"] if period_s else []) + ["" if math.isnan(v) else f"{v:.6g}" for v in row])
    return path


def fake_dump(channels, samples, final, own_loop=False):
    """The lines a board sends for `samples` (oldest first): for tests and the fake Twist."""
    n = len(samples)
    first = (final + 1) % n
    ring = [None] * n
    for i, row in enumerate(samples):
        ring[(first + i) % n] = row
    values = [v for row in ring for v in row]
    if not own_loop:
        values = values[:-1]
    lines = [BEGIN, "#" + "".join(f"{c}," for c in channels), (f"# {final}" if own_loop else f"## {final}")]
    lines += [struct.pack(">f", v).hex() for v in values]
    return lines + [END]
