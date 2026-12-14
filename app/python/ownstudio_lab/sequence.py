# SPDX-License-Identifier: LGPL-2.1
"""What a sequence drawn in blocks runs (slice 3a, W4, #90).

OwnStudio generates a procedure from a ``.blockly`` sequence; the procedure calls this module,
one call per block, so it stays readable and runs from the command line like any procedure:

    seq = Sequence(target, ctx, "Capture: reference step")
    seq.setup_check()
    seq.set("reference", 10.0)
    with seq.power():
        seq.wait(0.08)
        with seq.capture("V_LOW1", "I_LOW1"):
            seq.set("reference", 12.0)
    seq.report("capture")

Names are the ones the person reads (V_LOW1, reference); the board description's ``sequence``
section (boards/<board>/board.yaml) turns them into data objects. A Capture block captures
around the step after it: the scope is armed before that step and read at the end of its
window, as the board's default capture does, and the report files the same record.

While it runs, a sequence shares the board link it holds (W4 round 3, frame 34): during every
wait it reads the live bar's values (``--watch``) and its Monitor blocks' values, ten times a
second, sends them to the app and keeps them for the record (live.csv). Each block also tells the
app which line of the procedure runs, so the editor lights the block.
"""
from __future__ import annotations

import contextlib
import inspect
import re
import time

import yaml

from . import capture as default_capture
from . import instruments as bench

# A board run's simulation at the same conditions (procedure --twin): as the default capture.
TWIN = default_capture.PROCEDURE["twin"]


class SequenceError(Exception):
    pass


SAMPLE_PERIOD_S = 0.1       # the live bar's rate (frame 32)
NOTHING_TO_REPORT = "nothing to report: the sequence captures and checks nothing (add a Capture or a Check block)"
_FILES_SOMETHING = re.compile(r"^[^#\n]*\.(capture|check)\(", re.MULTILINE)


def live_label(path: str) -> str:
    """The name a person reads, as live-bar.ts's liveLabel: Measurements/rV1Low_V is V_LOW1."""
    name = path.split("/")[-1]
    bare = re.sub(r"_[A-Za-z]+$", "", re.sub(r"^[rwcse](?=[A-Z])", "", name))
    sensor = re.fullmatch(r"([VI])(\d?)(Low|High)", bare)
    if sensor:
        return f"{sensor[1]}_{sensor[3].upper()}{sensor[2]}"
    return re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", bare).upper()


def unit_of(path: str) -> str:
    suffix = re.search(r"_([A-Za-z]+)$", path.split("/")[-1])
    return {"degC": "°C", "Ohm": "Ω"}.get(suffix[1], suffix[1]) if suffix else ""


def board_sequence(mission) -> dict:
    """The ``sequence`` section of this setup's board description."""
    setup = yaml.safe_load((mission / "ownstudio" / "setup.yaml").read_text()) or {}
    board = setup.get("board")
    path = next((d / board / "board.yaml" for d in default_capture._board_dirs() if (d / board / "board.yaml").is_file()), None)
    if path is None:
        raise SequenceError(f"no board description for {board}")
    section = (yaml.safe_load(path.read_text()) or {}).get("sequence")
    if not isinstance(section, dict):
        raise SequenceError(f"the {board} board has no sequence blocks")
    return section


class Sequence:
    def __init__(self, target, ctx, title):
        self.target, self.ctx, self.title = target, ctx, title
        self.board = board_sequence(ctx.mission)
        setup = yaml.safe_load((ctx.mission / "ownstudio" / "setup.yaml").read_text()) or {}
        self.instruments = bench.canvas_instruments(setup)      # W5: the canvas's, by the names the blocks show
        self.drivers = {}           # name: an open driver (board runs only)
        self.identities = {}        # name: what the instrument said it is (*IDN?), for the record
        self.values = {}            # what each setting was last set to
        self.captures = []          # (channels, raw, before, after)
        self.checks = []
        self.monitored = []
        self._open = None           # the capture waiting for its step
        self.watch = list(getattr(ctx, "watch", None) or [])
        self.rows = []              # (time on the target, {path: value}) read during the waits
        self._started = target.now()
        self._sent = None
        caller = inspect.stack()[1]
        self._source = caller.filename

    # -- what the app hears ------------------------------------------------------------------
    def _emit(self, message):
        emit = getattr(self.ctx.io, "emit", None)
        if emit:
            emit(message)

    def _step(self):
        """The line of the procedure that runs this block, for the editor to light it."""
        frame = inspect.currentframe()
        while frame is not None and frame.f_code.co_filename != self._source:
            frame = frame.f_back
        if frame is not None:
            self._emit({"event": "step", "line": frame.f_lineno})

    def _sample(self):
        """One reading of the watched values over the link the run holds; sent at most ten times a second."""
        paths = list(dict.fromkeys(self.watch + self.monitored))
        if not paths:
            return
        values, missing, failed = {}, [], 0
        groups = {}
        for path in paths:
            group, _, name = path.partition("/")
            groups.setdefault(group, []).append((path, name))
        for group, members in groups.items():
            try:
                read = self.target.get(group)
            except Exception:  # noqa: BLE001 - a failed read is skipped and counted, never shown (W1)
                failed += 1
                continue
            for path, name in members:
                if name in read:
                    values[path] = read[name]
                else:
                    missing.append(path)
        self.rows.append((self.target.now() - self._started, values))
        now = self.target.now()     # the target's clock: real time on a board, simulated time on the simulator
        if self._sent is None or now - self._sent >= SAMPLE_PERIOD_S * 0.9:
            self._sent = now
            self._emit({"event": "values", "t": time.time(), "values": values, "failed": failed, "missing": missing})

    # -- names -------------------------------------------------------------------------------
    def _path(self, label, among):
        paths = self.board.get(among) or []
        found = next((p for p in paths if live_label(p) == label), None)
        if found is None:
            known = ", ".join(live_label(p) for p in paths)
            raise SequenceError(f"{label} is not one of this board's values ({known})")
        return found

    def _read(self, path):
        group, name = path.split("/")
        return float(self.target.get(group)[name])

    # -- blocks ------------------------------------------------------------------------------
    def setup_check(self):
        """The setup check is the checklist OwnStudio shows before Run; here it marks the start and,
        on the board, opens every instrument driver of the canvas, before any power (W5): a driver
        that does not answer stops the run while the converter is still off."""
        self._step()
        # #119: a sequence with nothing to file is refused here, before any power, not at its report
        try:
            source = open(self._source, encoding="utf-8").read()
        except OSError:
            source = None
        if source is not None and not _FILES_SOMETHING.search(source):
            raise SequenceError(NOTHING_TO_REPORT)
        if self.target.kind == "board":
            for name, instrument in self.instruments.items():
                try:
                    driver = bench.open_driver(self.ctx.mission, instrument)
                    if driver is None:
                        continue
                    self.drivers[name] = driver
                    self.identities[name] = driver.identify()
                except Exception as err:  # noqa: BLE001 - a driver's own error, said with the instrument's name
                    self.close()
                    raise SequenceError(f"{name}'s driver: {err}. Check its address in its Inspector, "
                                        "or set its driver to none to be asked.") from err
                self.ctx.log(f"{name}: {self.identities[name]}, driven by OwnStudio")
        self._sample()
        self.ctx.log(f"{self.title}: setup check passed in OwnStudio")

    def close(self):
        """The instruments' links closed (after the report, or when the run stops)."""
        for driver in self.drivers.values():
            try:
                driver.close()
            except Exception:  # noqa: BLE001 - closing never hides why the run stopped
                pass
        self.drivers = {}

    def set(self, name, value):
        setting = (self.board.get("settings") or {}).get(name)
        if setting is None:
            raise SequenceError(f"this board has no setting named {name}")
        group, obj = setting["object"].split("/")
        value = float(value)
        self._step()
        if self._open is not None and self._open["step"] is None:
            before = self.values.get(name)
            if before is None:
                before = float(self.target.get(group)[obj])
            self._open["step"] = (name, before, value)
        self.target.update(group, {obj: value})
        self.values[name] = value

    def wait(self, seconds):
        self._step()
        left = float(seconds)
        if not (self.watch or self.monitored):
            self.target.wait(left)
            return
        while left > 1e-9:
            chunk = min(SAMPLE_PERIOD_S, left)
            self.target.wait(chunk)
            left -= chunk
            self._sample()

    @contextlib.contextmanager
    def power(self):
        power = self.board["power_on"]
        self._step()
        self.target.update(power["group"], {power["name"]: power["value"]})
        try:
            yield
        finally:
            self.target.update(power["group"], {power["name"]: 0})

    def instrument(self, name, setting, value):
        """W5: an instrument of the canvas. On the simulator it sets the plant; on the board its driver
        sets it, or the person is asked and the run waits. A source's limit is always asked (Q220)."""
        instrument = self.instruments.get(name)
        if instrument is None:
            known = ", ".join(self.instruments) or "none"
            raise SequenceError(f"{name} is not an instrument on the canvas (instruments: {known})")
        if setting not in instrument["settings"]:
            raise SequenceError(f"{name} has no {setting} to set ({', '.join(instrument['settings']) or 'nothing'})")
        unit = instrument["settings"][setting]
        value = float(value)
        self._step()
        if self.target.kind == "simulator":
            try:
                self.target.environment(f"{name}.{setting}", value)
            except Exception as err:  # noqa: BLE001 - the plant names what it can change
                raise SequenceError(f"the simulator cannot set {name}'s {setting}: {err}") from err
            return
        driver = self.drivers.get(name)
        if driver is not None and setting not in instrument["asked"]:
            try:
                driver.set(setting, value)
            except Exception as err:  # noqa: BLE001 - the driver says what went wrong
                raise SequenceError(f"{name}'s driver could not set its {setting} to {value:g} {unit}: {err}") from err
            self.ctx.log(f"{name}: {setting} set to {value:g} {unit} by its driver")
        elif not self.ctx.confirm(f"Set {name}'s {setting} to {value:g} {unit}, then confirm."):
            raise SequenceError(f"stopped: {name}'s {setting} was not set")

    @contextlib.contextmanager
    def capture(self, *labels):
        self._step()
        config = default_capture.load_default_capture(self.ctx.mission)
        paths = [self._path(label, "scope") for label in labels]
        channels = [{"label": live_label(p), "object": p.split("/")[-1], "unit": unit_of(p)} for p in paths]
        self.target.arm()
        self._open = {"step": None}
        try:
            yield
            self.target.wait(max(0.0, float(config["duration_s"]) - float(config["pretrigger_s"])))
            raw = self.target.capture()
        finally:
            step, self._open = self._open["step"], None
        _, before, after = step or (None, 0.0, 0.0)
        self.captures.append((config, channels, raw, before, after))

    def monitor(self, *labels):
        """The live bar outlines these values while the run lasts (frame 34)."""
        self._step()
        paths = [self._path(label, "values") for label in labels]
        self.monitored += [p for p in paths if p not in self.monitored]
        self._emit({"event": "monitor", "objects": paths})
        self._sample()

    def ask(self, question):
        self._step()
        if not self.ctx.confirm(question):
            raise SequenceError(f"stopped: the answer to \"{question}\" was No")

    def check(self, label, expected, tolerance, relative):
        """A value within a tolerance (Simulink's verify): a case of the record, passed or failed."""
        self._step()
        path = self._path(label, "values")
        measured = self._read(path)
        unit = unit_of(path)
        allowed = abs(expected) * tolerance / 100 if relative else tolerance
        shown = f"{tolerance:g} %" if relative else f"{tolerance:g} {unit}".rstrip()
        number = len(self.checks) + 1
        self.checks.append({"id": f"CHECK.{number}", "title": f"{label} is {expected:g} {unit} ± {shown}".replace("  ", " "),
                            "criterion": f"within ± {shown}", "measured": measured, "expected": expected,
                            "unit": unit, "passed": abs(measured - expected) <= allowed})
        verdict = "passed" if self.checks[-1]["passed"] else "failed"
        self.ctx.log(f"Check {label}: {measured:g} {unit} against {expected:g} ± {shown}, {verdict}")

    def report(self, name):
        """The sequence's record: each capture's curves and figures, then the checks."""
        self._step()
        cases, conditions, files = [], {}, {}
        for index, (config, channels, raw, before, after) in enumerate(self.captures):
            suffix = "" if index == 0 else f".{index + 1}"
            parts = default_capture.capture_parts(self.target, self.ctx, config, raw, channels, before, after, suffix)
            cases += parts[0]
            if index == 0:
                conditions = parts[1]
            files.update(parts[2])
        cases += self.checks
        if self.rows:
            files["live.csv"] = self._live_csv()
        if not cases:
            raise SequenceError(NOTHING_TO_REPORT)
        versions = {f"instrument: {n}": idn for n, idn in self.identities.items()}
        self.close()
        passed = self.ctx.record(f"{name}-{self.target.kind}", name.upper().replace("-", "_"), "L1", cases,
                                 conditions=conditions, files=files, versions=versions)
        self.ctx.log(f"Filed the record {name}-{self.target.kind}.")
        return passed

    def _live_csv(self):
        """What the live bar read during the run (frame 34: the record keeps the live bar's values too)."""
        paths = list(dict.fromkeys(p for _, values in self.rows for p in values))
        head = ["time_s"] + [f"{live_label(p)}_{unit_of(p)}".rstrip("_").replace("°C", "degC").replace("Ω", "Ohm") for p in paths]
        lines = [",".join(head)]
        for t, values in self.rows:
            lines.append(",".join([f"{t:.4f}"] + [f"{values[p]:.9g}" if isinstance(values.get(p), (int, float)) else ""
                                                  for p in paths]))
        return "\n".join(lines) + "\n"
