# SPDX-License-Identifier: LGPL-2.1
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from fake_board import FakeShellPort
from ownstudio_lab.boards import Board
from ownstudio_lab.bridge import Bridge
from ownstudio_lab.thingset import ThingSet

PYTHON_DIR = pathlib.Path(__file__).resolve().parents[1]


class Fixture(unittest.TestCase):
    def setUp(self):
        self.boards = [Board("A", "TWIST_V1_4_2", {"1.0": "/dev/a0", "1.2": "/dev/a1"})]
        self.ports = []

        def open_link(board):
            port = FakeShellPort()
            self.ports.append(port)
            link = ThingSet(port, timeout=0.3)
            link.start()
            return board.ports["1.2"], link

        self.bridge = Bridge(find=lambda: list(self.boards), open_link=open_link)

    def call(self, method, **params):
        return self.bridge.handle({"id": 7, "method": method, "params": params})


class Methods(Fixture):
    def test_tests_needs_a_catalogue(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIn("no tests/catalogue.yaml", self.call("tests", mission=tmp)["error"])

    def test_design_runs_a_mission_script(self):
        with tempfile.TemporaryDirectory() as tmp:
            (pathlib.Path(tmp) / "design").mkdir()
            (pathlib.Path(tmp) / "design" / "sizing.py").write_text(
                "import json, sys\nprint(json.dumps({'args': sys.argv[1:]}))\n")
            self.assertEqual(self.call("design", mission=tmp, script="sizing", args=["--x", 1])["result"],
                             {"args": ["--json", "--x", "1"]})
            self.assertIn("not a design script", self.call("design", mission=tmp, script="../x")["error"])
            self.assertIn("no design/loop.py", self.call("design", mission=tmp, script="loop")["error"])

    def test_procedures_are_listed_without_running_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = pathlib.Path(tmp) / "tests" / "procedures"
            folder.mkdir(parents=True)
            (folder / "step.py").write_text('"""Step.\n\nMore."""\nraise SystemExit("never run")\n'
                                            'PROCEDURE = {"title": "Step", "targets": ["simulator"], "tests": ["T1"],'
                                            ' "power_on": {"group": "C", "name": "M", "value": 1}}\n')
            (folder / "helper.py").write_text("X = 1\n")
            found = self.call("procedures", mission=tmp)["result"]
            self.assertEqual(found, [{"path": "tests/procedures/step.py", "title": "Step", "targets": ["simulator"],
                                      "tests": ["T1"], "level": "", "power_on": True, "doc": "Step.",
                                      # W15, ADR 0039: no needs written, the capture's
                                      "needs": {"sources": [{"port": "HIGH"}], "loads": [{"port": ["LOW1", "LOW2"]}],
                                                "instruments": []}}])

    def test_a_setups_sequences_and_its_hand_edited_procedures_are_listed(self):
        """W4: ownstudio/procedures/ holds sequences (.blockly) and procedures made with "Edit as Python"."""
        with tempfile.TemporaryDirectory() as tmp:
            mission = pathlib.Path(tmp)
            own = mission / "ownstudio" / "procedures"
            own.mkdir(parents=True)
            power = {"type": "ownstudio_power", "extraState": {"text": "With the power on", "fields": {}}}
            seq = {"type": "ownstudio_seq", "extraState": {"text": "Setup check", "fields": {"record": "steps", "title": "Load steps"}},
                   "inputs": {"STEPS": {"block": {"type": "ownstudio_wait", "next": {"block": power}}}}}
            (own / "steps.blockly").write_text(json.dumps({"blocks": {"languageVersion": 0, "blocks": [seq]}}))
            (own / "empty.blockly").write_text(json.dumps({"blocks": {"languageVersion": 0, "blocks": []}}))
            (own / "capture.py").write_text((pathlib.Path(__file__).parent / "data" / "capture_sequence.py").read_text())
            found = {p["path"]: p for p in self.call("procedures", mission=tmp)["result"]}
            self.assertEqual(found["ownstudio/procedures/steps.blockly"]["title"], "Load steps")
            self.assertTrue(found["ownstudio/procedures/steps.blockly"]["power_on"])
            self.assertTrue(found["ownstudio/procedures/steps.blockly"]["sequence"])
            self.assertEqual(found["ownstudio/procedures/empty.blockly"]["problem"], "it holds no sequence")
            self.assertEqual(found["ownstudio/procedures/capture.py"]["title"], "Capture: reference step")   # "twist": TWIST read as None
            self.assertTrue(found["ownstudio/procedures/capture.py"]["power_on"])

    def test_a_setup_gets_its_boards_default_capture_without_example_extras(self):
        with tempfile.TemporaryDirectory() as tmp:
            mission = pathlib.Path(tmp)
            (mission / "ownstudio").mkdir()
            (mission / "ownstudio" / "setup.yaml").write_text("board: twist\n")
            boards = pathlib.Path(__file__).resolve().parents[3] / "boards"
            with mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(boards)}):
                found = self.call("procedures", mission=tmp)["result"]
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["title"], "Capture: reference step")
            self.assertEqual(found[0]["targets"], ["board", "simulator"])
            self.assertEqual([c["label"] for c in found[0]["capture"]["channels"]], ["V_LOW1", "I_LOW1"])
            self.assertEqual(found[0]["capture"]["reference"]["to"], 12.0)

    def test_capture_probes_on_the_canvas_override_the_board_defaults(self):
        with tempfile.TemporaryDirectory() as tmp:
            mission = pathlib.Path(tmp)
            (mission / "ownstudio").mkdir()
            (mission / "ownstudio" / "setup.yaml").write_text(
                "board: twist\ncanvas:\n  probes:\n    - {kind: capture, label: Duty, object: rDuty, unit: '%'}\n"
                "    - {kind: monitor, label: Slow voltage, object: rV1Low_V, unit: V}\n")
            boards = pathlib.Path(__file__).resolve().parents[3] / "boards"
            with mock.patch.dict("os.environ", {"OWNSTUDIO_BOARDS": str(boards)}):
                capture = self.call("procedures", mission=tmp)["result"][0]["capture"]
            self.assertEqual(capture["channels"], [{"label": "Duty", "object": "rDuty", "unit": "%"}])

    def test_tests_gives_states(self):
        with tempfile.TemporaryDirectory() as tmp:
            m = pathlib.Path(tmp)
            (m / "tests").mkdir()
            (m / "tests" / "catalogue.yaml").write_text(
                "tabs: [{id: a, title: A}]\ntests:\n  - {id: T1, tab: a, level: L0, title: t, criterion: c, "
                "status: implemented, target: pc, requirements: [R1]}\n")
            (m / "requirements.yaml").write_text("requirements:\n  - {id: R1, title: R, verified_by: [T1]}\n")
            result = self.call("tests", mission=tmp)["result"]
            self.assertEqual((result["tests"][0]["state"], result["requirements"][0]["state"]), ("not_run", "untested"))


    def test_status_lists_boards(self):
        answer = self.call("status")
        self.assertEqual(answer["id"], 7)
        self.assertEqual(answer["result"]["boards"][0]["serial_number"], "A")
        self.assertIsNone(answer["result"]["link"])

    def test_connect_reads_the_build_identity(self):
        link = self.call("connect", serial_number="A")["result"]
        self.assertEqual(link["port"], "/dev/a1")
        self.assertEqual(link["build"]["rSourceHash"], "53f91fdde3f983f4")

    def _with_sensors(self):
        node = {"rGain": 0.044219, "rOffset": -87.9264, "rDefaultGain": 0.045, "rDefaultOffset": -92.203,
                "rOrigin": "user", "rDate": "2026-12-11", "rStatus": "in use", "wGain": 0.044219,
                "wOffset": -87.9264, "wDate": "2026-12-11", "xStore": [], "xForget": []}
        moved = dict(node, rGain=0.045, rOffset=-92.203, rOrigin="devicetree", rDate="",
                     rStatus="made for another sensor: the devicetree's in use")
        tree = FakeShellPort().tree
        tree["Sensors"] = {"V1_LOW": node, "V2_LOW": moved}

        def open_link(board):
            port = FakeShellPort(tree=tree)
            self.ports.append(port)
            link = ThingSet(port, timeout=0.3)
            link.start()
            return board.ports["1.2"], link
        self.bridge.open_link = open_link

    def test_connect_reads_each_sensors_node(self):
        # W9 (Q296): the board's calibration, read with the link, so after every upload too.
        self._with_sensors()
        sensors = self.call("connect", serial_number="A")["result"]["sensors"]
        self.assertEqual(sorted(sensors), ["V1_LOW", "V2_LOW"])
        self.assertEqual(sensors["V1_LOW"]["rOrigin"], "user")
        self.assertEqual(sensors["V2_LOW"]["rStatus"], "made for another sensor: the devicetree's in use")
        self.assertNotIn("xStore", sensors["V1_LOW"])      # the functions are not values

    def test_the_calibration_plan_reads_each_sensors_node(self):
        # W10's bench session (2026-12-14): a real board answers ?Sensors with each sub-group as null, so the plan
        # had no board values and Calibrate sensors offered no sensor. The plan reads each node, as the link does.
        self._with_sensors()
        self.call("connect", serial_number="A")
        with tempfile.TemporaryDirectory() as tmp:
            (pathlib.Path(tmp) / "ownstudio").mkdir()
            (pathlib.Path(tmp) / "ownstudio" / "setup.yaml").write_text("board: twist\ncanvas: {}\n")
            plan = self.call("calibration_plan", mission=tmp)["result"]
        board = {row["sensor"]: row.get("board") for row in plan["sensors"]}
        self.assertEqual(board["V1_LOW"]["rGain"], 0.044219)
        self.assertEqual(board["V2_LOW"]["rOrigin"], "devicetree")
        self.assertNotIn("problem", plan)

    def test_a_restart_reads_each_sensors_node(self):
        # The witness check compares the restarted board's calibration with the stored one.
        self._with_sensors()
        self.call("connect", serial_number="A")
        self.bridge.sleep = lambda s: None
        sensors = self.call("board_restart")["result"]
        self.assertEqual(sensors["V1_LOW"]["rDate"], "2026-12-11")

    def test_a_restart_that_drops_the_port_links_again(self):
        # W10's bench session: the real board left USB while answering !Device/xReset, and pyserial said "device
        # reports readiness to read but returned no data"; the witness check stopped there.
        import serial
        self._with_sensors()
        self.call("connect", serial_number="A")
        self.bridge.sleep = lambda s: None

        def gone(path, args=None):
            raise serial.SerialException("device reports readiness to read but returned no data")
        self.bridge.link.execute = gone
        answer = self.call("board_restart")
        self.assertNotIn("error", answer)
        self.assertEqual(answer["result"]["V1_LOW"]["rOrigin"], "user")

    def test_a_firmware_without_a_sensors_group_says_none(self):
        self.assertIsNone(self.call("connect", serial_number="A")["result"]["sensors"])

    def test_an_upload_reads_the_sensors_again(self):
        self._with_sensors()
        self.bridge.flash_fn = lambda manifest, serial, mcumgr, log: self.boards[0]
        self.call("flash", manifest="m.json", serial_number="A")
        self.assertEqual(self.call("status")["result"]["link"]["sensors"]["V1_LOW"]["rDate"], "2026-12-11")

    def test_get_and_update(self):
        self.call("connect", serial_number="A")
        self.assertIsNone(self.call("update", group="Converter", values={"wVoltageRef_V": 10})["result"])
        self.assertEqual(self.call("get", path="Converter/wVoltageRef_V")["result"], 10)

    def test_errors_are_answers_not_crashes(self):
        self.assertIn("not connected", self.call("get", path="Build")["error"])
        self.assertIn("no board", self.call("connect", serial_number="Z")["error"])
        self.assertIn("unknown method", self.bridge.handle({"id": 1, "method": "rm"})["error"])
        self.call("connect", serial_number="A")
        self.assertIn("Forbidden", self.call("update", group="Measurements", values={"rDuty": 1})["error"])

    def test_link_drops_when_the_board_leaves(self):
        self.call("connect", serial_number="A")
        self.boards.clear()
        self.assertIsNone(self.call("status")["result"]["link"])
        self.assertTrue(self.ports[0].closed)

    def test_bootloader_board_cannot_be_connected(self):
        self.boards[0] = Board("A", "MCUBOOT", {"1.0": "/dev/a0"})
        self.assertIn("bootloader", self.call("connect", serial_number="A")["error"])

    def test_flash_links_again_once_the_firmware_answers(self):
        attempts = []
        inner = self.bridge.open_link

        def slow_boot(board):
            attempts.append(1)
            return (None, None) if len(attempts) < 3 else inner(board)

        self.bridge.open_link = slow_boot
        self.bridge.flash_fn = lambda manifest, serial, mcumgr, log: self.boards[0]
        self.bridge.sleep = lambda _: None
        self.call("flash", manifest="m.json")
        self.assertEqual(len(attempts), 3)
        self.assertEqual(self.call("status")["result"]["link"]["serial_number"], "A")

    def test_identity_reads_the_mission(self):
        mission = pathlib.Path(tempfile.mkdtemp())
        (mission / "tools").mkdir()
        (mission / "tools" / "build_identity.py").write_text(
            'import json; print(json.dumps({"commit": "c", "dirty": False, "source_hash": "h"}))\n')
        (mission / "bin").mkdir()
        (mission / "bin" / "manifest.json").write_text('{"sha256": "s"}')
        result = self.call("identity", mission=str(mission))["result"]
        self.assertEqual(result["sources"]["source_hash"], "h")
        self.assertEqual(result["prebuilt"]["sha256"], "s")


class Process(unittest.TestCase):
    def test_json_lines_over_stdio(self):
        proc = subprocess.run([sys.executable, "-m", "ownstudio_lab.bridge"], cwd=PYTHON_DIR,
                              input='{"id": 1, "method": "nope"}\nnot json\n',
                              capture_output=True, text=True, timeout=30)
        lines = [json.loads(l) for l in proc.stdout.splitlines()]
        self.assertEqual(lines[0], {"id": 1, "error": "unknown method 'nope'"})
        self.assertIn("bad request", lines[1]["error"])


if __name__ == "__main__":
    unittest.main()


class StoryboardSourceHash(unittest.TestCase):
    """The fake Twist reports the setup's sources as the app hashes them (node/build-service.ts), including F19:
    the BOARD/SHIELD lines PlatformIO writes into Core's files do not change the hash."""

    def test_same_hash_with_and_without_platformio_lines(self):
        import subprocess
        import tempfile
        from ownstudio_lab import bridge as br
        with tempfile.TemporaryDirectory() as tmp:
            setup = pathlib.Path(tmp)
            (setup / "zephyr").mkdir()
            (setup / "src").mkdir()
            (setup / "src" / "main.cpp").write_text("int main() {}\n")
            cmake = setup / "zephyr" / "CMakeLists.txt"
            cmake.write_text("project(x)\n")
            subprocess.run(["git", "init", "-q", str(setup)], check=True)
            first = br.storyboard_source_hash(setup)
            cmake.write_text("project(x)\nset(BOARD twist)\nset(SHIELD twist_v1_4_2)\n")
            self.assertEqual(br.storyboard_source_hash(setup), first)
            (setup / "src" / "main.cpp").write_text("int main() { return 1; }\n")
            self.assertNotEqual(br.storyboard_source_hash(setup), first)

    def test_after_a_fake_flash_the_board_reports_the_flashed_build_and_not_a_later_edit(self):
        """K5: an agent's build, then its flash, makes Firmware match on the storyboard board."""
        import os
        import subprocess
        import tempfile
        from ownstudio_lab import bridge as br
        with tempfile.TemporaryDirectory() as tmp:
            setup = pathlib.Path(tmp)
            (setup / "src").mkdir()
            main = setup / "src" / "main.cpp"
            main.write_text("int main() {}\n")
            subprocess.run(["git", "init", "-q", str(setup)], check=True)
            link = br._StoryboardLink(br._storyboard_hash(setup), 29.9, setup=setup)
            before = link.get("Build/rSourceHash")
            main.write_text("int main() { return 1; }\n")
            self.assertEqual(link.get("Build/rSourceHash"), before, "no flash yet: the old build")
            mark = setup / br.STORYBOARD_FLASHED
            mark.parent.mkdir(parents=True)
            mark.write_text("flashed\n")
            flashed = link.get("Build/rSourceHash")
            self.assertEqual(flashed, br.storyboard_source_hash(setup))
            self.assertNotEqual(flashed, before)
            main.write_text("int main() { return 2; }\n")
            self.assertEqual(link.get("Build/rSourceHash"), flashed, "an edit after the flash is not on the board")
