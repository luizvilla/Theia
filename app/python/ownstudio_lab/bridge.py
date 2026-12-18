# SPDX-License-Identifier: LGPL-2.1
"""The process the OwnStudio app talks to: one JSON object per line.

Requests on stdin:   {"id": 1, "method": "status", "params": {...}}
Answers on stdout:   {"id": 1, "result": ...}  or  {"id": 1, "error": "text"}
Events on stdout:    {"event": "log", "text": "..."}   (during a flash)

The bridge holds at most one ThingSet link, to one board picked by its USB
serial number. Methods:

status                        boards connected, and the open link if any
connect {serial_number}       open ThingSet on that board; read Build, Device and each Sensors/<name> (W9)
disconnect
get {path}                    read a path
update {group, values}        write {name: value} into a group
identity {mission}            the mission folder's source hash and pre-built manifest
tests {mission}                where the mission's validation stands (ownstudio_lab.testing.states)
design {mission, script, args} run design/<script>.py --json [args] in the mission; its JSON output
procedures {mission}           the procedures in tests/procedures/, read from their PROCEDURE (not run)
flash {manifest, serial_number?, mcumgr?}
                              close the link, flash, then link again once the new
                              firmware answers ThingSet (it takes a few seconds to boot)
watch {paths, period_s?}      read the groups holding these paths every period (0.1 s), one
                              request per group, as events {"event": "values", "t", "values",
                              "failed", "missing"?}; kept across disconnect and flash (W1)
unwatch                       stop reading; returns the loop's counts
watching                      the loop's counts (reads, failed, late, max_gap_s...)
calibration_plan {mission}     W6: each sensor's needs and points, and the board's Sensors group
sensor_store {sensor, gain, offset, date?}
                              store a correction with the converter off (refused >25 % from the devicetree)
sensor_restore {sensor, previous}
                              a failed check: the old calibration back (or the devicetree's: xForget)
board_restart                 !Device/xReset, then link again; the Sensors group
safety_clear                  W16: the PWM off, then !Safety/xClearFault; Core's answer and the Safety group
"""
import hashlib
import json
import math
import os
import pathlib
import re
import subprocess
import sys
import threading
import time

from . import flash as flashing
from . import testing
from . import capture
from . import instruments
from .boards import Board, find_boards
from .reading import DEFAULT_PERIOD_S, CsvRecorder, ReadingLoop
from .thingset import ThingSetError, find_thingset_port
from .stdio import private_stdin


class BridgeError(Exception):
    pass


class Bridge:
    def __init__(self, find=find_boards, open_link=find_thingset_port, flash=flashing.flash, emit=None,
                 sleep=time.sleep, open_console=None):
        self.find = find
        self.open_link = open_link
        self.flash_fn = flash
        self.emit = emit or (lambda event: None)
        self.sleep = sleep
        self.link = None
        self.linked = None
        self.lock = threading.RLock()     # one exchange on the link at a time: requests and the reading loop
        self.watched = None               # (paths, period_s) asked for by watch
        self.loop = None
        self.recorder = None              # W2: the live bar's CSV, fed by the reading loop
        self.open_console = open_console or _open_console
        self.serial = None                # W3: the serial data link of a classic example, on the console port

    # Methods ------------------------------------------------------------

    def status(self):
        boards = self.find()
        if self.linked:
            here = next((b for b in boards if b.serial_number == self.linked["serial_number"]), None)
            if here is None or here.in_bootloader:
                self.disconnect()
        if self.linked and self.link is not None:
            with self.lock:
                self.linked["safety"] = self._safety(self.link)     # W16: a fault latched since the last look
                self.linked["load"] = self._load(self.link)         # T3: the critical task's load since the last look
        return {"boards": [b.to_json() for b in boards], "link": self.linked}

    def connect(self, serial_number):
        if self.linked and self.linked["serial_number"] == serial_number:
            return self.linked
        self.disconnect()
        board = next((b for b in self.find() if b.serial_number == serial_number), None)
        if board is None:
            raise BridgeError(f"no board with serial number {serial_number} is connected")
        if board.in_bootloader:
            raise BridgeError("the board is in its bootloader: flash a firmware first")
        device, link = self.open_link(board)
        if link is None:
            raise BridgeError("no port of this board answers ThingSet: it is not running a mission firmware")
        with self.lock:
            self.link = link
            build = self._try(lambda: link.get("Build"))
            self.linked = {"serial_number": serial_number, "product": board.product, "port": device,
                           "build": build, "device": self._try(lambda: link.get("Device")),
                           "sensors": self._sensors(link), "safety": self._safety(link),
                           "load": self._load(link)}
        self._start_loop()
        return self.linked

    def disconnect(self):
        self._stop_loop()
        with self.lock:
            if self.link is not None:
                try:
                    self.link.close()
                except OSError:
                    pass
            self.link = None
            self.linked = None
        return None

    def get(self, path):
        with self.lock:
            return self._linked().get(path)

    def update(self, group, values):
        with self.lock:
            self._linked().update(group, values)
        return None

    def watch(self, paths, period_s=DEFAULT_PERIOD_S):
        paths = [str(p) for p in paths]
        if not paths:
            return self.unwatch()
        if not period_s or float(period_s) < 0.01:
            raise BridgeError("the reading period must be at least 0.01 s")
        self.watched = (paths, float(period_s))
        self._start_loop()
        return self.watching()

    def unwatch(self):
        counts = self.watching()
        self.watched = None
        self._stop_loop()
        return counts

    def watching(self):
        if self.loop is None:
            return {"running": False, "paths": self.watched[0] if self.watched else []}
        return {"running": self.loop.running, **self.loop.stats()}

    def record(self, file, columns):
        """W2: append every sample of the reading loop to a CSV (the live bar's ●), until stop_recording."""
        self.stop_recording()
        self.recorder = CsvRecorder(file, columns)
        return {"file": self.recorder.file, "rows": 0, "running": True}

    def stop_recording(self):
        recorder, self.recorder = self.recorder, None
        return {**recorder.close(), "running": False} if recorder else {"running": False}

    def recording(self):
        recorder = self.recorder
        return {"file": recorder.file, "rows": recorder.rows, "running": True} if recorder else {"running": False}

    def identity(self, mission):
        mission = pathlib.Path(mission)
        tool = mission / "tools" / "build_identity.py"
        sources = None
        if tool.is_file():
            result = subprocess.run([sys.executable, str(tool), "--json"], cwd=mission,
                                    capture_output=True, text=True, timeout=30)
            if result.returncode == 0:
                sources = json.loads(result.stdout)
        manifest_path = mission / "bin" / "manifest.json"
        prebuilt = json.loads(manifest_path.read_text()) if manifest_path.is_file() else None
        return {"sources": sources, "prebuilt": prebuilt}

    def identify_instrument(self, mission, part, driver):
        """W5: the Inspector's Test: the instrument's answer to *IDN? through the node's driver."""
        try:
            return {"identity": instruments.identify(pathlib.Path(mission), {"part": part, "driver": driver})}
        except instruments.InstrumentError as err:
            raise BridgeError(str(err)) from err

    def tests(self, mission):
        mission = pathlib.Path(mission)
        if not (mission / "tests" / "catalogue.yaml").is_file():
            raise BridgeError("this mission has no tests/catalogue.yaml")
        try:
            return testing.states(mission)
        except testing.CatalogueError as err:
            raise BridgeError(f"tests/catalogue.yaml: {err}") from err

    def design(self, mission, script, args=None):
        mission = pathlib.Path(mission)
        if not script.replace("_", "").isalnum():
            raise BridgeError(f"not a design script name: {script!r}")
        directories = [mission / "ownstudio" / "design", mission / "design"]
        path = next((folder / f"{script}.py" for folder in directories
                     if (folder / f"{script}.py").is_file()), None)
        if path is None:
            raise BridgeError(f"this setup or mission has no design/{script}.py")
        args = [str(a) for a in (args or [])]
        result = subprocess.run([sys.executable, str(path), "--json", *args], cwd=mission,
                                capture_output=True, text=True, timeout=120)
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip().splitlines()[-1:]
            raise BridgeError(f"design/{script}.py: {detail}")
        return json.loads(result.stdout)

    def procedures(self, mission):
        """The board's default capture, the setup's sequences and procedures (ownstudio/procedures/, W4), then
        tests/procedures/ (1.0 missions)."""
        mission = pathlib.Path(mission)
        default = capture.procedure_info(mission)
        found = [default] if default else []
        own = mission / "ownstudio" / "procedures"
        for path in sorted(own.glob("*.blockly")) if own.is_dir() else []:
            found.append(_sequence_info(path, f"ownstudio/procedures/{path.name}"))
        for folder in (own, mission / "tests" / "procedures"):
            for path in sorted(folder.glob("*.py")) if folder.is_dir() else []:
                info = _procedure_info(path, str(path.relative_to(mission)))
                if info:
                    found.append(info)
        return found

    def flash(self, manifest, serial_number=None, mcumgr=None):
        self.disconnect()
        self.serial_close()     # W3: the console takes the restart into the bootloader
        try:
            board = self.flash_fn(manifest, serial_number, mcumgr,
                                  log=lambda text: self.emit({"event": "log", "text": text}))
        except flashing.FlashError as err:
            raise BridgeError(str(err)) from err
        for _ in range(10):
            try:
                self.connect(board.serial_number)
                break
            except BridgeError:
                self.sleep(1.0)
        return board.to_json()

    # Plumbing -----------------------------------------------------------

    # W3 (frame 28): the serial data link ----------------------------------

    def _serial_code(self, mission, code=None):
        """W12: the window's code reading of a setup's serial link, kept for the calls that do not carry it."""
        codes = self.__dict__.setdefault("serial_codes", {})
        if code is not None:
            codes[mission] = code
        return codes.get(mission)

    def serial_describe(self, mission, code=None):
        from .serial_link import describe
        return describe(mission, code=self._serial_code(mission, code))

    def serial_reload(self, mission, code):
        """W12: the code reading changed (a save, a stub written): the commands, the gate and the columns follow."""
        from .serial_link import describe
        description = describe(mission, code=self._serial_code(mission, code))
        if self.serial is not None and getattr(self, "serial_mission", None) == mission:
            self.serial.reload(description)
        return description

    def serial_rename(self, mission, from_send, to_send):
        from .serial_link import rename_command
        try:
            rename_command(mission, from_send, to_send)
        except ValueError as err:
            raise BridgeError(str(err)) from err
        return self.serial_reload(mission, self._serial_code(mission))

    def serial_forget(self, mission, send):
        from .serial_link import forget_command
        forget_command(mission, send)
        return self.serial_reload(mission, self._serial_code(mission))

    def serial_open(self, mission, serial_number=None, code=None):
        """Open the board's console for a classic example's text and commands (beside ThingSet, on its own port)."""
        from .serial_link import SerialTextLink, describe
        self.serial_close()
        boards = [b for b in self.find() if not b.in_bootloader and (not serial_number or b.serial_number == serial_number)]
        if len(boards) != 1:
            raise BridgeError("connect exactly one board" if not serial_number else f"no board {serial_number} is connected")
        description = describe(mission, code=self._serial_code(mission, code))
        port = self.open_console(boards[0], description)
        self.serial = SerialTextLink(port, description, self._sample,
                                     lambda text: self.emit({"event": "serial_text", "text": text}),
                                     lambda event: self.emit({"event": "serial_capture", **event}), mission=mission)
        self.serial_mission = mission
        return {**description, "serial_number": boards[0].serial_number, "port": boards[0].console}

    def serial_send(self, send, confirmed=None):
        if self.serial is None:
            raise BridgeError("the serial link is not open")
        return self.serial.send(send, confirmed)

    def serial_mark(self, mission, send, power):
        """The person's answer to "does it switch the converter on?", kept in the setup from then on."""
        from .serial_link import describe, save_settings
        commands = describe(mission, code=self._serial_code(mission))["commands"]
        if not any(c["send"] == send and not c.get("gone") for c in commands):
            raise BridgeError(f"{send!r} is not one of this setup's commands")
        for c in commands:
            if c["send"] == send:
                c["kind"], c["marked_by"] = ("power" if power else "safe"), "person"
        return self.serial_save(mission, commands)

    def serial_save(self, mission, commands):
        """The person's commands as the tab shows them: their order, marks and own commands. Gives the new description."""
        from .serial_link import describe, save_settings
        save_settings(mission, commands)
        description = describe(mission, code=self._serial_code(mission))
        if self.serial is not None and getattr(self, "serial_mission", None) == mission:
            self.serial.reload(description)
        return description

    def serial_cancel_capture(self):
        """W13: drops the scope dump being received; nothing is saved."""
        if self.serial is not None:
            self.serial.cancel_capture()
        return None

    def serial_close(self):
        if self.serial is not None:
            self.serial.close()
            self.serial = None
        return None

    # W6 (frames 35-39): calibrate sensors -------------------------------------

    def calibration_plan(self, mission):
        """Frame 35: each sensor, what it needs, its points from the canvas, and what the board says of it
        (its Sensors group, W9), or why the board says nothing."""
        from . import calibration
        sensors, problem = None, None
        if self.link is None:
            problem = "no board linked: connect the board to read its calibration"
        else:
            # A real board answers ?Sensors with each sub-group as null: read each node (W10's bench session).
            try:
                with self.lock:
                    self.link.get("Sensors")
                    sensors = self._sensors(self.link)
            except ThingSetError as err:
                problem = f"this firmware does not publish its calibration (the Sensors group): {err}"
        return {**calibration.plan(mission, sensors), **({"problem": problem} if problem else {})}

    def sensor_store(self, sensor, gain, offset, date=None):
        """Frame 38: store a correction in the board's memory, with the converter off; refused more than 25 %
        from the devicetree's (Core2 #44). It is used from the next restart. Gives the sensor's node read back."""
        import datetime
        from . import calibration
        with self.lock:
            link = self._linked()
            if link.get("Converter/Mode"):
                raise BridgeError("the converter is on: the board never writes its memory while it switches")
            node = link.get(f"Sensors/{sensor}")
            refused = calibration.refusal({"gain": float(gain), "offset": float(offset), "worst_V": 0.0},
                                          float(node["rDefaultGain"]), float(node["rDefaultOffset"]))
            if refused:
                raise BridgeError(refused)
            link.update(f"Sensors/{sensor}", {"wGain": float(gain), "wOffset": float(offset),
                                              "wDate": date or datetime.date.today().isoformat()})
            link.execute(f"Sensors/{sensor}/xStore")
            return link.get(f"Sensors/{sensor}")

    def sensor_restore(self, sensor, previous):
        """Frame 39: a failed check puts the old values back: the old calibration stored again, or, when the board
        had none (the devicetree's in use), the stored one erased. Used from the next restart."""
        with self.lock:
            link = self._linked()
            if link.get("Converter/Mode"):
                raise BridgeError("the converter is on: the board never writes its memory while it switches")
            if previous.get("rOrigin") == "devicetree":
                link.execute(f"Sensors/{sensor}/xForget")
            else:
                link.update(f"Sensors/{sensor}", {"wGain": float(previous["rGain"]), "wOffset": float(previous["rOffset"]),
                                                  "wDate": previous.get("rDate") or ""})
                link.execute(f"Sensors/{sensor}/xStore")
            return link.get(f"Sensors/{sensor}")

    def board_restart(self, attempts=20, boot_s=2.5):
        """Frame 39: restart the board (Core applies a stored calibration at boot), then link again. Gives its
        Sensors group."""
        with self.lock:
            link = self._linked()
            serial_number = self.linked["serial_number"]
            try:
                link.execute("Device/xReset")
            except (ThingSetError, OSError):
                pass        # a board that restarts may not answer, or leave USB mid-answer (pyserial's SerialException)
        self.disconnect()
        self.sleep(boot_s)      # the firmware delays its boot by 1.5 s, then USB enumerates: linking sooner only queues requests
        for _ in range(attempts):
            try:
                self.connect(serial_number)
                break
            except BridgeError:
                self.sleep(1.0)
        with self.lock:
            return self._sensors(self._linked())

    def safety_clear(self):
        """W16 (frame 59): Core clears a latched fault only with the PWM off: Converter/Mode 0 first, then
        !Safety/xClearFault. Gives clearFault()'s code (0 cleared, -1 refused, -2 reboot only), Core's words
        (rClearResult) and the Safety group read again."""
        with self.lock:
            link = self._linked()
            link.update("Converter", {"Mode": 0})
            code = link.execute("Safety/xClearFault")
            safety = self._safety(link)
            if safety is None:
                raise BridgeError("this firmware does not publish Core's Safety group: rebuild it with a newer Core")
            return {"code": code, "result": link.get("Safety/rClearResult"), "safety": safety}

    def _read_group(self, group):
        with self.lock:
            if self.link is None:
                raise BridgeError("not connected to a board")
            # a real group read takes 14 ms: give up well before the 2 s a request may take
            return self.link.get(group, timeout=self.read_timeout)

    def _start_loop(self):
        self._stop_loop()
        if self.watched is None or self.link is None:
            return
        paths, period = self.watched
        self.read_timeout = max(0.25, 2.5 * period)
        self.loop = ReadingLoop(self._read_group, paths, self._sample,
                                period_s=period, errors=(ThingSetError, BridgeError, OSError, KeyError, ValueError))
        self.loop.start()

    def _sample(self, sample):
        self.emit({"event": "values", **sample})
        recorder = self.recorder
        if recorder is not None:
            recorder.write(sample)

    def _stop_loop(self):
        if self.loop is not None:
            self.loop.stop()
            self.loop = None

    def _linked(self):
        if self.link is None:
            raise BridgeError("not connected to a board")
        return self.link

    @classmethod
    def _sensors(cls, link):
        """W9 (Q296): each Sensors/<name> as the board publishes it, read with the link, so after every upload
        (flash links again). None when the firmware has no Sensors group. The functions (x...) are left out."""
        names = cls._try(lambda: link.get("Sensors"))
        if not isinstance(names, dict):
            return None
        sensors = {}
        for name, node in names.items():
            if not isinstance(node, dict):
                node = cls._try(lambda name=name: link.get(f"Sensors/{name}"))
            if isinstance(node, dict):
                sensors[name] = {key: value for key, value in node.items() if not key.startswith("x")}
        return sensors

    @classmethod
    def _safety(cls, link):
        """W16 (#118): Core's Safety group (Core-staging#190): the latched fault in Core's words, and whether only a
        reboot clears it. None when the firmware has no Safety group (a Core before it)."""
        try:
            node = link.get("Safety")
        except (ThingSetError, KeyError, OSError):
            return None
        if not isinstance(node, dict) or "rFault" not in node:
            return None
        return {"fault": str(node["rFault"]), "reboot": bool(node.get("rClearRefusedUntilReboot"))}

    @staticmethod
    def _try(read):
        try:
            return read()
        except ThingSetError:
            return None

    @staticmethod
    def _load(link):
        """T3 (ADR 0034): the firmware's built-in load objects (group Load): the worst and mean critical-task run since
        the last read, lost periods (cumulative) and the longest gap, in µs. None when the firmware has no Load group."""
        try:
            node = link.get("Load")
        except (ThingSetError, KeyError, OSError):
            return None
        if not isinstance(node, dict) or "rMaxTick_us" not in node:
            return None
        return {"max_us": node.get("rMaxTick_us"), "mean_us": node.get("rMeanTick_us"),
                "lost": node.get("rLostPeriods"), "gap_us": node.get("rMaxGap_us")}

    def handle(self, request):
        method = request.get("method")
        params = request.get("params") or {}
        if method not in ("status", "connect", "disconnect", "get", "update", "identity", "tests", "design", "procedures",
                          "flash", "watch", "unwatch", "watching", "record", "stop_recording", "recording",
                          "identify_instrument", "serial_describe", "serial_reload", "serial_rename", "serial_forget", "serial_cancel_capture", "serial_open", "serial_send", "serial_mark", "serial_save",
                          "serial_close", "calibration_plan", "sensor_store", "sensor_restore",
                          "board_restart", "safety_clear"):
            return {"id": request.get("id"), "error": f"unknown method {method!r}"}
        try:
            result = getattr(self, method)(**params)
        except (BridgeError, ThingSetError, OSError, TypeError, ValueError) as err:
            if isinstance(err, OSError):
                self.disconnect()  # the port went away: the board was unplugged or reset
            return {"id": request.get("id"), "error": str(err)}
        return {"id": request.get("id"), "result": result}


def _open_console(board, description):
    import serial
    return serial.Serial(board.console, description.get("baud", 115200), timeout=0.1)


def main():
    out = threading.Lock()       # the reading loop's events and the answers share stdout

    def emit(message):
        line = json.dumps(message) + "\n"
        with out:
            sys.stdout.write(line)
            sys.stdout.flush()

    bridge = _storyboard_bridge(emit) if os.environ.get("OWNSTUDIO_STORYBOARD_BOARD") else Bridge(emit=emit)
    for line in private_stdin():     # Windows rush: the pipe for this loop alone (ownstudio_lab.stdio)
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError as err:
            emit({"id": None, "error": f"bad request: {err}"})
            continue
        emit(bridge.handle(request))
    bridge.disconnect()


class _StoryboardLink:
    """Deterministic ThingSet values for UI captures; enabled only by the shot harness.

    The groups carry the names a Twist's firmware publishes (fakes.TWIST_GROUPS). For the reading
    loop's off-path runs: OWNSTUDIO_STORYBOARD_READ_MS delays every read (a real group read takes
    14 ms), OWNSTUDIO_STORYBOARD_READ_FAIL_EVERY=n makes every n-th read fail with no answer."""
    def __init__(self, source_hash, high, serial="STORYBOARD", read_ms=0.0, fail_every=0, sleep=time.sleep, setup=None):
        # K5: a fake flash (OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1) leaves STORYBOARD_FLASHED in the setup; the board
        # then reports the setup's build as of that flash, as a real board reports the image it was given
        self.setup, self.flashed_at = setup, None
        # T3: the Load group exists only when the setup has code to read the load from
        self.has_load = setup is not None and (setup / "src").is_dir() and not os.environ.get("OWNSTUDIO_STORYBOARD_NO_LOAD")
        self.groups = {
            "Build": {"rCommit": "storyboard", "rDirty": False, "rSourceHash": source_hash},
            "Device": {"cManufacturer": "OwnTech Technologies", "cType": "TWIST", "cHardwareVersion": "v1.4.2",
                       "cFirmwareVersion": f"storyboard {serial}"},
            "Measurements": {"rV1Low_V": 0.0, "rV2Low_V": 0.0, "rVHigh_V": high, "rI1Low_A": 0.0, "rI2Low_A": 0.0,
                             "rIHigh_A": 0.0, "rTemp1_degC": 25.0, "rTemp2_degC": 25.0, "rDuty": 0.0},
            "Converter": {"Mode": 0, "wVoltageRef_V": 12.0},
        }
        from .fakes import FakeSensors
        self.sensors = FakeSensors(switching=lambda: bool(self.groups["Converter"].get("Mode")))   # W6
        from .fakes import FakeSafety
        self.safety = FakeSafety(switching=lambda: bool(self.groups["Converter"].get("Mode")))     # W16
        self.read_s, self.fail_every, self.sleep = read_ms / 1000.0, int(fail_every), sleep
        self.reads = 0

    def load(self):
        """T3: the fake firmware's Load group, from the setup's code as it is now (the fake TIMING firmware's numbers
        for the present Mode), so a change in the code moves the gauge (frames T-1, T-2)."""
        from .timing import FakeTimingFirmware
        fake = FakeTimingFirmware(self.setup)
        fake.groups["Converter"]["Mode"] = self.groups["Converter"].get("Mode", 0)
        state = fake._state("live", 1)
        return {"rMaxTick_us": state["total"]["worst_us"], "rMeanTick_us": state["total"]["mean_us"],
                "rLostPeriods": 0, "rMaxGap_us": 100.4}

    def get(self, path, timeout=None):
        if path.partition("/")[0] == "Load" and not self.has_load:
            raise KeyError(path)        # no Load group: answered at once, not a read (the reading loop's counts stay its own)
        self.reads += 1
        if self.read_s:
            self.sleep(self.read_s)
        if self.fail_every and self.reads % self.fail_every == 0:
            raise ThingSetError(None, f"no prompt after '?{path}' (storyboard read {self.reads} fails on purpose)")
        group, _, name = path.partition("/")
        if group == "Sensors":
            return self.sensors.get(name)
        if group == "Safety":
            return self.safety.get(name)
        if group == "Load":
            values = self.load()
            return values[name] if name else values
        if group == "Build":
            from .timing import _fake_board_state
            held = _fake_board_state(self.setup).get("build") if self.setup is not None else None
            if held:                # T7: the build a Timing check put on the board
                return held[name] if name else dict(held)
            self.take_flash()
        values = self.rippled(group)
        return values[name] if name else values

    def take_flash(self):
        mark = self.setup / STORYBOARD_FLASHED if self.setup else None
        try:
            at = mark.stat().st_mtime_ns if mark else None
        except OSError:
            return
        if at != self.flashed_at:
            self.flashed_at = at
            self.groups["Build"]["rSourceHash"] = _storyboard_hash(self.setup)

    def rippled(self, group):
        """W2: measurements carry a small ripple, as a real sensor's, so the live bar's last 10 s are not a flat line
        (V_HIGH ±0.07 %, ±0.02 V at 29.9 V, and the temperatures ±0.05 °C: too small to change any value the checklist
        or a frame prints)."""
        values = dict(self.groups[group])
        if group == "Measurements":
            values = self.sensors.measurements(values)
            phase = time.monotonic()
            values["rVHigh_V"] = round(values["rVHigh_V"] * (1 + 0.0007 * math.sin(phase * 1.7)), 4)
            for i, name in enumerate(("rTemp1_degC", "rTemp2_degC")):
                values[name] = round(values[name] + 0.05 * math.sin(phase * 0.5 + i), 3)
        return values

    def update(self, group, values):
        if group.startswith("Sensors/"):
            self.sensors.update(group.split("/", 1)[1], values)
            return
        self.groups.setdefault(group, {}).update(values)

    def execute(self, path, args=None):
        """W6: !Sensors/<name>/xStore and !Device/xReset (the bridge then links again, as after a restart)."""
        from .fakes import FakeSensorError
        try:
            if path.startswith("Sensors/") and path.endswith("/xStore"):
                self.sensors.store(path.split("/")[1])
            elif path.startswith("Sensors/") and path.endswith("/xForget"):
                self.sensors.forget(path.split("/")[1])
            elif path == "Safety/xClearFault":
                return self.safety.clear()
            elif path == "Device/xReset":
                self.groups["Converter"]["Mode"] = 0
                self.sensors.reset()
                self.safety.reset()
            else:
                raise FakeSensorError(f"Not Found: {path}")
        except FakeSensorError as err:
            raise ThingSetError(0xA3 if "Forbidden" in str(err) else 0xA4, str(err)) from err

    def close(self):
        pass


# F19, as node/build-service.ts's GENERATED_CORE_LINES: lines PlatformIO writes into Core's own files.
_GENERATED_CORE_LINES = {
    "zephyr/CMakeLists.txt": lambda text: "\n".join(l for l in text.split("\n") if not re.match(r"^\s*set\((BOARD|SHIELD) ", l)),
    "zephyr/boards/owntech/spin/spin.dts": lambda text: text.replace("zephyr,console = &cdc_acm_uart0;", "zephyr,console = &lpuart1;", 1),
}


def storyboard_source_hash(setup: pathlib.Path) -> str | None:
    """The setup's sources hashed exactly as node/build-service.ts's setupBuildIdentity does, so the
    storyboard's fake board truthfully reports the sources it stands in for. None outside a git repository."""
    source_paths = ["src", "platformio.ini", "zephyr", "owntech", "libs"]
    result = subprocess.run(["git", "-C", str(setup), "ls-files", "-co", "--exclude-standard", "--", *source_paths],
                            capture_output=True, text=True, timeout=30)
    if result.returncode != 0:
        return None
    digest = hashlib.sha256()
    for relative in sorted(filter(None, result.stdout.splitlines())):
        path = setup / relative
        if path.is_file() and not path.is_symlink():
            name = relative.replace(os.sep, "/")
            digest.update(name.encode())
            digest.update(b"\0")
            generated = _GENERATED_CORE_LINES.get(name)
            digest.update(generated(path.read_text(encoding="utf-8")).encode() if generated else path.read_bytes())
            digest.update(b"\0")
    return digest.hexdigest()[:16]


STORYBOARD_FLASHED = pathlib.Path(".pio") / "ownstudio" / "storyboard-flashed"


def _storyboard_hash(setup):
    """The build a storyboard board reports: the setup's, as its build identity computes it."""
    manifest = setup / ".pio" / "ownstudio" / "manifest.json"
    source_hash = "storyboard"
    if manifest.is_file():
        source_hash = json.loads(manifest.read_text()).get("build", {}).get("source_hash", source_hash)
    else:
        identity = setup / "tools" / "build_identity.py"
        if identity.is_file():
            result = subprocess.run([sys.executable, str(identity), "--json"], cwd=setup,
                                    capture_output=True, text=True, timeout=30)
            if result.returncode == 0:
                source_hash = (json.loads(result.stdout) or {}).get("source_hash", source_hash)
        else:
            source_hash = storyboard_source_hash(setup) or source_hash
    return source_hash


def _storyboard_bridge(emit):
    setup = pathlib.Path(os.environ.get("OWNSTUDIO_STORYBOARD_SETUP", "."))
    source_hash = _storyboard_hash(setup)
    high = float(os.environ.get("OWNSTUDIO_STORYBOARD_HIGH", "0.2"))
    product = os.environ.get("OWNSTUDIO_STORYBOARD_PRODUCT", "TWIST_V1_4_2")
    # F8: OWNSTUDIO_STORYBOARD_BOARDS=SPIN-A,SPIN-B stands in for several Spins plugged in at once.
    serials = [s for s in os.environ.get("OWNSTUDIO_STORYBOARD_BOARDS", "STORYBOARD").split(",") if s]
    boards = [Board(serial, product, {"1.2": f"storyboard-{serial}"}) for serial in serials]
    # T7: .pio/ownstudio/storyboard-unplugged stands in for the USB cable pulled: no board while it exists.
    unplugged = setup / ".pio" / "ownstudio" / "storyboard-unplugged"
    return Bridge(find=lambda: [] if unplugged.exists() else list(boards),
                  open_link=lambda board: (f"storyboard-{board.serial_number}", _StoryboardLink(
                      source_hash, high, board.serial_number, setup=setup,
                      read_ms=float(os.environ.get("OWNSTUDIO_STORYBOARD_READ_MS", "0")),
                      fail_every=int(os.environ.get("OWNSTUDIO_STORYBOARD_READ_FAIL_EVERY", "0")))),
                  emit=emit, open_console=lambda board, description: _fake_console(description, high))



def _fake_console(description, high):
    from .serial_link import FakeExamplePort
    return FakeExamplePort(description, high=high, log=os.environ.get("OWNSTUDIO_STORYBOARD_SERIAL_LOG") or None)


def _literal(node):
    """A PROCEDURE dict's value; a name (TWIN, from a generated sequence) reads as None."""
    import ast
    def strip(n):
        if isinstance(n, ast.Name):
            return ast.Constant(value=None)
        for field, value in ast.iter_fields(n):
            if isinstance(value, list):
                setattr(n, field, [strip(v) if isinstance(v, ast.AST) else v for v in value])
            elif isinstance(value, ast.AST):
                setattr(n, field, strip(value))
        return n
    return ast.literal_eval(strip(node))


def _procedure_info(path, relative):
    import ast
    try:
        tree = ast.parse(path.read_text())
    except SyntaxError as err:
        return {"path": relative, "title": path.stem, "problem": f"syntax error: {err}"}
    meta = None
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "PROCEDURE" for t in node.targets):
            try:
                meta = _literal(node.value)
            except ValueError:
                meta = None
    if not isinstance(meta, dict):
        return None
    return {"path": relative, "title": meta.get("title", path.stem),
            "targets": meta.get("targets", []), "tests": meta.get("tests", []),
            "level": meta.get("level", ""), "power_on": bool(meta.get("power_on")), "needs": capture.needs_of(meta),
            "doc": (ast.get_docstring(tree) or "").split("\n\n")[0]}


def _sequence_info(path, relative):
    """A sequence drawn in blocks (W4): run from its own tab, which generates its procedure."""
    def walk(block):
        while block:
            yield block
            inner = (block.get("inputs") or {}).get("STEPS", {}).get("block")
            yield from walk(inner)
            block = (block.get("next") or {}).get("block")
    info = {"path": relative, "title": path.stem, "targets": ["board", "simulator"], "tests": [], "level": "L1",
            "power_on": False, "doc": "A sequence in blocks.", "sequence": True,
            # ADR 0039 says a sequence's needs come from its blocks; until its blocks say what they need, a sequence
            # needs what the capture needs (its source on HIGH and a load).
            "needs": capture.needs_of(None)}
    try:
        blocks = (json.loads(path.read_text()).get("blocks") or {}).get("blocks") or []
    except (OSError, ValueError) as err:
        return {**info, "problem": f"cannot read it: {err}"}
    top = next((b for b in blocks if b.get("type") == "ownstudio_seq"), None)
    if top is None:
        return {**info, "problem": "it holds no sequence"}
    fields = (top.get("extraState") or {}).get("fields") or {}
    info["title"] = fields.get("title") or path.stem
    info["power_on"] = any(b.get("type") == "ownstudio_power" for b in walk(top))
    return info


if __name__ == "__main__":
    main()
