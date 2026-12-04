# SPDX-License-Identifier: LGPL-2.1
"""F2 (Q172) and F3 (Q173b): the canvas writes the plant's named values; no source, no simulation."""
import json
import pathlib
import shutil
import tempfile
import unittest

import yaml

from ownstudio_lab.plant_values import missing_for_simulation, write_plant

ROOT = pathlib.Path(__file__).resolve().parents[3]
SOURCE = {"id": "source", "part": "dc-source", "values": {"voltage": 30.0, "limit": 1.0}}
LOAD = {"id": "load", "part": "resistor", "values": {"ohm": 33.0}}
WIRES = [
    {"from": {"node": "source", "port": "out"}, "to": {"node": "board", "port": "HIGH"}},
    {"from": {"node": "board", "port": "LOW1"}, "to": {"node": "load", "port": "in"}},
]


class _Plant(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.setup = pathlib.Path(self.tmp.name)
        (self.setup / "ownstudio" / "plant").mkdir(parents=True)
        self.plant = self.setup / "ownstudio" / "plant" / "twist_buck.pulsim"
        shutil.copy2(ROOT / "boards/twist/plant/twist_buck.pulsim", self.plant)

    def tearDown(self):
        self.tmp.cleanup()

    def canvas(self, nodes, wires=()):
        setup = {"name": "t", "board": "twist", "plant": {"file": "ownstudio/plant/twist_buck.pulsim"},
                 "canvas": {"nodes": nodes, "wires": list(wires)}}
        (self.setup / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump(setup, sort_keys=False))
        return setup

    def plant_values(self):
        document = json.loads(self.plant.read_text())
        parts = {c["name"]: c["parameters"] for c in document["circuits"]["main"]["components"]}
        return {"Vin": parts["Vin"]["waveform"]["value"], "Rload": parts["Rload"]["resistance"],
                "L": parts["L"]["inductance"], "C": parts["C"]["capacitance"]}


class PlantValues(_Plant):
    def test_the_plant_file_follows_every_canvas_value(self):
        board = {"id": "board", "part": "twist", "values": {"inductance_H": 22.7e-6, "capacitance_F": 18.7e-6}}
        self.canvas([SOURCE, board, LOAD], WIRES)
        result = write_plant(self.setup)
        self.assertEqual(self.plant_values(), {"Vin": 30.0, "Rload": 33.0, "L": 22.7e-6, "C": 18.7e-6})
        self.assertEqual(set(result["written"]), {"Vin", "Rload", "L", "C"})
        self.assertIsNone(result["missing"])

        # A Design change (L) reaches the file; nothing else is rewritten.
        board["values"]["inductance_H"] = 52e-6
        self.canvas([SOURCE, board, LOAD], WIRES)
        self.assertEqual(write_plant(self.setup)["written"], {"L": 52e-6})
        self.assertEqual(self.plant_values()["L"], 52e-6)

    def test_an_unchanged_canvas_leaves_the_file_untouched(self):
        self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD], WIRES)
        write_plant(self.setup)
        before = self.plant.stat().st_mtime_ns, self.plant.read_bytes()
        self.assertEqual(write_plant(self.setup)["written"], {})
        self.assertEqual((self.plant.stat().st_mtime_ns, self.plant.read_bytes()), before)

    def test_without_a_source_vin_is_left_alone_and_simulation_is_refused(self):
        template = self.plant_values()
        board = {"id": "board", "part": "twist", "values": {"inductance_H": 22.7e-6}}
        setup = self.canvas([board])
        result = write_plant(self.setup)
        self.assertEqual(result["written"], {"L": 22.7e-6})
        self.assertEqual(self.plant_values()["Vin"], template["Vin"])
        self.assertEqual(result["missing"], "Add a source on HIGH and a load on LOW1 to simulate.")
        self.assertEqual(missing_for_simulation(setup), result["missing"])

    def test_the_refusal_names_only_what_is_missing(self):
        board = {"id": "board", "part": "twist"}
        self.assertEqual(missing_for_simulation(self.canvas([SOURCE, board], WIRES[:1])), "Add a load on LOW1 to simulate.")
        self.assertEqual(missing_for_simulation(self.canvas([board, LOAD], WIRES[1:])), "Add a source on HIGH to simulate.")
        # Placed but not wired counts as missing: the simulator follows the wires.
        self.assertEqual(missing_for_simulation(self.canvas([SOURCE, board, LOAD])),
                         "Add a source on HIGH and a load on LOW1 to simulate.")


if __name__ == "__main__":
    unittest.main()


LOW2 = {"from": {"node": "board", "port": "LOW2"}, "to": {"node": "load", "port": "in"}}


class LoadOnTheLegs(_Plant):
    """V8 (Q269): the plant is the board's two legs; the load is attached where the canvas wires it."""

    def load_ports(self):
        """The LOW nets Rload and Rstep are wired to in the plant file, by the leg output (L or L2) they meet."""
        document = json.loads(self.plant.read_text())
        circuit = document["circuits"]["main"]
        names = {c["id"]: c["name"] for c in circuit["components"]}
        out = {}
        for wire in circuit["wires"]:
            ends = {(names[wire[e]["component_id"]], wire[e]["pin_index"]) for e in ("start_connection", "end_connection")}
            for attached in ("Rload", "Rstep", "Rload2"):
                if (attached, 0) in ends:
                    other = (ends - {(attached, 0)}).pop()
                    out.setdefault(attached, set()).add(other)
        return out

    def test_one_resistor_on_low1_and_low2_takes_both_legs(self):
        board = {"id": "board", "part": "twist", "values": {"inductance_H": 40e-6, "capacitance_F": 20e-6}}
        self.canvas([SOURCE, board, LOAD], WIRES + [LOW2])
        result = write_plant(self.setup)
        self.assertIsNone(result["missing"])
        self.assertEqual(self.load_ports()["Rload"], {("L", 1), ("L2", 1)})
        # The board's two legs are the same: leg 2 follows L and C.
        parts = {c["name"]: c["parameters"] for c in json.loads(self.plant.read_text())["circuits"]["main"]["components"]}
        self.assertEqual((parts["L2"]["inductance"], parts["C2"]["capacitance"]), (40e-6, 20e-6))
        # Back to LOW1 alone: leg 2 is let go, and the file says so.
        self.canvas([SOURCE, board, LOAD], WIRES)
        write_plant(self.setup)
        self.assertEqual(self.load_ports(), {"Rload": {("L", 1)}, "Rstep": {("L", 1)}})

    def test_a_load_on_low2_alone_is_leg_2(self):
        self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD], WIRES[:1] + [LOW2])
        result = write_plant(self.setup)
        self.assertIsNone(result["missing"])
        self.assertEqual(self.load_ports(), {"Rload": {("L2", 1)}, "Rstep": {("L2", 1)}})

    def test_a_load_on_each_leg_is_attached_to_its_own_leg(self):
        # Luiz's trial wires 10 ohm on LOW1 and 33 ohm on LOW2: both legs switch, each into its own load.
        other = {"id": "load2", "part": "resistor", "values": {"ohm": 20.0}}
        wires = WIRES + [{"from": {"node": "board", "port": "LOW2"}, "to": {"node": "load2", "port": "in"}}]
        setup = self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD, other], wires)
        self.assertIsNone(missing_for_simulation(setup))
        result = write_plant(self.setup)
        self.assertEqual(result["written"], {"Vin": 30.0, "Rload": 33.0, "Rload2": 20.0})
        self.assertEqual(self.load_ports(), {"Rload": {("L", 1)}, "Rstep": {("L", 1)}, "Rload2": {("L2", 1)}})
        # LOW2's load taken away: Rload2 leaves the plant, its wires with it.
        self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD, other], WIRES)
        write_plant(self.setup)
        names = [c["name"] for c in json.loads(self.plant.read_text())["circuits"]["main"]["components"]]
        self.assertNotIn("Rload2", names)
        self.assertEqual(self.load_ports(), {"Rload": {("L", 1)}, "Rstep": {("L", 1)}})

    def test_a_plant_from_before_has_leg_1_only(self):
        one_leg = json.loads(self.plant.read_text())
        circuit = one_leg["circuits"]["main"]
        leg2 = {c["id"] for c in circuit["components"] if c["name"].endswith("2")}
        circuit["components"] = [c for c in circuit["components"] if c["id"] not in leg2]
        circuit["wires"] = [w for w in circuit["wires"] if not {w["start_connection"]["component_id"],
                                                                w["end_connection"]["component_id"]} & leg2]
        self.plant.write_text(json.dumps(one_leg))
        self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD], WIRES + [LOW2])
        result = write_plant(self.setup)
        self.assertEqual(result["missing"], "This setup's plant has leg 1 only: wire the load to LOW1 alone.")
        self.assertEqual(self.load_ports(), {"Rload": {("L", 1)}, "Rstep": {("L", 1)}})
        # A load on each leg, as Luiz's trial (a setup made before V8): leg 1 and its load, as before.
        other = {"id": "load2", "part": "resistor", "values": {"ohm": 20.0}}
        self.canvas([SOURCE, {"id": "board", "part": "twist"}, LOAD, other],
                    WIRES + [{"from": {"node": "board", "port": "LOW2"}, "to": {"node": "load2", "port": "in"}}])
        result = write_plant(self.setup)
        self.assertIsNone(result["missing"])
        self.assertEqual(self.load_ports(), {"Rload": {("L", 1)}, "Rstep": {("L", 1)}})
