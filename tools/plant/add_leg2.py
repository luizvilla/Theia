#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1
"""V8 (ADR 0028, Q269): give the Twist plant its second leg, as a copy of leg 1.

Leg 1 keeps its names (S_hs, S_ls, D_hs, D_ls, L, C, R_esr, C_elec), so a plant
from before has the same leg 1; leg 2's parts end in 2 and sit below leg 1 on
HIGH and GND, with LOW2 as its output. The source and the loads (Vin, Rload,
Rstep, S_step) are not the board's: OwnStudio attaches them as the canvas wires
them (ownstudio_lab.plant_values). Run once; the file is then edited in PulsimGui.

    python tools/plant/add_leg2.py boards/twist/plant/twist_buck.pulsim
"""
import copy
import json
import sys
import uuid

LEG = ["S_hs", "S_ls", "D_hs", "D_ls", "L", "C", "R_esr", "C_elec", "GND"]   # GND2: the same node, drawn by leg 2
DY = 400                                    # leg 2 is drawn this far below leg 1
NETS = {"SW": ("sw2", "SW2"), "LOW1": ("low2", "LOW2"), "ELEC": ("elec2", "ELEC2")}


def main(path):
    document = json.load(open(path))
    circuit = document["circuits"][document["active_circuit"]]
    parts = {c["name"]: c for c in circuit["components"]}
    if "S_hs2" in parts:
        sys.exit(f"{path} already has leg 2")
    ids = {}
    for name in LEG:
        twin = copy.deepcopy(parts[name])
        twin["id"] = str(uuid.uuid5(uuid.NAMESPACE_URL, f"ownstudio/twist/leg2/{name}"))
        twin["name"] = f"{name}2"
        twin["y"] += DY
        ids[parts[name]["id"]] = twin["id"]
        circuit["components"].append(twin)
    wires = []
    for wire in circuit["wires"]:
        ends = [wire["start_connection"]["component_id"], wire["end_connection"]["component_id"]]
        inside = [e in ids for e in ends]
        if not any(inside):
            continue
        if not all(inside):
            continue                        # leg 1 to the source or a load: not the board's
        twin = copy.deepcopy(wire)
        twin["id"] = str(uuid.uuid5(uuid.NAMESPACE_URL, f"ownstudio/twist/leg2/wire/{wire['id']}"))
        for end in ("start_connection", "end_connection"):
            twin[end]["component_id"] = ids.get(twin[end]["component_id"], twin[end]["component_id"])
        for segment in twin["segments"]:
            segment["y1"] += DY
            segment["y2"] += DY
        if wire.get("alias") in NETS:
            twin["node_name"], twin["alias"] = NETS[wire["alias"]]
        wires.append(twin)
    # Leg 2 takes HIGH from leg 1's high-side switch.
    s_hs, s_hs2 = parts["S_hs"], ids[parts["S_hs"]["id"]]
    wires.append({"id": str(uuid.uuid5(uuid.NAMESPACE_URL, "ownstudio/twist/leg2/wire/high")),
                  "segments": [{"x1": s_hs["x"], "y1": s_hs["y"] - 20, "x2": s_hs["x"] - 60, "y2": s_hs["y"] - 20},
                               {"x1": s_hs["x"] - 60, "y1": s_hs["y"] - 20, "x2": s_hs["x"] - 60, "y2": s_hs["y"] + DY - 20},
                               {"x1": s_hs["x"] - 60, "y1": s_hs["y"] + DY - 20, "x2": s_hs["x"], "y2": s_hs["y"] + DY - 20}],
                  "start_connection": {"component_id": s_hs["id"], "pin_index": 0},
                  "end_connection": {"component_id": s_hs2, "pin_index": 0},
                  "junctions": [], "node_name": "high", "alias": "HIGH"})
    circuit["wires"] += wires
    for part in circuit["components"]:
        if part["type"] == "C_BLOCK":
            part["parameters"]["n_outputs"] = 2     # a duty per leg (control_block.cpp)
    document["name"] = circuit["name"] = "Twist buck · two legs"
    json.dump(document, open(path, "w"), indent=2)
    open(path, "a").write("\n")
    print(f"{path}: leg 2 added ({len(LEG) - 1} parts, {len(wires)} wires)")


if __name__ == "__main__":
    main(sys.argv[1])
