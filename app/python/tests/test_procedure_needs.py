# SPDX-License-Identifier: LGPL-2.1
"""W15 (#117), ADR 0039: a procedure's descriptor says what the experiment needs (sources, loads, instruments);
the Lab's checklist reads it instead of the buck example's fixed rows."""
import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from ownstudio_lab import bridge, calibration, capture  # noqa: E402


class CaptureNeeds(unittest.TestCase):
    def test_the_capture_needs_its_source_on_high_and_a_load_and_no_instrument(self):
        needs = capture.PROCEDURE["needs"]
        self.assertEqual(needs["sources"], [{"port": "HIGH"}])
        self.assertEqual(needs["loads"], [{"port": ["LOW1", "LOW2"]}])
        self.assertEqual(needs["instruments"], [])

    def test_a_procedure_without_needs_needs_what_the_capture_needs(self):
        self.assertEqual(capture.needs_of({"title": "mine"}), capture.PROCEDURE["needs"])
        self.assertEqual(capture.needs_of(None), capture.PROCEDURE["needs"])

    def test_declared_needs_are_kept_and_every_kind_is_a_list(self):
        needs = capture.needs_of({"needs": {"sources": [{"port": "LOW1", "volts": [10, 14]}]}})
        self.assertEqual(needs, {"sources": [{"port": "LOW1", "volts": [10, 14]}], "loads": [], "instruments": []})


class CalibrationNeeds(unittest.TestCase):
    def test_v_low1_needs_a_resistor_and_a_voltmeter_on_low1(self):
        self.assertEqual(calibration.needs_for("V1_LOW"), {
            "sources": [{"port": "HIGH"}],
            "loads": [{"port": "LOW1", "kind": "resistor"}],
            "instruments": [{"kind": "voltmeter", "port": "LOW1"}],
        })

    def test_a_current_sensor_needs_an_ammeter(self):
        self.assertEqual(calibration.needs_for("I2_LOW")["instruments"], [{"kind": "ammeter", "port": "LOW2"}])

    def test_the_descriptor_itself_is_left_as_written(self):
        calibration.needs_for("V2_LOW")
        self.assertEqual(calibration.PROCEDURE["needs"]["loads"], [{"port": "{port}", "kind": "resistor"}])

    def test_each_row_of_the_plan_carries_its_needs(self):
        with tempfile.TemporaryDirectory() as folder:
            (pathlib.Path(folder) / "ownstudio").mkdir()
            (pathlib.Path(folder) / "ownstudio" / "setup.yaml").write_text("board: twist\n")
            rows = {row["sensor"]: row for row in calibration.plan(pathlib.Path(folder))["sensors"]}
        self.assertEqual(rows["V1_LOW"]["needs"], calibration.needs_for("V1_LOW"))
        self.assertEqual(rows["V2_LOW"]["needs"]["loads"], [{"port": "LOW2", "kind": "resistor"}])


class BridgeNeeds(unittest.TestCase):
    def test_a_setup_procedure_brings_its_needs_or_the_captures(self):
        with tempfile.TemporaryDirectory() as folder:
            own = pathlib.Path(folder) / "mine.py"
            own.write_text('PROCEDURE = {"title": "Mine", "targets": ["board"], '
                           '"needs": {"instruments": [{"kind": "oscilloscope", "port": "LOW1"}]}}\n')
            plain = pathlib.Path(folder) / "plain.py"
            plain.write_text('PROCEDURE = {"title": "Plain", "targets": ["board"]}\n')
            mine = bridge._procedure_info(own, "mine.py")
            other = bridge._procedure_info(plain, "plain.py")
        self.assertEqual(mine["needs"], {"sources": [], "loads": [], "instruments": [{"kind": "oscilloscope", "port": "LOW1"}]})
        self.assertEqual(other["needs"], capture.PROCEDURE["needs"])

    def test_a_sequence_takes_the_captures_needs_for_now(self):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "seq.blockly"
            path.write_text(json.dumps({"blocks": {"blocks": [{"type": "ownstudio_seq", "extraState": {"fields": {"title": "S"}}}]}}))
            info = bridge._sequence_info(path, "ownstudio/procedures/seq.blockly")
        self.assertEqual(info["needs"], capture.PROCEDURE["needs"])


if __name__ == "__main__":
    unittest.main()
