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
    # V8: the load on LOW2 when LOW1 has another one. OwnStudio adds and removes this part itself.
    "Rload2": ("load2", "ohm", ("resistance",)),
}
OPTIONAL = {"Rload2"}
MISSING_SOURCE = "Add a source on HIGH"
MISSING_LOAD = "a load on LOW1"
# V8 (Q269): the board's two legs. One resistor takes LOW1, LOW2 or both; a resistor on each is a load per leg.
ONE_LEG_PLANT = "This setup's plant has leg 1 only: wire the load to LOW1 alone."
LEG_OUTPUT = {"LOW1": "L", "LOW2": "L2"}         # the inductor whose pin 1 is that port
ATTACHED = ("Rload", "Rstep", "Rload2")           # attached by pin 0 to the load's port(s)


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


def load_plan(setup: dict, two_legs: bool = True) -> dict[str, list[str]] | str:
    """V8: which plant resistor takes which LOW port, or the sentence refusing the wiring.

    One resistor on LOW1, LOW2 or both is Rload (and the step load Rstep beside it); a resistor on each
    is Rload on LOW1 and Rload2 on LOW2. A plant from before V8 has leg 1 only: LOW2 alone or shared is
    refused, and a second load on LOW2 is left out, as it was.
    """
    low1, low2 = connected_node(setup, "LOW1"), connected_node(setup, "LOW2")
    shared = low1 is not None and low2 is not None and low1.get("id") == low2.get("id")
    if low1 is None and low2 is None:
        return {}
    if not two_legs and (shared or low1 is None):
        return ONE_LEG_PLANT
    if shared:
        return {"Rload": ["LOW1", "LOW2"], "Rstep": ["LOW1", "LOW2"]}
    if low1 is None:
        return {"Rload": ["LOW2"], "Rstep": ["LOW2"]}
    plan = {"Rload": ["LOW1"], "Rstep": ["LOW1"]}
    if low2 is not None and two_legs:
        plan["Rload2"] = ["LOW2"]
    return plan


def canvas_nodes(setup: dict) -> dict[str, dict | None]:
    """The canvas node behind each role: the source on HIGH, the load (on LOW1, else LOW2), the board."""
    board = next((node for node in (setup.get("canvas") or {}).get("nodes", [])
                  if isinstance(node, dict) and node.get("part") == setup.get("board")), None)
    low1, low2 = connected_node(setup, "LOW1"), connected_node(setup, "LOW2")
    load2 = low2 if low1 is not None and low2 is not None and low1.get("id") != low2.get("id") else None
    return {"source": connected_node(setup, "HIGH"), "load": low1 or low2, "load2": load2, "board": board}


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


def _second_load(circuit: dict, parts: dict, wanted: bool) -> bool:
    """Add Rload2 (a copy of Rload beside leg 2, grounded) or take it away with its wires; True on a change."""
    present = parts.get("Rload2")
    if wanted == (present is not None):
        return False
    if present is None:
        twin = json.loads(json.dumps(parts["Rload"]))
        twin["id"] = str(uuid.uuid5(uuid.NAMESPACE_URL, "ownstudio/twist/load/Rload2"))
        twin["name"], twin["y"] = "Rload2", twin["y"] + 400
        ground = parts.get("GND2") or parts["GND"]
        circuit["components"].append(twin)
        circuit["wires"].append({"id": str(uuid.uuid5(uuid.NAMESPACE_URL, "ownstudio/twist/load/Rload2/gnd")),
                                 "segments": [{"x1": twin["x"], "y1": twin["y"] + 40, "x2": ground["x"], "y2": ground["y"] - 20}],
                                 "start_connection": {"component_id": ground["id"], "pin_index": 0},
                                 "end_connection": {"component_id": twin["id"], "pin_index": 1},
                                 "junctions": [], "node_name": "gnd", "alias": "GND"})
        parts["Rload2"] = twin
    else:
        circuit["components"] = [c for c in circuit["components"] if c is not present]
        circuit["wires"] = [w for w in circuit["wires"] if present["id"] not in
                            {w.get("start_connection", {}).get("component_id"), w.get("end_connection", {}).get("component_id")}]
        del parts["Rload2"]
    return True


def _attach_load(document: dict, plan: dict[str, list[str]]) -> bool:
    """Wire each plant resistor of `plan` to the leg outputs of its ports; True when the plant changed.

    Only the wires from Rload's, Rstep's and Rload2's pin 0 to an inductor's output are OwnStudio's, and
    Rload2 itself: the rest of the plant, as the board ships it or as PulsimGui saved it, is left alone.
    """
    circuit = (document.get("circuits") or {}).get(document.get("active_circuit") or "main") or {}
    parts = {c.get("name"): c for c in circuit.get("components", []) if isinstance(c, dict)}
    if not plan or any(name not in parts for name in ("Rload", "Rstep")) \
            or any(LEG_OUTPUT[p] not in parts for ports in plan.values() for p in ports):
        return False
    changed = _second_load(circuit, parts, "Rload2" in plan)
    ids = {name: parts[name]["id"] for name in (*ATTACHED, *LEG_OUTPUT.values()) if name in parts}
    outputs = {ids[n] for n in LEG_OUTPUT.values() if n in ids}

    def attached(wire: dict) -> bool:
        ends = {(wire[e]["component_id"], wire[e]["pin_index"]) for e in ("start_connection", "end_connection")
                if isinstance(wire.get(e), dict)}
        return any((ids[a], 0) in ends for a in ATTACHED if a in ids) and any((o, 1) in ends for o in outputs)

    def wire(name: str, port: str) -> dict:
        inductor, part = parts[LEG_OUTPUT[port]], parts[name]
        return {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"ownstudio/twist/load/{name}/{port}")),
                "segments": [{"x1": inductor["x"] + 40, "y1": inductor["y"], "x2": part["x"], "y2": part["y"] - 40}],
                "start_connection": {"component_id": inductor["id"], "pin_index": 1},
                "end_connection": {"component_id": part["id"], "pin_index": 0},
                "junctions": [], "node_name": port.lower(), "alias": port}

    wires = circuit.get("wires", [])
    kept = [w for w in wires if not attached(w)]
    want = [wire(name, port) for name, ports in plan.items() for port in ports]
    key = lambda w: (w["start_connection"]["component_id"], w["end_connection"]["component_id"])
    if sorted(map(key, (w for w in wires if attached(w)))) == sorted(map(key, want)):
        return changed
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
    missing = sorted(set(NAMED) - OPTIONAL - components.keys())
    if missing:
        raise PlantValuesError(f"the plant is missing named component(s): {', '.join(missing)}")
    missing = missing_for_simulation(setup)
    plan = load_plan(setup, two_legs="L2" in components) if missing is None else {}
    if isinstance(plan, str):
        missing, plan = plan, {}
    rewired = _attach_load(document, plan)
    components = _components(document)
    written: dict[str, float] = {}
    twins = False
    for name, value in values.items():
        if name not in components:
            continue            # Rload2 on a plant from before V8: LOW2's load is not simulated there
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
    if written or twins or rewired:
        path.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    return {"written": written, "values": values, "plant": str(path.relative_to(mission)),
            "missing": missing, "loads": plan}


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
