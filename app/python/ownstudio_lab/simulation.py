# SPDX-License-Identifier: LGPL-2.1
"""Pulsim target for a setup: saved plant, native control C-Block and hardware adapter.

The board supplies the editable ``.pulsim`` circuit and the thin C-Block ABI
wrapper.  A setup owns copies of both.  This runner loads the circuit through
PulsimGui's Qt-free project model, applies the values wired on the setup canvas,
compiles ``src/control.cpp`` into the native block, and models the PWM peripheral
around it.  Procedures see the same data objects as they do on a board.
"""
from __future__ import annotations

import ctypes
import hashlib
import inspect
import json
import math
import os
import pathlib
import re
import subprocess
import sys
import tempfile

import numpy as np
import yaml

from .plant_values import canvas_values, connected_node, missing_for_simulation, write_plant
from .setup_code import LEGS, SetupCodeError, Settings, board_defaults, read_reading, settings_from

CONTROL_PERIOD_S = 100e-6
DEFAULT_REFERENCE_V = 12.0
PULSIM_RELEASE = "2.1.0"     # #53 (Q230): upstream Pulsim, pinned exactly; it lands the gate edges itself
DAMAGED = "OwnStudio's simulator is damaged: reinstall OwnStudio."


PROGRESS_EVERY_S = 2e-3     # F4: simulated time between two progress reports


class SimulationCancelled(RuntimeError):
    """The user cancelled a simulation between two chunks."""


class SimulationError(RuntimeError):
    pass


def _runtime():
    # Q234: no path without exact gate edges. At the 100 ns step they change the answer, so any other
    # Pulsim (missing, the fork, another release) stops the run instead of giving a quietly wrong curve.
    try:
        import pulsim as p
        from pulsimgui.models.component import ComponentType
        from pulsimgui.models.project import Project
        from pulsimgui.utils.net_utils import build_node_alias_map, build_node_map
    except ModuleNotFoundError as err:
        raise SimulationError(f"{DAMAGED} ({err.name} is missing from its Python)") from err
    options = inspect.signature(p.simulate).parameters
    if (p.__version__ != PULSIM_RELEASE or not hasattr(p, "add_c_block")
            or not {"discontinuity_restart", "enable_substep_state_correction"} <= options.keys()):
        raise SimulationError(f"{DAMAGED} (it needs Pulsim {PULSIM_RELEASE}, found {p.__version__})")
    return p, Project, ComponentType, build_node_map, build_node_alias_map


def _setup(mission: pathlib.Path) -> dict:
    path = mission / "ownstudio" / "setup.yaml"
    if not path.is_file():
        raise SimulationError("this folder is not a setup (ownstudio/setup.yaml is missing)")
    return yaml.safe_load(path.read_text()) or {}


def _plant_config(mission: pathlib.Path, setup: dict) -> tuple[dict, pathlib.Path]:
    config = setup.get("plant")
    if isinstance(config, str):
        config = {"file": config}
    if not isinstance(config, dict) or not config.get("file"):
        raise SimulationError("this setup has no board plant; create it again from a board that supplies one")
    path = mission / str(config["file"])
    if not path.is_file():
        raise SimulationError(f"the setup plant is missing: {path}")
    return config, path


def _components(project) -> dict:
    return {part.name: part for part in project.get_active_circuit().components.values()}


def project_values(project) -> dict[str, float]:
    """Read the four canvas-facing values from their named plant components."""
    parts = _components(project)
    required = {"Vin", "Rload", "L", "C"}
    missing = sorted(required - parts.keys())
    if missing:
        raise SimulationError(f"the plant is missing named component(s): {', '.join(missing)}")
    values = {
        "Vin": float(parts["Vin"].parameters["waveform"]["value"]),
        "Rload": float(parts["Rload"].parameters["resistance"]),
        "L": float(parts["L"].parameters["inductance"]),
        "C": float(parts["C"].parameters["capacitance"]),
    }
    for name, value in values.items():
        if not math.isfinite(value) or value <= 0:
            raise SimulationError(f"the plant's {name} value must be positive")
    return values


def apply_setup_values(project, setup: dict) -> dict[str, float]:
    """Apply the canvas's Vin/Rload/L/C to a loaded project (F2: the canvas is their one home).

    The simulator refuses a canvas without a source on HIGH and a load on LOW1 (F3,
    Q173b) instead of falling back to the plant's own values: that fallback once ran
    a 30 V bench at 40 V without anyone noticing. L and C come from the board node;
    a board that has not been through Design yet keeps the board plant's values,
    which are the board's defaults.
    """
    missing = missing_for_simulation(setup)
    if missing:
        raise SimulationError(missing)
    parts = _components(project)
    values = {**project_values(project), **canvas_values(setup)}
    parts["Vin"].parameters["waveform"]["value"] = values["Vin"]
    parts["Rload"].parameters["resistance"] = values["Rload"]
    parts["L"].parameters["inductance"] = values["L"]
    parts["C"].parameters["capacitance"] = values["C"]
    if "Rload2" in parts and "Rload2" in values:     # V8: a load on each leg
        parts["Rload2"].parameters["resistance"] = values["Rload2"]
    else:
        values.pop("Rload2", None)
    return values


def load_project(mission: pathlib.Path, *, to_simulate: bool = True):
    """Load the setup's saved project and apply canvas values by component name.

    ``to_simulate=False`` opens it for editing (PulsimGui, Q174): a canvas without its
    source or load is allowed then, and the plant keeps its own Vin and Rload.
    """
    _, Project, _, _, _ = _runtime()
    setup = _setup(mission)
    config, path = _plant_config(mission, setup)
    missing = missing_for_simulation(setup)
    if missing and to_simulate:
        raise SimulationError(missing)
    write_plant(mission)            # the file on disk says what is simulated (F2)
    project = Project.load(path)
    values = apply_setup_values(project, setup) if not missing else {**project_values(project), **canvas_values(setup)}
    return project, config, path, values


def sync_plant_values(mission: pathlib.Path) -> dict:
    """Copy saved Vin/Rload/L/C values from the plant back to setup.yaml.

    The external editor owns the ``.pulsim`` save.  OwnStudio owns the canvas,
    so this deliberately updates only the four stable named-value contracts and
    leaves positions, wires, limits, probes and every other canvas field alone.
    """
    mission = pathlib.Path(mission).resolve()
    _, Project, _, _, _ = _runtime()
    setup = _setup(mission)
    _, path = _plant_config(mission, setup)
    values = project_values(Project.load(path))

    canvas = setup.get("canvas")
    if not isinstance(canvas, dict):
        raise SimulationError("the setup canvas is missing")
    nodes = canvas.get("nodes")
    if not isinstance(nodes, list):
        raise SimulationError("the setup canvas has no nodes")
    source = connected_node(setup, "HIGH")
    load = connected_node(setup, "LOW1") or connected_node(setup, "LOW2")      # V8: a load on leg 2 alone
    board = next((node for node in nodes if isinstance(node, dict)
                  and node.get("part") == setup.get("board")), None)
    if source is None or load is None or board is None:
        raise SimulationError(f"PulsimGui's Vin ({values['Vin']:g} V) and Rload ({values['Rload']:g} Ω) have no place "
                              "on the canvas yet: add a source on HIGH and a load on LOW1, then save again")

    changed: dict[str, float] = {}
    before = _committed_plant_values(mission, path)

    def put(node: dict, key: str, name: str) -> None:
        current = node.get("values")
        if not isinstance(current, dict):
            current = {}
        value = values[name]
        if key not in current and before is not None and math.isclose(before.get(name, math.nan), value, rel_tol=1e-9):
            return      # the canvas keeps its default, and PulsimGui's save left this value as OwnStudio wrote it
        if current.get(key) != value:
            node["values"] = current
            current[key] = value
            changed[name] = value

    put(source, "voltage", "Vin")
    put(load, "ohm", "Rload")
    put(board, "inductance_H", "L")
    put(board, "capacitance_F", "C")
    if changed:
        (mission / "ownstudio" / "setup.yaml").write_text(
            yaml.safe_dump(setup, sort_keys=False), encoding="utf-8")
    return {"changed": changed, "values": values, "canvas": canvas,
            "plant": str(path.relative_to(mission))}


def _committed_plant_values(mission: pathlib.Path, path: pathlib.Path) -> dict | None:
    """The named values of the plant at the setup's last dot (as OwnStudio wrote it from the canvas), or None."""
    _, Project, _, _, _ = _runtime()
    relative = path.relative_to(mission).as_posix()
    out = subprocess.run(["git", "-C", str(mission), "show", f"HEAD:{relative}"], capture_output=True)
    if out.returncode != 0:
        return None
    with tempfile.NamedTemporaryFile("wb", suffix=".pulsim", delete=False) as f:
        f.write(out.stdout)
    try:
        return project_values(Project.load(f.name))
    except Exception:  # an older or broken plant at that dot: compare with nothing
        return None
    finally:
        os.unlink(f.name)


def _find_dependency(mission: pathlib.Path, header: str) -> pathlib.Path | None:
    candidates = []
    for variable in ("OWNSTUDIO_CONTROL_LIBRARY", "CONTROL_LIBRARY_DIR"):
        if os.environ.get(variable):
            root = pathlib.Path(os.environ[variable])
            candidates += [root / "src" / header, root / header]
    candidates += list(mission.glob(f"owntech/lib/*/control_library/src/{header}"))
    candidates += list(mission.glob(f"**/{header}"))
    candidates = sorted({path.resolve() for path in candidates if path.is_file() and ".pio" not in path.parts},
                        key=lambda path: ("USB" not in path.parts, len(path.parts), str(path)))
    return candidates[0] if candidates else None


def _control_sources(mission: pathlib.Path, config: dict) -> tuple[list, list]:
    """The C-Block's sources (the wrapper, control.cpp and the .cpp beside each header it includes) and include dirs."""
    wrapper = mission / str(config.get("wrapper", "ownstudio/plant/control_block.cpp"))
    control = mission / str(config.get("control_source", "src/control.cpp"))
    if not wrapper.is_file():
        raise SimulationError(f"the plant's C-Block wrapper is missing: {wrapper}")
    if not control.is_file():
        raise SimulationError(
            "simulation needs the hardware-free control source src/control.cpp (load an OwnStudio-ready example)"
        )

    include_dirs = {control.parent.resolve(), wrapper.parent.resolve()}
    for relative in config.get("host_include_dirs", []):
        include = mission / str(relative)
        if not include.is_dir():
            raise SimulationError(f"the plant's host include directory is missing: {include}")
        include_dirs.add(include.resolve())
    sources = [wrapper.resolve(), control.resolve(), RESUME_DEFAULTS]
    text = control.read_text()
    for header in re.findall(r'^\s*#\s*include\s*"([^"]+)"', text, re.MULTILINE):
        local = control.parent / header
        found = local if local.is_file() else _find_dependency(mission, header)
        if found is None:
            # Windows rush: on a fresh machine, OwnTech's libraries (control_library's pid.h...) arrive with the first Build.
            raise SimulationError(f"{control.name} includes {header}, which comes with an OwnTech library that the first "
                                  f"Build fetches: press Build once, then simulate")
        include_dirs.add(found.parent.resolve())
        sibling = found.with_suffix(".cpp")
        if sibling.is_file() and sibling.resolve() not in sources:
            sources.append(sibling.resolve())
    return sources, sorted(include_dirs)


# #53: Pulsim 2.1 resumes a native C-Block only through pulsim_cblock_save / _restore. The board's wrapper
# has them; a setup made before keeps its own copy of the wrapper, without them: these weak ones stand in.
# They save nothing: the block's state stays in the loaded library, and the runner resumes only from its
# own last snapshot, so there is nothing to put back.
RESUME_DEFAULTS = pathlib.Path(__file__).with_name("cblock_resume.cpp")


# Every call of the control code is found when the C-Block is linked, not when the simulator loads it.
NO_UNDEFINED = [] if sys.platform == "darwin" else ["-Wl,--no-undefined"]
# Windows rush: MinGW's runtime goes inside the DLL, so loading it needs no libstdc++-6.dll on the DLL path.
if os.name == "nt":
    NO_UNDEFINED += ["-static"]


def _missing_calls(text: str) -> str | None:
    """The functions the linker could not find, by name ("undefined reference to `control_step(float, …)'"), as a
    sentence's subject: "control_init() and control_step()"."""
    names = []
    for found in re.finditer(r"undefined (?:reference to|symbol:?) [`'\"]?([A-Za-z_][\w:]*)", text):
        name = found.group(1).split("::")[-1]
        if name not in names:
            names.append(name)
    if not names:
        return None
    calls = [f"{n}()" for n in names]
    return calls[0] if len(calls) == 1 else ", ".join(calls[:-1]) + f" and {calls[-1]}"


def check_control(mission: pathlib.Path) -> dict:
    """V10: does the control code compile for the simulator? The simulator's own command, without optimising.

    Returns {"ok": True}, or {"ok": False, "file": ..., "line": N, "message": the compiler's first error}.
    """
    mission = pathlib.Path(mission).resolve()
    try:
        setup = yaml.safe_load((mission / "ownstudio" / "setup.yaml").read_text()) or {}
        config = setup.get("plant") if isinstance(setup.get("plant"), dict) else {}
        sources, include_dirs = _control_sources(mission, config)
    except (OSError, SimulationError) as exc:
        return {"ok": False, "file": None, "line": None, "message": str(exc)}
    compiler = os.environ.get("CXX", "g++")
    # V14: the same sources checked before give the same answer without the compiler (a restore back and forth).
    digest = hashlib.sha256(compiler.encode())
    for file in sorted({*map(pathlib.Path, sources), *(h for d in include_dirs for h in pathlib.Path(d).glob("*.h*"))}):
        digest.update(str(file).encode() + b"\0" + (file.read_bytes() if file.is_file() else b"") + b"\0")
    cache = mission / ".pio" / "ownstudio" / "control-check.json"
    try:
        known = json.loads(cache.read_text())
    except (OSError, ValueError):
        known = {}
    if digest.hexdigest() in known:
        return known[digest.hexdigest()]
    result = _check_control(mission, config, compiler, sources, include_dirs)
    known = {**{k: v for k, v in list(known.items())[-15:]}, digest.hexdigest(): result}
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(known))
    except OSError:
        pass
    return result


def _check_control(mission, config, compiler, sources, include_dirs) -> dict:
    # V14 (off-path): compiled and linked as the simulator does, without optimising: code that parses may still lack
    # what the wrapper calls (an emptied control.cpp), and every call must be found.
    with tempfile.TemporaryDirectory(prefix="ownstudio-check-") as tmp:
        result = subprocess.run([compiler, "-std=c++20", "-O0", "-shared", "-fPIC", *NO_UNDEFINED,
                                 *[f"-I{path}" for path in include_dirs], *map(str, sources), "-o", str(pathlib.Path(tmp) / "check.so")],
                                capture_output=True, text=True)
    if not result.returncode:
        return {"ok": True}
    missing = _missing_calls(result.stderr or result.stdout)
    if missing and not re.search(r":\d+:\d+: (?:fatal )?error:", result.stderr or result.stdout):
        source = str(config.get("control_source", "src/control.cpp"))
        return {"ok": False, "file": source, "line": None,
                "message": f"{pathlib.Path(source).name} has no {missing}: the simulator calls {'it' if ' and ' not in missing else 'them'}"}
    for line in (result.stderr or result.stdout).splitlines():
        found = re.match(r"^(.*?):(\d+):\d+: (?:fatal )?error: (.*)$", line)
        if found:
            path = pathlib.Path(found.group(1))
            name = str(path.relative_to(mission)) if path.is_absolute() and mission in path.resolve().parents else path.name
            return {"ok": False, "file": name, "line": int(found.group(2)), "message": found.group(3)}
    return {"ok": False, "file": None, "line": None, "message": ((result.stderr or result.stdout).strip().splitlines() or ["error"])[-1]}


def build_control_block(mission: pathlib.Path, config: dict, out: pathlib.Path) -> pathlib.Path:
    """Compile the copied ABI wrapper and the setup's hardware-free control source."""
    sources, include_dirs = _control_sources(mission, config)
    out.mkdir(parents=True, exist_ok=True)
    target = out / ("control_block.dll" if os.name == "nt" else "libcontrol_block.so")
    compiler = os.environ.get("CXX", "g++")
    cmd = [compiler, "-std=c++20", "-O2", "-shared", "-fPIC", *NO_UNDEFINED,
           *[f"-I{path}" for path in include_dirs], *map(str, sources), "-o", str(target)]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode:
        missing = _missing_calls(result.stderr or result.stdout)
        if missing:
            source = pathlib.Path(str(config.get("control_source", "src/control.cpp"))).name
            raise SimulationError(f"{source} has no {missing}: the simulator calls {'it' if ' and ' not in missing else 'them'}")
        raise SimulationError(f"the control C-Block did not compile:\n{result.stderr.strip() or result.stdout.strip()}")

    try:
        dll = ctypes.CDLL(str(target))
    except OSError as exc:
        raise SimulationError(f"the control C-Block does not load: {exc}") from exc
    # V8: a wrapper gives a duty per leg (two outputs); one from before gives one duty for both legs.
    for name, expected in (("ownstudio_cblock_contract", {1}), ("ownstudio_cblock_inputs", {7}),
                           ("ownstudio_cblock_outputs", {1, 2})):
        try:
            function = getattr(dll, name)
        except AttributeError as err:
            raise SimulationError(f"the compiled C-Block does not export {name}") from err
        function.restype = ctypes.c_uint
        if function() not in expected:
            raise SimulationError(f"the compiled C-Block has the wrong {name} value")
    return target


def configure_block(target: pathlib.Path, control_period_s: float) -> bool:
    """V9: give the wrapper setup_routine()'s control period before Pulsim starts it; False for a wrapper from before."""
    dll = ctypes.CDLL(str(target))       # the same loaded library as Pulsim's: its static is the one Pulsim's calls read
    try:
        function = dll.ownstudio_cblock_configure
    except AttributeError:
        return False
    function.argtypes, function.restype = [ctypes.c_double], None
    function(float(control_period_s))
    return True


def block_outputs(target: pathlib.Path) -> int:
    """How many duties the compiled C-Block gives: one per leg (V8), or one for both (before)."""
    function = ctypes.CDLL(str(target)).ownstudio_cblock_outputs
    function.restype = ctypes.c_uint
    return int(function())


class TwistModel:
    """Strict translation of the board's saved GUI circuit to Pulsim."""

    def __init__(self, project, p, ComponentType, build_node_map, build_node_alias_map):
        circuit = project.get_active_circuit()
        node_map = build_node_map(circuit)
        aliases = build_node_alias_map(circuit, node_map)
        self.builder = p.CircuitBuilder()
        self.parts = _components(project)
        self.nodes: dict[str, list[str]] = {}
        allowed_markers = {ComponentType.GROUND, ComponentType.C_BLOCK, ComponentType.PWM_GENERATOR,
                           ComponentType.VOLTAGE_PROBE, ComponentType.CURRENT_PROBE,
                           ComponentType.ELECTRICAL_SCOPE}
        for part in circuit.components.values():
            raw = [node_map[(str(part.id), index)] for index in range(len(part.pins))]
            self.nodes[part.name] = ["0" if node == "0" else aliases.get(node, f"N{node}") for node in raw]
        # V8 (Q269): the board's two legs; leg 1 keeps its names, leg 2's end in 2. A plant from before has leg 1 only.
        leg = ["S_hs", "S_ls", "D_hs", "D_ls", "L", "C", "R_esr", "C_elec"]
        self.legs = ["", "2"] if "S_hs2" in self.parts else [""]
        missing = sorted({f"{name}{suffix}" for suffix in self.legs for name in leg} - self.parts.keys())
        if missing:
            raise SimulationError(f"the Twist plant is missing: {', '.join(missing)}")
        # A leg is switched when its output reaches a load: LOW1, LOW2, both joined by one resistor, or one each.
        loads = {self.nodes[name][0] for name in ("Rload", "Rload2") if name in self.nodes}
        self.active = [suffix for suffix in self.legs if self.nodes[f"L{suffix}"][1] in loads]
        if not self.active:
            raise SimulationError("the load is wired to neither LOW1 nor LOW2")
        # A leg not switched carries no current (no load, its gates off): it is left out of the solve
        # (V8: with it, a one-leg 100 ms run took 49 s instead of 38 s).
        idle = {f"{name}{suffix}" for suffix in self.legs if suffix not in self.active for name in leg}
        for part in circuit.components.values():
            if part.name in idle:
                continue
            nodes = self.nodes[part.name]
            q, kind, name = part.parameters, part.type, part.name
            if kind == ComponentType.VOLTAGE_SOURCE:
                wave = q.get("waveform") or {}
                if wave.get("type") != "dc":
                    raise SimulationError(f"the Twist runner only supports a DC source: {name}")
                self.builder.add_voltage_source(name, *nodes[:2], float(wave["value"]))
            elif kind == ComponentType.RESISTOR:
                self.builder.add_resistor(name, *nodes[:2], float(q["resistance"]))
            elif kind == ComponentType.CAPACITOR:
                self.builder.add_capacitor(name, *nodes[:2], float(q["capacitance"]))
            elif kind == ComponentType.INDUCTOR:
                self.builder.add_inductor(name, *nodes[:2], float(q["inductance"]))
            elif kind == ComponentType.SWITCH:
                self.builder.add_switch(name, *nodes[:2], 1.0 / float(q["ron"]), 1.0 / float(q["roff"]))
            elif kind == ComponentType.DIODE:
                self.builder.add_diode(name, *nodes[:2], 1.0 / float(q["ron"]), 1.0 / float(q["roff"]),
                                       float(q["v_forward"]))
            elif kind not in allowed_markers:
                raise SimulationError(f"unsupported plant component {kind.name}: {name}")

        expected = {"Vin", "Rload", "Rstep", "S_step", "control_step", "PWM"}
        missing = sorted(expected - self.parts.keys())
        if missing:
            raise SimulationError(f"the Twist plant is missing: {', '.join(missing)}")
        block = self.parts["control_step"].parameters
        if int(block.get("n_inputs", 0)) != 7 or int(block.get("n_outputs", 0)) not in (1, 2):
            raise SimulationError("control_step must have seven measurement/reference inputs and one duty output per leg")


EDGE_GUARD_S = 1e-12     # #53: an edge this close after a step is the one the step's mask already shows


class Gate:
    """The harness's gates as Pulsim 2.1 takes them: the mask at ``t``, and the next edge after ``t``."""

    def __init__(self, harness):
        self.harness = harness

    def __call__(self, t):
        return self.harness._switch_fn(t)

    def next_edge_after(self, t):
        return self.harness._next_edge(t)


class Harness:
    """A setup's native C-Block and Twist circuit behind the Target interface."""

    def __init__(self, mission, v_in: float | None = None, load_ohm: float | None = None,
                 step_load_ohm: float | None = None, build_dir: str | None = None, store_every: int = 4,
                 project=None, inductance_H: float | None = None, capacitance_F: float | None = None,
                 phase_shift_deg: float | None = None, settings: Settings | None = None):
        self.mission = pathlib.Path(mission).resolve()
        self.on_progress = None     # F4: fn(simulated time) after each chunk
        self.is_cancelled = None    # F4: fn() -> True to stop the run
        self._next_progress = 0.0
        p, Project, ComponentType, build_node_map, build_node_alias_map = _runtime()
        self.p = p
        if project is None:
            project, config, self.plant_path, values = load_project(self.mission)
        else:
            setup = _setup(self.mission)
            config, self.plant_path = _plant_config(self.mission, setup)
            values = project_values(project)
        parts = _components(project)
        if v_in is not None:
            parts["Vin"].parameters["waveform"]["value"] = values["Vin"] = float(v_in)
        if load_ohm is not None:
            parts["Rload"].parameters["resistance"] = values["Rload"] = float(load_ohm)
        if step_load_ohm is not None:
            parts["Rstep"].parameters["resistance"] = float(step_load_ohm)
        # V3: a record's L and C (a what-if, or the board's own), for a twin at the record's conditions.
        if inductance_H is not None:
            parts["L"].parameters["inductance"] = values["L"] = float(inductance_H)
        if capacitance_F is not None:
            parts["C"].parameters["capacitance"] = values["C"] = float(capacitance_F)
        if "L2" in parts:       # V8: the board's two legs are the same: leg 2 has leg 1's L and C
            parts["L2"].parameters["inductance"] = parts["L"].parameters["inductance"]
            parts["C2"].parameters["capacitance"] = parts["C"].parameters["capacitance"]
        model = TwistModel(project, p, ComponentType, build_node_map, build_node_alias_map)
        self.model, self.b = model, model.builder
        pwm = parts["PWM"].parameters
        # V9 (Q255): the control period, the switching frequency, each leg's dead time and phase shift come
        # from setup_routine(), or the board's defaults; what the plant cannot model is refused with its sentence.
        if settings is None:
            if not (self.mission / "src" / "main.cpp").is_file():
                raise SimulationError("the setup has no src/main.cpp: its setup_routine() says how to simulate it")
            try:
                settings = settings_from(read_reading(self.mission), board_defaults(self.mission, pwm))
            except SetupCodeError as err:
                raise SimulationError(str(err)) from err
            if isinstance(settings, str):
                raise SimulationError(settings)
        self.settings = settings
        leg_of = {"": "LEG1", "2": "LEG2"}
        for suffix in model.active:
            if leg_of[suffix] not in settings.legs:
                port = "LOW1" if suffix == "" else "LOW2"
                raise SimulationError(f"The load on {port} is on {leg_of[suffix]}, which setup_routine() does not set up in buck: "
                                      f"set it up in the Driver, or move the load.")
        self.q = {
            "port_high_V": values["Vin"], "inductance_H": values["L"],
            "ceramic_capacitance_F": values["C"], "load_ohm": values["Rload"],
            "switching_freq_Hz": settings.frequency_hz, "dead_time_s": float(settings.dead_time_s["LEG1"][0]),
            "control_period_s": settings.control_period_s,
            "step_s": float(project.simulation_settings.dt),
        }
        self.load_ohm = values["Rload"]
        self.step_load_ohm = float(parts["Rstep"].parameters["resistance"])

        self.block_dir = pathlib.Path(build_dir) if build_dir else pathlib.Path(tempfile.mkdtemp(prefix="ownstudio-block-"))
        self.block_path = build_control_block(self.mission, config, self.block_dir)
        self.duties = block_outputs(self.block_path)
        if not configure_block(self.block_path, settings.control_period_s) and abs(settings.control_period_s - CONTROL_PERIOD_S) > 1e-12:
            raise SimulationError(f"This setup's C-Block wrapper is from before V9 and runs the control every 100 µs; "
                                  f"setup_routine() asks for {settings.control_period_s * 1e6:g} µs ({settings.origin['period']}).")
        low = model.nodes["L"][1]
        high = model.nodes["Vin"][0]
        two = "2" in model.active
        low2, l2 = (model.nodes["L2"][1], "L2") if two else (low, "L")
        self.b.add_voltage_source("Reference", "reference", "0", 0.0)
        self.block = p.add_c_block(
            self.b,
            inputs=[("v", "reference"), ("v", low), ("i", "L"), ("v", low2), ("i", l2),
                    ("v", high), ("i", "L")],
            # Duty is consumed by the PWM adapter, so the formal C-Block
            # output is a zero-topology signal source rather than an
            # electrical voltage source that would enlarge every solve.
            outputs=[("i", "0", "0")] * self.duties, dt=settings.control_period_s, lib=str(self.block_path),
            name="control_step", sim_dt=self.q["step_s"])

        names = list(self.b.state_var_names())
        self._index = {name: index for index, name in enumerate(names)}
        self.i_v_low = self._index[f"V({low})"]
        self.i_v_high = self._index[f"V({high})"]
        self.i_i_l = self._index["I(L)"]
        # An idle leg 2 is not in the solve: its voltage and current read 0.
        self.i_v_low2 = self._index[f"V({low2})"] if two else None
        self.i_i_l2 = self._index[f"I({l2})"] if two else None
        self.reference_row = self._index["Is(Reference)"]
        # The reference command reaches the block through the Reference source's row: one cached vector per
        # electrical step, given to simulate() (Pulsim 2.1's C-Block handle has no b_extra_fn of its own).
        self._extra = [0.0] * len(names)
        # V8: each leg switched (its output on the load) has its gates, its duty and its phase.
        self.period = 1.0 / self.q["switching_freq_Hz"]
        phases = dict(settings.phase_shift_deg)
        if phase_shift_deg is not None:         # a test's own phase shift for leg 2 (V8)
            phases["LEG2"] = float(phase_shift_deg)
        self.q["phase_shift_deg"] = float(phases.get("LEG2", 0.0))
        self.legs = [{"leg": 1 if suffix == "" else 2, "active": suffix in model.active,
                      "hs": self.b.switch_index_of(f"S_hs{suffix}") if suffix in model.active else None,
                      "ls": self.b.switch_index_of(f"S_ls{suffix}") if suffix in model.active else None,
                      "offset": (float(phases.get(leg_of[suffix], 0.0)) % 360.0) / 360.0 * self.period,
                      "rise": float(settings.dead_time_s[leg_of[suffix]][0]),
                      "fall": float(settings.dead_time_s[leg_of[suffix]][1]),
                      "k": -1, "applied": 0.0}
                     for suffix in model.legs]
        self.switching = [leg for leg in self.legs if leg["active"]]
        self.step_sw = self.b.switch_index_of("S_step")
        self.mask = p.SwitchStateMask(self.b.graph.num_switches)
        self.dead = self.q["dead_time_s"]
        self.exact_edges = True     # #53 (Q234): _runtime() refuses a Pulsim without them
        self.gate = Gate(self)
        self.store_every = int(store_every)

        self.mode, self.reference, self.load_step = 0, DEFAULT_REFERENCE_V, False
        self.applied, self.pwm_k = 0.0, -1
        self.t, self.snapshot = 0.0, None
        self.x = np.zeros(len(names))
        self.x[self.i_v_high] = self.q["port_high_V"]
        self.trace_t: list[np.ndarray] = []
        self.trace_v: list[np.ndarray] = []
        self.trace_i: list[np.ndarray] = []
        self.trace_v2: list[np.ndarray] = []
        self.trace_i2: list[np.ndarray] = []
        self.ticks: list[tuple[float, float]] = []
        self.edge_times: list[float] = []
        self._fires = 0             # the block's ticks seen by _observe in this simulate() call
        self.n_fires = 0            # control steps since the start: Pulsim 2.1's block.n_fires counts one call only

    @property
    def command(self) -> float:
        return self.leg_command(1)

    def leg_command(self, leg: int) -> float:
        """Leg 1's or leg 2's duty, between 0 and 1: its own output, or the one duty of a wrapper from before V8.

        Called at every solver step by the edge search: a plain float clamp, not numpy's (V8: 13 s of a 100 ms run).
        """
        duty = float(self.block.outputs[leg - 1 if self.duties > 1 else 0])
        return 0.0 if duty < 0.0 else 1.0 if duty > 1.0 else duty

    def get(self, group):
        v_low, i_l, v_high = float(self.x[self.i_v_low]), float(self.x[self.i_i_l]), float(self.x[self.i_v_high])
        v_low2 = float(self.x[self.i_v_low2]) if self.i_v_low2 is not None else 0.0
        i_l2 = float(self.x[self.i_i_l2]) if self.i_i_l2 is not None else 0.0
        if group == "Measurements":
            i_high = sum((i_l if leg["leg"] == 1 else i_l2) * leg["applied"] for leg in self.legs if leg["active"])
            return {"rV1Low_V": v_low, "rV2Low_V": v_low2, "rVHigh_V": v_high,
                    "rI1Low_A": i_l, "rI2Low_A": i_l2,
                    "rIHigh_A": i_high if self.mode == 1 else 0.0,
                    "rTemp1_degC": 25.0, "rTemp2_degC": 25.0, "rDuty": self.command}
        if group == "Converter":
            return {"Mode": self.mode, "wVoltageRef_V": self.reference}
        raise KeyError(f"the simulator has no data object group {group!r}")

    def update(self, group, values):
        if group != "Converter":
            raise KeyError(f"the simulator cannot write group {group!r}")
        for name, value in values.items():
            if name == "Mode":
                self.mode = 1 if int(value) == 1 else 0
            elif name == "wVoltageRef_V":
                self.reference = float(value)
            else:
                raise KeyError(f"Converter/{name} is not writable")

    def environment(self, name, value):
        if name != "load_step":
            raise KeyError(f"the simulator has no environment setting {name!r}: load_step only")
        self.load_step = bool(value)

    def identity(self):
        source = self.mission / "src" / "control.cpp"
        return {"model": str(self.plant_path.relative_to(self.mission)), "model_sha256": hashlib.sha256(self.plant_path.read_bytes()).hexdigest(),
                "pulsim": self.p.__version__, "native_cblock": True, "exact_pwm_edges": self.exact_edges,
                "control_sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "v_in_V": self.q["port_high_V"]}

    def now(self):
        return self.t

    def _switch_fn(self, t):
        # F4 (Q175): Pulsim calls this at every step, so progress and cancellation ride on it
        # every PROGRESS_EVERY_S of simulated time. Splitting a run into several simulate()
        # calls instead changed the answer (the control block restarts its sampling).
        if t >= self._next_progress:
            self._next_progress = t + PROGRESS_EVERY_S
            if self.is_cancelled is not None and self.is_cancelled():
                raise SimulationCancelled("Simulation cancelled")
            if self.on_progress is not None:
                self.on_progress(t)
        on = self.mode == 1
        period = self.period
        # #53: the mask is the one just after t + EDGE_GUARD_S, as _next_edge skips the edges before it.
        t += EDGE_GUARD_S
        for leg in self.switching:
            # Each leg takes its duty at the start of its own period, shifted by its phase (V8).
            local = t - leg["offset"]
            k = int(math.floor(local / period))
            if k != leg["k"]:
                leg["k"], leg["applied"] = k, self.leg_command(leg["leg"])
            phase = local - k * period
            phase = phase if phase > 0.0 else 0.0
            duty = leg["applied"] * period
            switching = on and local >= 0.0
            # The high side waits the rising dead time, the low side the falling one (setDeadTime(leg, rise, fall)).
            self.mask.set(leg["hs"], switching and leg["rise"] <= phase < duty)
            self.mask.set(leg["ls"], switching and duty + leg["fall"] <= phase < period)
        first = self.switching[0]
        self.pwm_k, self.applied = first["k"], first["applied"]
        self.mask.set(self.step_sw, self.load_step)
        return self.mask

    def _next_edge(self, t):
        """The first gate edge strictly after ``t``, for Pulsim's split of the fixed step; inf when off.

        A period not yet started takes the duty the controller holds now. An edge closer to ``t`` than
        EDGE_GUARD_S is taken as already passed: an edge on the step grid (the period's start, a duty of
        0.30 at 5 µs) then comes back a hair after the grid point, the mask there already shows it, and
        Pulsim's split of the step would put it a second time inside the step (#53: 0.6 V low at 30 V in).
        """
        if self.mode != 1:
            return math.inf
        earliest = math.inf
        period = self.period
        after = t + EDGE_GUARD_S
        for leg in self.switching:
            offset, k_applied, rise, fall = leg["offset"], leg["k"], leg["rise"], leg["fall"]
            k = int(math.floor((after - offset) / period))
            for kk in (k, k + 1, k + 2):
                start = kk * period + offset
                if start >= earliest:
                    break
                duty = leg["applied"] if kk == k_applied else self.leg_command(leg["leg"])
                on = start + duty * period
                found = next((edge for edge in (start, start + rise, on, on + fall) if edge > after), None)
                if found is not None:
                    earliest = found if found < earliest else earliest
                    break
        if earliest < math.inf and (not self.edge_times or self.edge_times[-1] != earliest):
            self.edge_times.append(earliest)
        return earliest

    def _observe(self, t, _x):
        # The tick record (#53: Pulsim 2.1's C-Block handle has no step_observer to wrap): a new block tick
        # since the last step is one control step, with the duty it gave.
        fires = self.block.n_fires
        if fires != self._fires:
            self.n_fires += fires - self._fires
            self._fires = fires
            self.ticks.append((float(t), self.command))

    def _block_extra(self, _t):
        return self._extra

    def advance(self, seconds):
        if seconds <= 0:
            return
        end = self.t + float(seconds)
        self._extra[self.reference_row] = -self.reference
        kwargs = {"resume_from": self.snapshot} if self.snapshot is not None else {"initial_state": self.x}
        self._fires = 0             # n_fires counts this simulate() call's ticks
        # #53: the fixed-step engine splits each step at the gate edges Gate.next_edge_after gives.
        result = self.p.simulate(
            self.b, t_start=self.t, t_end=end, dt=self.q["step_s"], engine="pwl",
            discontinuity_restart=True, enable_substep_state_correction=True,
            switch_fn=self.gate, b_extra_fn=self._block_extra, step_observer=self._observe,
            store_every=self.store_every, **kwargs)
        self.snapshot = result.final_snapshot
        states = np.asarray(result.states)
        self.trace_t.append(np.asarray(result.times))
        self.trace_v.append(states[:, self.i_v_low])
        self.trace_i.append(states[:, self.i_i_l])
        idle = np.zeros(len(states))
        self.trace_v2.append(states[:, self.i_v_low2] if self.i_v_low2 is not None else idle)
        self.trace_i2.append(states[:, self.i_i_l2] if self.i_i_l2 is not None else idle)
        self.x = states[-1]
        self.t = end

    def capture(self):
        out = {"t": np.concatenate(self.trace_t) if self.trace_t else np.array([]),
               "rV1Low_V": np.concatenate(self.trace_v) if self.trace_v else np.array([]),
               "rI1Low_A": np.concatenate(self.trace_i) if self.trace_i else np.array([]),
               "rV2Low_V": np.concatenate(self.trace_v2) if self.trace_v2 else np.array([]),
               "rI2Low_A": np.concatenate(self.trace_i2) if self.trace_i2 else np.array([]),
               "duty": np.asarray(self.ticks)}
        self.trace_t, self.trace_v, self.trace_i, self.ticks = [], [], [], []
        self.trace_v2, self.trace_i2 = [], []
        return out

    def close(self):
        if self.block.teardown:
            self.block.teardown()
            self.block.teardown = None
