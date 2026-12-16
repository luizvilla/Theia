# SPDX-License-Identifier: LGPL-2.1
"""A fake board for tests and demonstrations: a ThingSet link that answers like
a mission firmware with the firmware scope, its values taken from a simulator
harness (anything with get, update, advance and now).

    link = SimulatedBoardLink(harness)
    target = fake_board_target(harness)        # a BoardTarget whose time is simulated

Records made with it say so (serial number "FAKE", commit "fake"). They must
never be filed in a mission's campaigns: use a copy of the mission.
"""
from __future__ import annotations

import datetime
import json
import os
import pathlib
import time

from .target import BoardTarget

SCOPE_CHANNELS = ("rV1Low_V", "rI1Low_A", "rVHigh_V", "rDuty", "wVoltageRef_V")
# The names a Twist's mission firmware publishes, in its order (read from Twist ...0046 on 2026-12-08,
# tests/data/twist_0046_names.json). Every fake answers with these, so fake and real boards give the same names (W1).
TWIST_GROUPS = {
    "Measurements": ("rV1Low_V", "rV2Low_V", "rVHigh_V", "rI1Low_A", "rI2Low_A", "rIHigh_A",
                     "rTemp1_degC", "rTemp2_degC", "rDuty"),
    "Converter": ("Mode", "wVoltageRef_V"),
    "Build": ("rCommit", "rDirty", "rSourceHash"),
    "Device": ("cManufacturer", "cType", "cHardwareVersion", "cFirmwareVersion"),
}
IDLE, ARMED, RECORDING, READY = 0, 1, 2, 3

# W6: each sensor's devicetree calibration on a Twist 1.4.2 (default-gain, default-offset in
# twist_v1_4_2.overlay, tests/data/core), and the data object that publishes its value.
TWIST_SENSORS = {
    "V1_LOW": (0.045, -92.203, "rV1Low_V"), "V2_LOW": (0.045, -92.203, "rV2Low_V"),
    "V_HIGH": (0.029964, 0.0, "rVHigh_V"), "I1_LOW": (0.005, -10.0, "rI1Low_A"),
    "I2_LOW": (0.005, -10.0, "rI2Low_A"), "I_HIGH": (0.005, -10.0, "rIHigh_A"),
}


class FakeSensorError(Exception):
    pass


class FakeSensors:
    """The calibration a fake Twist keeps in its memory, behind W9's `Sensors` group (calibration.py).

    OWNSTUDIO_STORYBOARD_SENSORS names a JSON file that stands for the board's memory, shared by the bridge's
    fake and each run's: {"errors": {"V1_LOW": [1.03, -0.4]}, "stored": {"V1_LOW": {"gain", "offset", "date",
    "origin"}}}. An error [k, c] makes the sensor read k * v + c with the devicetree's calibration in use
    (frame 35's V_LOW1: 3 % high, 0.4 V low). Without the file, every sensor reads true and nothing is kept.
    A stored calibration is used from the next restart (Core applies it at boot)."""

    def __init__(self, path=None, switching=lambda: False):
        path = path if path is not None else os.environ.get("OWNSTUDIO_STORYBOARD_SENSORS")
        self.path = pathlib.Path(path) if path else None
        self.switching = switching
        self.state = {"errors": {}, "stored": {}}
        self.staged = {}
        self.reset()

    def _load(self):
        if self.path and self.path.is_file():
            data = json.loads(self.path.read_text() or "{}")
            self.state = {"errors": data.get("errors") or {}, "stored": data.get("stored") or {}}

    def reset(self):
        """A restart: the memory read again, its calibrations put in use."""
        self._load()
        self.in_use = {name: dict(self.state["stored"].get(name) or {"gain": g, "offset": o, "origin": "devicetree", "date": ""})
                       for name, (g, o, _) in TWIST_SENSORS.items()}
        self.staged = {}

    def _true(self, name):
        gain, offset, _ = TWIST_SENSORS[name]
        k, c = (self.state["errors"].get(name) or (1.0, 0.0))
        return gain / k, (offset - c) / k

    def reading(self, name, value):
        """What the board publishes for a true value, through the calibration in use."""
        true_gain, true_offset = self._true(name)
        use = self.in_use[name]
        return use["gain"] * (value - true_offset) / true_gain + use["offset"]

    def measurements(self, values):
        if not self.state["errors"] and not self.state["stored"]:
            return values       # every sensor true and the devicetree's in use: the values as they are
        out = dict(values)
        for name, (_, _, item) in TWIST_SENSORS.items():
            if item in out:
                out[item] = self.reading(name, float(out[item]))
        return out

    def node(self, name):
        gain, offset, _ = TWIST_SENSORS[name]
        use, stored = self.in_use[name], self.state["stored"].get(name)
        memory = stored or {"gain": gain, "offset": offset, "date": ""}
        if stored is None:
            status = "none stored: the devicetree's in use" if use.get("origin") == "devicetree" \
                else "erased: the devicetree's in use after a restart"
        elif stored["gain"] == use["gain"] and stored["offset"] == use["offset"] and use.get("origin") != "devicetree":
            status = "in use"
        else:
            status = "stored: in use after a restart"
        return {"rGain": use["gain"], "rOffset": use["offset"], "rDefaultGain": gain, "rDefaultOffset": offset,
                "rOrigin": use.get("origin", "user"), "rDate": use.get("date", ""), "rStatus": status,
                "wGain": memory["gain"], "wOffset": memory["offset"], "wDate": memory.get("date", "")}

    def get(self, rest):
        name, _, item = rest.partition("/")
        if not name:
            return {n: self.node(n) for n in TWIST_SENSORS}
        if name not in TWIST_SENSORS:
            raise FakeSensorError(f"Not Found: Sensors/{name}")
        node = self.node(name)
        return node[item] if item else node

    def update(self, name, values):
        if name not in TWIST_SENSORS:
            raise FakeSensorError(f"Not Found: Sensors/{name}")
        self.staged.setdefault(name, {}).update(values)

    def store(self, name):
        """!Sensors/<name>/xStore: the staged values into the memory. Refused while the converter switches
        (the board never writes its memory then: W9, kernel liveness)."""
        if self.switching():
            raise FakeSensorError("Forbidden: the converter is on; switch it off before storing a calibration")
        staged = self.staged.pop(name, {})
        if "wGain" not in staged or "wOffset" not in staged:
            raise FakeSensorError("Bad Request: write wGain and wOffset before xStore")
        self.state["stored"][name] = {"gain": float(staged["wGain"]), "offset": float(staged["wOffset"]),
                                      "date": str(staged.get("wDate") or datetime.date.today().isoformat()),
                                      "origin": "user"}
        self._save()

    def forget(self, name):
        """!Sensors/<name>/xForget: the memory's calibration erased, the devicetree's used from the next restart."""
        if self.switching():
            raise FakeSensorError("Forbidden: the converter is on; switch it off before changing a calibration")
        self.state["stored"].pop(name, None)
        self._save()

    def _save(self):
        if self.path:
            self.path.write_text(json.dumps(self.state, indent=1))


# W16 (#118): Core's sensor names in a fault's text (sensors.dtsi), and the comparator each one's hardware trip uses.
TWIST_TRIPS = {"I1_LOW": ("rI1Low_A", 3, 1), "I2_LOW": ("rI2Low_A", 4, 2), "I_HIGH": ("rIHigh_A", 5, 3),
               "V1_LOW": ("rV1Low_V", 1, 4), "V2_LOW": ("rV2Low_V", 2, 5), "V_HIGH": ("rVHigh_V", 7, 6)}
NO_FAULT = "no fault"


class FakeSafety:
    """Core's latched fault behind its ThingSet group `Safety` (Core-staging#173, #190), for a fake Twist.

    OWNSTUDIO_STORYBOARD_SAFETY names a JSON file that stands for the board's latch, shared by the bridge's fake
    and each run's: {"fault": "I1_LOW"} latches a hardware trip of that sensor's high limit; "cause": true keeps it
    there (a clear is refused, Core's "the cause is still there"); "reboot": true makes it a repeat fault that only a
    reboot clears; "trips": {"I1_LOW": 1.0} trips a run when that measurement goes above the value. The texts are
    Core's own (safety_supervision.c, safety_clear_text.c). Without the file, nothing ever trips."""

    def __init__(self, path=None, switching=lambda: False):
        path = path if path is not None else os.environ.get("OWNSTUDIO_STORYBOARD_SAFETY")
        self.path = pathlib.Path(path) if path else None
        self.switching = switching
        self.result = ""
        self.state = {}
        self._load()

    def _load(self):
        if self.path and self.path.is_file():
            self.state = json.loads(self.path.read_text() or "{}")

    def _save(self):
        if self.path:
            self.path.write_text(json.dumps(self.state, indent=1))

    @property
    def latched(self):
        self._load()
        return bool(self.state.get("fault"))

    def text(self):
        """safety_supervision_describe(): the console's sentence, with Core's hint on how to clear it."""
        self._load()
        sensor = self.state.get("fault")
        if not sensor:
            return NO_FAULT
        _, comp, flt = TWIST_TRIPS.get(sensor, ("", 0, 0))
        hint = "; repeat fault after a clear: reboot required" if self.state.get("reboot") else "; clear: PWM off, clearFault()"
        return f"hardware trip: {sensor} high limit (COMP{comp}->FLT{flt}){hint}"

    def group(self):
        return {"rFault": self.text(), "rClearRefusedUntilReboot": bool(self.latched and self.state.get("reboot")),
                "rClearResult": self.result}

    def get(self, name):
        node = self.group()
        return node[name] if name else node

    def clear(self):
        """!Safety/xClearFault: clearFault()'s code (0, -1 refused, -2 reboot only) and rClearResult's words."""
        before = self.text()
        if before == NO_FAULT:
            code, self.result = 0, "no fault to clear"
        elif self.switching():
            code, self.result = -1, "refused: a PWM output is still enabled; turn the PWM off, then clear"
        elif self.state.get("reboot"):
            code, self.result = -2, f"refused until a reboot ({before}): reset or power-cycle the board"
        elif self.state.get("cause"):
            code, self.result = -1, f"refused: the cause is still there ({before}); bring it back inside its limit, then clear"
        else:
            code, self.result = 0, "cleared"
            self.state.pop("fault", None)
            self._save()
        return code

    def watch(self, measurements):
        """A run's sample: latch a trip when a measurement goes above its "trips" value. True when it trips now."""
        if self.latched:
            return False
        for sensor, limit in (self.state.get("trips") or {}).items():
            item = TWIST_TRIPS[sensor][0]
            if item in measurements and abs(float(measurements[item])) > float(limit):
                self.state["fault"] = sensor
                self._save()
                return True
        return False

    def reset(self):
        """A restart: Core keeps a latched fault in its backup registers, so it stays; a repeat fault's reboot
        requirement is met, and the next clear may be accepted."""
        self._load()
        if self.state.pop("reboot", None) is not None:
            self._save()


class FakeBoard:
    serial_number = "FAKE"
    product = "fake board (simulator behind a ThingSet link)"


class StoryboardHarness:
    """Small deterministic converter used only when the shot harness opts in."""
    def __init__(self, high=29.9, tau=0.008):
        self.t, self.v, self.i = 0.0, 0.0, 0.0
        self.mode, self.ref, self.high, self.tau = 0, 10.0, high, tau
        self.duty = 0.0             # W6: Mode 2, the duty set directly (the control loop off)
        self.trace = []

    def get(self, group):
        if group == "Converter":
            return {"Mode": self.mode, "wVoltageRef_V": self.ref, "wDuty": self.duty}
        if group == "Measurements":
            duty = self.duty if self.mode == 2 else self.v / self.high if self.high else 0.0
            return {"rV1Low_V": self.v, "rV2Low_V": 0.0, "rVHigh_V": self.high, "rI1Low_A": self.i, "rI2Low_A": 0.0,
                    "rIHigh_A": self.i * duty, "rTemp1_degC": 25.0, "rTemp2_degC": 25.0, "rDuty": duty}
        raise KeyError(group)

    def update(self, group, values):
        if group != "Converter":
            raise KeyError(group)
        self.mode = int(values.get("Mode", self.mode))
        self.ref = float(values.get("wVoltageRef_V", self.ref))
        self.duty = float(values.get("wDuty", self.duty))

    def advance(self, seconds):
        for _ in range(max(1, int(round(seconds / 1e-4)))):
            wanted = self.duty * self.high if self.mode == 2 else self.ref if self.mode else 0.0
            previous = self.v
            self.v += (wanted - self.v) * 1e-4 / self.tau
            self.i = 0.25 + (self.v - previous) * 8.0 if self.mode else 0.0
            self.t += 1e-4
            self.trace.append((self.t, self.v))

    def now(self):
        return self.t

    def capture(self):
        t, v = zip(*self.trace) if self.trace else ((), ())
        self.trace = []
        return {"t": list(t), "rV1Low_V": list(v)}

    def identity(self):
        return {"model": "storyboard first order", "tau_s": self.tau}


class SimulatedBoardLink:
    """The mission firmware's data objects and Scope group, over a simulator harness."""

    def __init__(self, harness, length=1024, pretrigger=205, period_s=1e-4, channels=SCOPE_CHANNELS,
                 offsets=None, sensors=None):
        self.harness = harness
        self.sensors = sensors if sensors is not None else FakeSensors(switching=self._switching)
        self.safety = FakeSafety(switching=self._switching)        # W16
        self.period = period_s
        self.offsets = dict(offsets or {})      # sensor errors to play with: {"rV1Low_V": -0.1}
        self.scope = {"wArm": 0, "rState": IDLE, "rLength": length, "rPretrigger": pretrigger,
                      "rPeriod_s": period_s, "rChannels": ",".join(channels), "wChunk": 0, "rData": [0.0] * 64}
        self.build = {"rCommit": "fake", "rDirty": False, "rSourceHash": "fake"}
        self.writes, self.closed = [], False
        self._samples = []                      # one list of channel values per period
        self._trigger_index = None
        self._capture = None

    # ThingSet link surface ------------------------------------------------------

    def get(self, path="", timeout=None):
        group, _, name = path.partition("/")
        if group == "Scope":
            node = self.scope
        elif group == "Build":
            node = self.build
        elif group == "Sensors":
            return self.sensors.get(name)
        elif group == "Safety":
            return self.safety.get(name)
        else:
            node = dict(self.harness.get(group))
            if group == "Measurements":
                node = self.sensors.measurements(node)
            for key, offset in self.offsets.items():
                if key in node:
                    node[key] += offset
        return node[name] if name else dict(node)

    def update(self, group, values):
        self.writes.append((group, dict(values)))
        if group.startswith("Sensors/"):
            self.sensors.update(group.split("/", 1)[1], values)
            return
        if group == "Scope":
            if values.get("wArm") in (1, 2):
                self.scope["rState"], self._capture = ARMED, None
                self._trigger_index = len(self._samples) if values["wArm"] == 2 else None
                if self._trigger_index is not None:
                    self.scope["rState"] = RECORDING
            if "wChunk" in values:
                self.scope["wChunk"] = int(values["wChunk"])
                self._fill()
            return
        if group == "Converter" and self.scope["rState"] == ARMED:
            self._trigger_index, self.scope["rState"] = len(self._samples), RECORDING
        if group == "Converter" and self.safety.latched:
            values = {**values, "Mode": 0}      # W16: Core keeps the PWM off while a fault is latched
        self.harness.update(group, values)

    def execute(self, path):
        """W6: !Sensors/<name>/xStore and !Device/xReset."""
        self.writes.append((path, None))
        if path.startswith("Sensors/") and path.endswith("/xStore"):
            self.sensors.store(path.split("/")[1])
        elif path.startswith("Sensors/") and path.endswith("/xForget"):
            self.sensors.forget(path.split("/")[1])
        elif path == "Safety/xClearFault":
            return self.safety.clear()
        elif path == "Device/xReset":
            self.harness.update("Converter", {"Mode": 0})
            self.sensors.reset()
            self.safety.reset()
        else:
            raise FakeSensorError(f"Not Found: {path}")

    def _switching(self):
        return bool(self.harness.get("Converter").get("Mode"))

    def close(self):
        self.closed = True

    # Simulated time -------------------------------------------------------------

    def now(self):
        return self.harness.now()

    def advance(self, seconds):
        """Run the harness one sampling period at a time, recording what the scope would."""
        for _ in range(max(1, int(round(seconds / self.period)))):
            self.harness.advance(self.period)
            self._sample()

    def _sample(self):
        names = self.scope["rChannels"].split(",")
        values = {**self.get("Measurements"), **self.get("Converter")}
        if self.safety.watch(values):
            self.harness.update("Converter", {"Mode": 0})     # W16: the comparator trips: the PWM goes off at once
        self._samples.append([float(values.get(n, 0.0)) for n in names])
        length, pre = self.scope["rLength"], self.scope["rPretrigger"]
        if self.scope["rState"] == RECORDING and len(self._samples) - self._trigger_index >= length - pre:
            first = self._trigger_index - pre
            window = self._samples[max(0, first):self._trigger_index + length - pre]
            window = [window[0]] * (length - len(window)) + window     # a fresh scope repeats its first sample
            self._capture = [row[c] for c in range(len(names)) for row in window]
            self.scope["rState"] = READY
        if self.scope["rState"] not in (ARMED, RECORDING) and len(self._samples) > 2 * length:
            self._samples = self._samples[-length:]

    def _fill(self):
        first = self.scope["wChunk"] * 64
        data = self._capture or []
        self.scope["rData"] = [data[i] if i < len(data) else 0.0 for i in range(first, first + 64)]


def fake_board_target(harness, guard=None, pace=0.0, **link_options) -> BoardTarget:
    """A BoardTarget over SimulatedBoardLink, whose wait() advances simulated time. pace: real seconds spent per
    simulated second (W2's test switches workbenches during a run; 0, the default, runs as fast as it can)."""
    link = SimulatedBoardLink(harness, **link_options)

    def sleep(seconds):
        link.advance(seconds)
        if pace:
            time.sleep(seconds * pace)
    return BoardTarget(FakeBoard(), link, guard, sleep=sleep, clock=link.now)
