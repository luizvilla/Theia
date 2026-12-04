# SPDX-License-Identifier: LGPL-2.1
"""Where the design sheets read their numbers: the setup, never a copy.

A setup keeps these sheets in ownstudio/design/. They read:

- the canvas in ownstudio/setup.yaml: the source on HIGH (its voltage), the
  resistor on LOW1 (its resistance), and the Twist's own values (L and C) when
  the designer has changed them;
- setup_routine() in src/main.cpp (V9), as the simulator reads it: the control
  period, the switching frequency and LEG1's dead time, when the code sets them;
- the board's plant, ownstudio/plant/twist_buck.pulsim, for everything else:
  the electrolytic and its ESR, and the board's own frequency, dead time and
  control period.

The plant applies the same canvas values by component name (Vin, Rload, L, C),
so a sheet, the canvas and the simulation always talk about the same circuit.
"""
from __future__ import annotations

import json
import pathlib

import yaml

SETUP = pathlib.Path(__file__).resolve().parents[2]


def _connected(setup: dict, port: str) -> dict:
    """@brief The canvas part wired to one of the board's ports.

    @param setup  ownstudio/setup.yaml, parsed
    @param port   "HIGH", "LOW1" or "LOW2"
    @return the part, or an empty dict when nothing is wired there
    """
    canvas = setup.get("canvas") or {}
    nodes = {n.get("id"): n for n in canvas.get("nodes", []) if isinstance(n, dict)}
    board = {i for i, n in nodes.items() if n.get("part") == setup.get("board")}
    for wire in canvas.get("wires", []):
        a, b = wire.get("from") or {}, wire.get("to") or {}
        if a.get("node") in board and a.get("port") == port:
            return nodes.get(b.get("node")) or {}
        if b.get("node") in board and b.get("port") == port:
            return nodes.get(a.get("node")) or {}
    return {}


def _plant_parts(setup_dir: pathlib.Path, setup: dict) -> dict:
    """@brief The components of the simulated plant, by name.

    @param setup_dir  the setup's folder
    @param setup      ownstudio/setup.yaml, parsed
    @return {component name: its parameters}
    """
    plant = setup.get("plant") or {}
    if isinstance(plant, str):
        plant = {"file": plant}
    path = setup_dir / str(plant.get("file", "ownstudio/plant/twist_buck.pulsim"))
    project = json.loads(path.read_text(encoding="utf-8"))
    circuit = project["circuits"][project["active_circuit"]]
    return {c["name"]: c.get("parameters", {}) for c in circuit["components"]}


def _code(setup_dir: pathlib.Path, parts: dict):
    """@brief What setup_routine() sets (V9), as the simulator reads it, or None when it cannot be read.

    @param setup_dir  the setup's folder
    @param parts      the plant's components, for the board's defaults
    @return ownstudio_lab.setup_code.Settings, or None (no main.cpp, no reader, or a setup the simulator refuses)
    """
    try:
        from ownstudio_lab import setup_code
        defaults = setup_code.board_defaults(setup_dir, parts["PWM"])
        settings = setup_code.settings_from(setup_code.read_reading(setup_dir), defaults)
    except Exception:  # the sheets still open without OwnStudio's Python or Node: the plant's values then
        return None
    return None if isinstance(settings, str) else settings


def read(setup_dir: pathlib.Path | str = SETUP) -> dict:
    """@brief The operating point of the setup: the canvas's values first, the plant's for the rest.

    @param setup_dir  the setup's folder
    @return the values in SI units, each name ending in its unit, and under "source" which ones come from the canvas
    """
    setup_dir = pathlib.Path(setup_dir)
    setup = yaml.safe_load((setup_dir / "ownstudio" / "setup.yaml").read_text(encoding="utf-8")) or {}
    parts = _plant_parts(setup_dir, setup)
    board = next((n for n in (setup.get("canvas") or {}).get("nodes", [])
                  if isinstance(n, dict) and n.get("part") == setup.get("board")), {})
    board_values = board.get("values") or {}
    source = (_connected(setup, "HIGH").get("values") or {})
    load = (_connected(setup, "LOW1").get("values") or {})
    code = _code(setup_dir, parts)
    return {
        "v_in_V": float(source.get("voltage", parts["Vin"]["waveform"]["value"])),
        "load_ohm": float(load.get("ohm", parts["Rload"]["resistance"])),
        "inductance_H": float(board_values.get("inductance_H", parts["L"]["inductance"])),
        "ceramic_capacitance_F": float(board_values.get("capacitance_F", parts["C"]["capacitance"])),
        "electrolytic_capacitance_F": float(parts["C_elec"]["capacitance"]),
        # R_esr in the plant is the electrolytic's ESR plus its connection switch.
        "electrolytic_esr_ohm": float(parts["R_esr"]["resistance"]),
        "switching_freq_Hz": code.frequency_hz if code else float(parts["PWM"]["frequency"]),
        "dead_time_s": code.dead_time_s["LEG1"][0] if code else float(parts["PWM"].get("deadtime_s", 0.0)),
        "control_period_s": code.control_period_s if code else float(parts["control_step"]["sample_time"]),
        # The Twist's own values, as the board plant has them, for the sheets to mark.
        "board_inductance_H": float(parts["L"]["inductance"]),
        "board_capacitance_F": float(parts["C"]["capacitance"]),
        "source": {"canvas_source": bool(source), "canvas_load": bool(load),
                   "canvas_L": "inductance_H" in board_values, "canvas_C": "capacitance_F" in board_values,
                   "code": code.origin if code else {}},
    }
