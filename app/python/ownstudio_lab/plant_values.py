# SPDX-License-Identifier: LGPL-2.1
"""The setup canvas is the one home of the plant's values (F2, Q172).

The board plant (``ownstudio/plant/*.pulsim``) has four named components whose
values belong to the canvas: ``Vin`` (the source wired to HIGH), ``Rload`` (the
resistor wired to LOW1), ``L`` and ``C`` (the board's values, set by Design).
This module writes them from ``setup.yaml`` into the plant file, as plain JSON
edits, so it is quick enough to run on every canvas save and never needs Qt or
Pulsim. A value the canvas does not hold yet (no source, no load) is left as it
is in the file; the simulator refuses to run without them (F3, Q173b).

    python -m ownstudio_lab.plant_values write <setup>   # JSON: what was written
    python -m ownstudio_lab.plant_values check <setup>   # JSON: what is missing to simulate
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import sys
import uuid

import yaml

# Component name -> (canvas role, value key on that canvas node, parameter path in the plant).
NAMED = {
    "Vin": ("source", "voltage", ("waveform", "value")),
    "Rload": ("load", "ohm", ("resistance",)),
    "L": ("board", "inductance_H", ("inductance",)),
    "C": ("board", "capacitance_F", ("capacitance",)),
}
MISSING_SOURCE = "Add a source on HIGH"
MISSING_LOAD = "a load on LOW1"
# V8 (Q269): the board's two legs; one resistor takes LOW1, LOW2 or both. A load on each leg waits for slice 6.
INDEPENDENT_LEGS = "A load on each leg (independent legs) is not simulated yet: one resistor on LOW1, LOW2 or both is."
ONE_LEG_PLANT = "This setup's plant has leg 1 only: wire the load to LOW1 alone."
LEG_OUTPUT = {"LOW1": "L", "LOW2": "L2"}         # the inductor whose pin 1 is that port
ATTACHED = ("Rload", "Rstep")                     # attached by pin 0 to the load's port(s)


class PlantValuesError(RuntimeError):
    """The setup or its plant cannot be read; the message is for the user."""


def read_setup(mission: pathlib.Path) -> dict:
    path = mission / "ownstudio" / "setup.yaml"
    if not path.is_file():
        raise PlantValuesError("this folder is not a setup (ownstudio/setup.yaml is missing)")
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {}


def plant_path(mission: pathlib.Path, setup: dict) -> pathlib.Path:
    config = setup.get("plant")
    file = config if isinstance(config, str) else (config or {}).get("file")
    if not file:
        raise PlantValuesError("this setup has no board plant; create it again from a board that supplies one")
    path = mission / str(file)
    if not path.is_file():
        raise PlantValuesError(f"the setup plant is missing: {path}")
    return path


def connected_node(setup: dict, board_port: str) -> dict | None:
    """The canvas node wired to one of the board's ports, if any."""
    canvas = setup.get("canvas") or {}
    nodes = {node.get("id"): node for node in canvas.get("nodes", []) if isinstance(node, dict)}
    board_ids = {node_id for node_id, node in nodes.items() if node.get("part") == setup.get("board")}
    for wire in canvas.get("wires", []):
        if not isinstance(wire, dict):
            continue
        left, right = wire.get("from") or {}, wire.get("to") or {}
        if left.get("node") in board_ids and left.get("port") == board_port:
            return nodes.get(right.get("node"))
        if right.get("node") in board_ids and right.get("port") == board_port:
            return nodes.get(left.get("node"))
    return None


def load_ports(setup: dict) -> list[str]:
    """The board's LOW ports wired to the load: LOW1, LOW2, or both when one resistor takes them (V8)."""
    low1, low2 = connected_node(setup, "LOW1"), connected_node(setup, "LOW2")
    if low1 is not None and low2 is not None:
        return ["LOW1", "LOW2"] if low1.get("id") == low2.get("id") else ["LOW1"]
    return ["LOW1"] if low1 is not None else ["LOW2"] if low2 is not None else []


def canvas_nodes(setup: dict) -> dict[str, dict | None]:
    """The canvas node behind each role: the source on HIGH, the load (on LOW1, else LOW2), the board."""
    board = next((node for node in (setup.get("canvas") or {}).get("nodes", [])
                  if isinstance(node, dict) and node.get("part") == setup.get("board")), None)
    load = connected_node(setup, "LOW1") or connected_node(setup, "LOW2")
    return {"source": connected_node(setup, "HIGH"), "load": load, "board": board}


def canvas_values(setup: dict) -> dict[str, float]:
    """The named values the canvas holds now; absent ones are simply not in the result."""
    nodes = canvas_nodes(setup)
    values: dict[str, float] = {}
    for name, (role, key, _) in NAMED.items():
        raw = ((nodes[role] or {}).get("values") or {}).get(key)
        if raw is None:
            continue
        value = float(raw)
        if not math.isfinite(value) or value <= 0:
            raise PlantValuesError(f"the canvas's {name} value must be positive")
        values[name] = value
    return values


def missing_for_simulation(setup: dict) -> str | None:
    """One sentence saying what the canvas lacks before it can be simulated, or None."""
    nodes = canvas_nodes(setup)
    source, load = nodes["source"] is not None, nodes["load"] is not None
    low1, low2 = connected_node(setup, "LOW1"), connected_node(setup, "LOW2")
    if low1 is not None and low2 is not None and low1.get("id") != low2.get("id"):
        return INDEPENDENT_LEGS
    if source and load:
        return None
    if not source and not load:
        return f"{MISSING_SOURCE} and {MISSING_LOAD} to simulate."
    return f"{MISSING_SOURCE} to simulate." if not source else f"Add {MISSING_LOAD} to simulate."


def _components(document: dict) -> dict[str, dict]:
    circuit = (document.get("circuits") or {}).get(document.get("active_circuit") or "main") or {}
    return {c.get("name"): c for c in circuit.get("components", []) if isinstance(c, dict)}


def _get(component: dict, path: tuple[str, ...]):
    node = component.get("parameters") or {}
    for key in path:
        node = node.get(key) if isinstance(node, dict) else None
    return node


def _set(component: dict, path: tuple[str, ...], value: float) -> None:
    node = component.setdefault("parameters", {})
    for key in path[:-1]:
        node = node.setdefault(key, {})
    node[path[-1]] = value


def _attach_load(document: dict, ports: list[str]) -> bool:
    """Wire Rload (and the step load Rstep) to the leg outputs of `ports`; True when the wiring changed.

    Only the wires from Rload's and Rstep's pin 0 to an inductor's output are OwnStudio's: the rest
    of the plant, as the board ships it or as PulsimGui saved it, is left alone.
    """
    circuit = (document.get("circuits") or {}).get(document.get("active_circuit") or "main") or {}
    parts = {c.get("name"): c for c in circuit.get("components", []) if isinstance(c, dict)}
    if not ports or any(name not in parts for name in ATTACHED) or any(LEG_OUTPUT[p] not in parts for p in ports):
        return False
    ids = {name: parts[name]["id"] for name in (*ATTACHED, *LEG_OUTPUT.values()) if name in parts}
    outputs = {ids[n] for n in LEG_OUTPUT.values() if n in ids}

    def attached(wire: dict) -> bool:
        ends = {(wire[e]["component_id"], wire[e]["pin_index"]) for e in ("start_connection", "end_connection")
                if isinstance(wire.get(e), dict)}
        return any((ids[a], 0) in ends for a in ATTACHED) and any((o, 1) in ends for o in outputs)

    def wire(name: str, port: str) -> dict:
        inductor, part = parts[LEG_OUTPUT[port]], parts[name]
        return {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"ownstudio/twist/load/{name}/{port}")),
                "segments": [{"x1": inductor["x"] + 40, "y1": inductor["y"], "x2": part["x"], "y2": part["y"] - 40}],
                "start_connection": {"component_id": inductor["id"], "pin_index": 1},
                "end_connection": {"component_id": part["id"], "pin_index": 0},
                "junctions": [], "node_name": port.lower(), "alias": port}

    wires = circuit.get("wires", [])
    kept = [w for w in wires if not attached(w)]
    want = [wire("Rload", port) for port in ports] + [wire("Rstep", port) for port in ports]
    key = lambda w: (w["start_connection"]["component_id"], w["end_connection"]["component_id"])
    if sorted(map(key, (w for w in wires if attached(w)))) == sorted(map(key, want)):
        return False
    circuit["wires"] = kept + want
    return True


def write_plant(mission: pathlib.Path) -> dict:
    """Write the canvas's named values, and where the load is wired, into the plant file; rewrite it only on a change."""
    mission = pathlib.Path(mission).resolve()
    setup = read_setup(mission)
    path = plant_path(mission, setup)
    values = canvas_values(setup)
    document = json.loads(path.read_text(encoding="utf-8"))
    components = _components(document)
    missing = sorted(set(NAMED) - components.keys())
    if missing:
        raise PlantValuesError(f"the plant is missing named component(s): {', '.join(missing)}")
    written: dict[str, float] = {}
    twins = False
    for name, value in values.items():
        component, parameter = components[name], NAMED[name][2]
        current = _get(component, parameter)
        if current is None or float(current) != value:
            _set(component, parameter, value)
            written[name] = value
        # V8: the board's two legs are the same: leg 2 has leg 1's L and C.
        twin = components.get(f"{name}2") if name in ("L", "C") else None
        if twin is not None and _get(twin, parameter) != _get(component, parameter):
            _set(twin, parameter, float(_get(component, parameter)))
            twins = True
    missing = missing_for_simulation(setup)
    ports = load_ports(setup) if missing is None else []
    if ports and any(LEG_OUTPUT[port] not in components for port in ports):
        missing, ports = ONE_LEG_PLANT, []
    rewired = _attach_load(document, ports)
    if written or twins or rewired:
        path.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    return {"written": written, "values": values, "plant": str(path.relative_to(mission)),
            "missing": missing, "load_ports": ports}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["write", "check"])
    parser.add_argument("setup", type=pathlib.Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "write":
            result = write_plant(args.setup)
        else:
            result = {"missing": missing_for_simulation(read_setup(args.setup.resolve()))}
    except (PlantValuesError, OSError, ValueError) as exc:
        print(json.dumps({"error": str(exc)}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
