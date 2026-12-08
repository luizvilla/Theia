# SPDX-License-Identifier: LGPL-2.1
"""The reading loop (slice 3a, W1): values read from a board into one stream.

Two sources give the same samples, {"t": seconds, "values": {path: value}}:

- ThingSet: every period, each group that holds a watched value is read once,
  in one request. Measured on Twist ...0046 (2026-12-08): 70 whole-group reads
  per second, 14 ms each, against 27 sets per second when four values are read
  one by one. So a group per request, whatever the number of values.
- Serial text: each line an example prints (numbers separated by ':', as
  `printk("%.3f:", V1_low_value)`, or `name=value` pairs) is split into named
  columns. Paths are "Serial/<column>".

A failed read is skipped and counted: it never becomes a value, and the
previous value is not repeated in its place.
"""
from __future__ import annotations

import math
import re
import threading
import time

from .thingset import ThingSetError

DEFAULT_PERIOD_S = 0.1          # 10 Hz, the live bar's rate (round 37)
TEXT_GROUP = "Serial"


def split_path(path):
    group, _, name = path.rpartition("/")
    return group, name


class ReadingLoop:
    """Reads the groups of `paths` every `period_s` through `read(group) -> {name: value}`.

    Ticks are kept on a fixed grid (start + k * period): a slow read delays the
    next tick, never the ones after it. A tick that could not start within one
    period of its time is dropped and counted as late, so the loop never bursts
    to catch up.
    """

    def __init__(self, read, paths, emit, period_s=DEFAULT_PERIOD_S,
                 clock=time.monotonic, wall=time.time, errors=(ThingSetError, OSError, KeyError, ValueError)):
        if period_s <= 0:
            raise ValueError("the reading period must be positive")
        self.read, self.emit, self.period = read, emit, float(period_s)
        self.clock, self.wall, self.errors = clock, wall, errors
        self.groups: dict[str, list[str]] = {}
        for path in dict.fromkeys(paths):
            group, name = split_path(path)
            self.groups.setdefault(group, []).append(name)
        self.reads = self.failed = self.late = self.samples = 0
        self.consecutive_failed = 0
        self.max_gap_s = 0.0
        self._last_sample = None
        self._stop = threading.Event()
        self._thread = None

    # One tick -------------------------------------------------------------

    def tick(self):
        """Read every group once; emit the values that came back. Returns the sample, or None."""
        values, missing, failed_now = {}, [], 0
        asked = self.wall()          # a sample is stamped when its reads are asked for, not when they answer
        for group, names in self.groups.items():
            self.reads += 1
            try:
                answer = self.read(group)
            except self.errors:
                self.failed += 1
                failed_now += 1
                continue
            for name in names:
                path = f"{group}/{name}" if group else name
                if isinstance(answer, dict) and name in answer:
                    value = answer[name]
                    values[path] = None if isinstance(value, float) and not math.isfinite(value) else value
                else:
                    missing.append(path)
        self.consecutive_failed = self.consecutive_failed + 1 if failed_now == len(self.groups) else 0
        if not values and not missing:
            return None
        now = self.clock()
        if self._last_sample is not None:
            self.max_gap_s = max(self.max_gap_s, now - self._last_sample)
        self._last_sample = now
        self.samples += 1
        sample = {"t": asked, "values": values, "failed": self.failed}
        if missing:
            sample["missing"] = missing
        self.emit(sample)
        return sample

    def stats(self):
        return {"reads": self.reads, "failed": self.failed, "late": self.late, "samples": self.samples,
                "consecutive_failed": self.consecutive_failed, "max_gap_s": round(self.max_gap_s, 4),
                "period_s": self.period, "paths": [f"{g}/{n}" if g else n for g, ns in self.groups.items() for n in ns]}

    # The loop -------------------------------------------------------------

    def run(self, wait=None):
        """Tick on the grid until stop(). `wait(seconds)` returns True when stopped."""
        wait = wait or self._stop.wait
        start = self.clock()
        k = 0
        while True:
            due = start + k * self.period
            now = self.clock()
            if due > now and wait(due - now):
                return
            if self._stop.is_set():
                return
            now = self.clock()
            if now - due > self.period:
                skipped = math.floor((now - due) / self.period)
                self.late += skipped
                k += skipped
            self.tick()
            k += 1

    def start(self):
        self._thread = threading.Thread(target=self.run, name="ownstudio-reading", daemon=True)
        self._thread.start()
        return self

    def stop(self):
        self._stop.set()
        if self._thread is not None and self._thread is not threading.current_thread():
            self._thread.join(timeout=2.0)
        self._thread = None

    @property
    def running(self):
        return self._thread is not None and self._thread.is_alive()


# Serial text --------------------------------------------------------------

_NUMBER = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")       # no nan or inf: JSON has none
_SEPARATORS = re.compile(r"[:;,\s]+")
_PAIR = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\s*[=]\s*([^\s,;]+)")


def _number(text):
    if not _NUMBER.match(text):
        return None
    value = float(text)
    return int(value) if re.fullmatch(r"[+-]?\d+", text) else value


def parse_line(line, columns=()):
    """{column: number} from one printed line, or None for a line that is not data ("idle mode").

    `2:1.250:12.001:` gives {columns[0]: 2, columns[1]: 1.25, columns[2]: 12.001}; columns past
    the names given are called col4, col5... `V1=12.0 I1=0.5` gives {"V1": 12.0, "I1": 0.5}.
    """
    text = line.strip()
    if not text:
        return None
    pairs = _PAIR.findall(text)
    if pairs and _PAIR.sub("", text).strip(" \t,;") == "":
        values = {name: _number(raw) for name, raw in pairs}
        return values if all(v is not None for v in values.values()) else None
    fields = [f for f in _SEPARATORS.split(text) if f]
    numbers = [_number(f) for f in fields]
    if not numbers or any(n is None for n in numbers):
        return None
    return {(columns[i] if i < len(columns) else f"col{i + 1}"): n for i, n in enumerate(numbers)}


class TextStream:
    """Lines of serial text into the same samples as ReadingLoop, under "Serial/<column>"."""

    def __init__(self, emit, columns=(), wall=time.time):
        self.emit, self.columns, self.wall = emit, tuple(columns), wall
        self.lines = self.ignored = self.samples = 0
        self.last_text = None       # the last line that was not data, as "idle mode"

    def feed(self, line):
        self.lines += 1
        parsed = parse_line(line, self.columns)
        if parsed is None:
            self.ignored += 1
            if line.strip():
                self.last_text = line.strip()
            return None
        self.samples += 1
        sample = {"t": self.wall(), "values": {f"{TEXT_GROUP}/{k}": v for k, v in parsed.items()}, "failed": 0}
        self.emit(sample)
        return sample

    def feed_bytes(self, buffer, data):
        """Append bytes to `buffer` (a bytearray), feed every complete line. Returns the samples."""
        buffer.extend(data)
        out = []
        while True:
            end = buffer.find(b"\n")
            if end < 0:
                return out
            line, buffer[:] = bytes(buffer[:end]), buffer[end + 1:]
            sample = self.feed(line.decode(errors="replace").rstrip("\r"))
            if sample:
                out.append(sample)
