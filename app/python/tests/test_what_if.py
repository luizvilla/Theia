# SPDX-License-Identifier: LGPL-2.1-only
"""V3 (Q256, frame 20): board.yaml holds the hardware's L and C; another value on the canvas is a what-if."""
import json
import pathlib
import tempfile
import textwrap
import unittest
from unittest import mock

import yaml

from ownstudio_lab import what_if

BOARDS = pathlib.Path(__file__).resolve().parents[3] / "boards"


def setup_with(folder: pathlib.Path, twist_values: dict | None) -> pathlib.Path:
    (folder / "ownstudio").mkdir(parents=True)
    twist = {"id": "board", "part": "twist"}
    if twist_values is not None:
        twist["values"] = twist_values
    (folder / "ownstudio" / "setup.yaml").write_text(yaml.safe_dump({"board": "twist", "canvas": {"nodes": [twist], "wires": []}}))
    return folder


class Hardware(unittest.TestCase):
    def test_board_yaml_holds_the_twists_l_and_c(self):
        hardware = what_if.hardware(yaml.safe_load((BOARDS / "twist" / "board.yaml").read_text()))
        self.assertEqual(hardware, {"inductance_H": 33e-6, "capacitance_F": 14.1e-6})

    def test_the_board_plant_has_the_same_values(self):
        # The plant is the board's simulated hardware: it must not drift from board.yaml.
        document = json.loads((BOARDS / "twist" / "plant" / "twist_buck.pulsim").read_text())
        parts = {c["name"]: c["parameters"] for c in document["circuits"][document["active_circuit"]]["components"]}
        hardware = what_if.hardware(yaml.safe_load((BOARDS / "twist" / "board.yaml").read_text()))
        self.assertEqual((parts["L"]["inductance"], parts["C"]["capacitance"]),
                         (hardware["inductance_H"], hardware["capacitance_F"]))


class WhatIfs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        self.env = mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(BOARDS)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def test_the_boards_own_values_are_no_what_if(self):
        for values in (None, {}, {"inductance_H": 33e-6, "capacitance_F": 14.1e-6}):
            with self.subTest(values=values):
                folder = setup_with(self.root / str(len(list(self.root.iterdir()))), values)
                self.assertEqual(what_if.of_setup(folder), [])
                self.assertEqual(what_if.conditions(folder), {"inductance_H": 33e-6, "capacitance_F": 14.1e-6})

    def test_another_l_is_a_what_if_named_with_the_boards_value(self):
        folder = setup_with(self.root / "s", {"inductance_H": 83.1e-6, "capacitance_F": 14.1e-6})
        found = what_if.of_setup(folder)
        self.assertEqual([(w["key"], w["value"], w["board"]) for w in found], [("inductance_H", 83.1e-6, 33e-6)])
        self.assertEqual(what_if.sentence(found), "L 83.1 µH (the board has 33 µH)")
        self.assertEqual(what_if.conditions(folder),
                         {"inductance_H": 83.1e-6, "capacitance_F": 14.1e-6, "what_if": "L 83.1 µH (the board has 33 µH)"})

    def test_a_twin_names_the_values_it_simulated(self):
        # A twin of a board run made with a what-if runs at the record's L, even after the canvas went back.
        folder = setup_with(self.root / "s", None)
        self.assertEqual(what_if.conditions(folder, {"inductance_H": 83.1e-6, "capacitance_F": None}),
                         {"inductance_H": 83.1e-6, "capacitance_F": 14.1e-6, "what_if": "L 83.1 µH (the board has 33 µH)"})

    def test_two_what_ifs_are_both_named(self):
        folder = setup_with(self.root / "s", {"inductance_H": 47e-6, "capacitance_F": 22e-6})
        self.assertEqual(what_if.sentence(what_if.of_setup(folder)),
                         "L 47 µH (the board has 33 µH), C 22 µF (the board has 14.1 µF)")

    def test_a_setup_without_a_known_board_has_no_what_if(self):
        folder = self.root / "s"
        (folder / "ownstudio").mkdir(parents=True)
        (folder / "ownstudio" / "setup.yaml").write_text(textwrap.dedent("board: nothing\ncanvas: {nodes: [], wires: []}\n"))
        self.assertEqual(what_if.of_setup(folder), [])
        self.assertEqual(what_if.conditions(folder), {})


if __name__ == "__main__":
    unittest.main()
