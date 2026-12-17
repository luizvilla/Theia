# SPDX-License-Identifier: LGPL-2.1
"""V9 (Q255, ADR 0028): the simulator obeys setup_routine().

What main.cpp's setup_routine() sets is read by OwnStudio's one C++ reader (tree-sitter, ADR 0027), the
one that shows it on the canvas (V5): ``read-setup-cli.js`` in ``@ownstudio/core``, run with Node. Its
reading becomes the simulation's settings: the control period (the C-Block), the switching frequency,
each leg's dead time and phase shift (the PWM adapter). A setting the code does not make is the board's.

What the plant cannot model is refused with one sentence naming its line (a refusal is better than a
wrong curve): boost, current mode, a value the code calculates, no control task, no setup_routine().

    python -m ownstudio_lab.setup_code <setup>             # JSON: the settings, or the refusal
    python -m ownstudio_lab.setup_code --control <setup>   # JSON: does control.cpp compile for the simulator
"""
from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass, field

HERE = pathlib.Path(__file__).resolve().parent
CLI = HERE.parents[1] / "packages" / "ownstudio-core" / "lib" / "node" / "read-setup-cli.js"
LEGS = ("LEG1", "LEG2")
SIMULATED = "Buck, one leg or both, is."
WHAT = {"period": "control period", "frequency": "switching frequency", "deadTime": "dead time", "phaseShift": "phase shift"}


class SetupCodeError(RuntimeError):
    """main.cpp could not be read (no Node, no reader): the message is for the user."""


@dataclass
class Settings:
    """What the simulator takes from setup_routine(), each value in SI units."""
    control_period_s: float
    frequency_hz: float
    dead_time_s: dict = field(default_factory=dict)     # leg -> (rising, falling)
    phase_shift_deg: dict = field(default_factory=dict)   # leg -> degrees
    legs: list = field(default_factory=list)              # the legs setup_routine() sets up in buck
    origin: dict = field(default_factory=dict)            # setting -> "main.cpp:N" or "the board's default"

    def to_json(self) -> dict:
        return asdict(self)


def read_reading(mission: pathlib.Path) -> dict:
    """setup_routine() of the setup's src/main.cpp, as the canvas reads it (V5's SetupReading)."""
    node = os.environ.get("OWNSTUDIO_NODE") or shutil.which("node")
    cli = pathlib.Path(os.environ.get("OWNSTUDIO_SETUP_READER") or CLI)
    if not node:
        raise SetupCodeError("the simulator reads setup_routine() with Node, and none was found (OWNSTUDIO_NODE)")
    if not cli.is_file():
        raise SetupCodeError(f"the simulator's reader of setup_routine() is missing: {cli}")
    main = pathlib.Path(mission) / "src" / "main.cpp"
    # Node and tree-sitter take about 0.7 s to start: a Design sheet runs at each slider move, so the reading is kept
    # beside the build (.pio, ignored by git) for the main.cpp it was read from, the reader and its version.
    key = hashlib.sha256(main.read_bytes() if main.is_file() else b"").hexdigest() + ":" + _reader_stamp(cli)
    cache = pathlib.Path(mission) / ".pio" / "ownstudio" / "setup-reading.json"
    try:
        kept = json.loads(cache.read_text())
        if kept.get("key") == key:
            return kept["reading"]
    except (OSError, ValueError, KeyError):
        pass
    out = subprocess.run([node, str(cli), str(main)], capture_output=True, text=True,
                         env={**os.environ, "ELECTRON_RUN_AS_NODE": "1"}, timeout=60)
    if out.returncode != 0:
        raise SetupCodeError(f"setup_routine() could not be read: {out.stderr.strip().splitlines()[-1:] or out.returncode}")
    reading = json.loads(out.stdout)
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps({"key": key, "reading": reading}))
        tmp.replace(cache)
    except OSError:
        pass
    return reading


def _reader_stamp(cli: pathlib.Path) -> str:
    """The reader's own file and the setup reader beside it, as they are now: a new reader reads again."""
    stamps = []
    for path in (cli, cli.parent / "setup-reader.js"):
        try:
            stat = path.stat()
            stamps.append(f"{stat.st_size}-{stat.st_mtime_ns}")
        except OSError:
            stamps.append("-")
    return ",".join(stamps)


def _line(origin: dict) -> str:
    return f"main.cpp:{origin['line']}"


def settings_from(reading: dict, defaults: dict) -> Settings | str:
    """The simulation's settings from a reading and the board's defaults, or the one sentence refusing it.

    ``defaults``: ``frequency_hz``, ``dead_time_ns`` {leg: [rising, falling]}, ``phase_shift_deg`` {leg: deg}.
    """
    if not reading.get("found"):
        return "main.cpp has no setup_routine(): a custom setup is not simulated yet. " + SIMULATED
    for key in ("period", "frequency"):
        origin = reading[key]["origin"]
        if origin["from"] == "computed":
            return f"{_line(origin)} calculates the {WHAT[key]} ({origin['expr']}): not simulated yet; write it as a number to simulate."
    period = reading["period"]
    if period["origin"]["from"] == "default" or period.get("value") is None:
        return "setup_routine() starts no control task (task.createCritical): nothing runs the control to simulate."
    legs, origin = [], {}
    dead, phase = {}, {}
    for leg in LEGS:
        r = reading["legs"][leg]
        mode, control = r["mode"], r["control"]
        if mode["origin"]["from"] == "computed":
            return f"{_line(mode['origin'])} decides {leg}'s mode in code ({mode['origin']['expr']}): not simulated yet. {SIMULATED}"
        if mode.get("value") == "boost":
            return f"{_line(mode['origin'])} sets boost: not simulated yet. {SIMULATED}"
        if control.get("value") == "current":
            return f"{_line(control['origin'])} sets current mode: not simulated yet. {SIMULATED}"
        if mode.get("value") == "buck":
            legs.append(leg)
        # Divided, not multiplied: 100 / 1e9 is exactly the 1e-7 s the plant used, 100 * 1e-9 is not.
        for key, store, default, scale in (("deadTime", dead, defaults["dead_time_ns"][leg], 1e9),
                                           ("phaseShift", phase, defaults["phase_shift_deg"][leg], 1.0)):
            setting = r[key]
            if setting["origin"]["from"] == "computed":
                return f"{_line(setting['origin'])} calculates {leg}'s {WHAT[key]} ({setting['origin']['expr']}): not simulated yet; write it as a number to simulate."
            value = setting.get("value") if setting["origin"]["from"] == "code" else None
            if value is None:
                value = default
            store[leg] = tuple(float(v) / scale for v in value) if isinstance(value, (list, tuple)) else float(value) / scale
            origin[f"{leg}.{key}"] = _line(setting["origin"]) if setting["origin"]["from"] == "code" else "the board's default"
    frequency = reading["frequency"]
    origin["period"] = _line(period["origin"])
    origin["frequency"] = _line(frequency["origin"]) if frequency["origin"]["from"] == "code" else "the board's default"
    return Settings(control_period_s=float(period["value"]) / 1e6,
                    frequency_hz=float(frequency["value"]) if frequency["origin"]["from"] == "code" else float(defaults["frequency_hz"]),
                    dead_time_s=dead, phase_shift_deg=phase, legs=legs, origin=origin)


def board_defaults(mission: pathlib.Path, plant_pwm: dict) -> dict:
    """The board's defaults: its devicetree's when the setup has it (Core's overlay), else the plant's PWM values."""
    try:
        from .board_definition import read_board
        from .examples import board_dirs
        # #54: OWNSTUDIO_BOARDS first: in the shipped Python this file is not in the source tree.
        description = next(path for path in (pathlib.Path(d) / "twist" / "board.yaml" for d in board_dirs()) if path.is_file())
        board = read_board(str(description), str(mission))
        return {"frequency_hz": board.default_frequency_hz,
                "dead_time_ns": {leg: list(board.leg(leg).dead_time_ns) for leg in LEGS},
                "phase_shift_deg": {leg: board.leg(leg).phase_shift_deg for leg in LEGS}}
    except Exception:  # a setup without Core's devicetree (tests): the plant holds the same defaults
        dead_ns = float(plant_pwm["deadtime_s"]) * 1e9
        return {"frequency_hz": float(plant_pwm["frequency"]),
                "dead_time_ns": {leg: [dead_ns, dead_ns] for leg in LEGS},
                "phase_shift_deg": {leg: 0.0 for leg in LEGS}}


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv[0] == "--control":     # V10: the Simulation checklist's "control.cpp compiles"
        from .simulation import check_control
        print(json.dumps(check_control(pathlib.Path(argv[1]))))
        return 0
    mission = pathlib.Path(argv[0]).resolve()
    defaults = board_defaults(mission, {"frequency": 200000, "deadtime_s": 100e-9})
    try:
        result = settings_from(read_reading(mission), defaults)
    except SetupCodeError as exc:
        print(json.dumps({"error": str(exc)}))
        return 1
    print(json.dumps({"refused": result} if isinstance(result, str) else result.to_json()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
