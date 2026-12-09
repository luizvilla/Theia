# SPDX-License-Identifier: LGPL-2.1
"""W3 (#89, frame 28, Q290): the serial data link of the classic examples.

Done when: the 24 examples that use `p` refuse it until confirmed; an unlisted example treats every character as
possible power until confirmed once per session; every example's columns are recognised. (No agent sends a
character: the agents' sandbox has no serial device and no tool reaches the link; see agent-policy.)
"""
import os
import pathlib
import re
import tempfile
import unittest

from ownstudio_lab.serial_link import (LayoutStream, SendGate, _strip, column_name, commands, describe, layouts,
                                       load_list)

EXAMPLES = pathlib.Path(os.environ.get("OWNSTUDIO_EXAMPLES") or pathlib.Path.home() / "code" / "examples")
BUCK = '''
void loop_communication_task()
{
    received_serial_char = console_getchar();
    switch (received_serial_char)
    {
    case 'h':
        printk("|     press i : idle mode                |\\n"
               "|     press p : power mode               |\\n"
               "|     press u : voltage reference UP     |\\n");
        break;
    case 'i': printk("idle mode\\n"); mode = IDLEMODE; break;
    case 'p': printk("power mode\\n"); mode = POWERMODE; break;
    case 'u': Vref += 0.5; break;
    }
}
void loop_application_task()
{
    printk("%d:", mode);
    printk("%.3f:", (double)Vref);
    printk("%.3f:", (double)V1_low_value);   // printk("%.3f:", (double)commented);
    printk("\\n");
}
'''


def example_dirs():
    return sorted(p.parent for p in EXAMPLES.rglob("main.cpp") if ".pio" not in p.parts and "mission" not in p.parts)


def setup_from(source, example):
    folder = tempfile.mkdtemp()
    os.makedirs(os.path.join(folder, "src"))
    os.makedirs(os.path.join(folder, "ownstudio"))
    pathlib.Path(folder, "src", "main.cpp").write_text(source)
    if example:
        pathlib.Path(folder, "ownstudio", "origin.yaml").write_text(f"example: {example}\n")
    return folder


class ReadingTheCode(unittest.TestCase):
    def test_commands_with_their_sentences(self):
        self.assertEqual(commands(BUCK), [{"char": "h", "text": ""}, {"char": "i", "text": "idle mode"},
                                          {"char": "p", "text": "power mode"}, {"char": "u", "text": "voltage reference UP"}])

    def test_layout_of_the_printed_line(self):
        self.assertEqual(layouts(BUCK), [["mode", "Vref", "V1_low_value"]])

    def test_column_names(self):
        for expression, name in [("(double)V1_low_value", "V1_low_value"), ("static_cast<double>(Vdq_output.d)", "Vdq_output.d"),
                                 ("is_net_synchronized ? 1 : 0", "is_net_synchronized"), ("mode", "mode"),
                                 ("(double)scope.get_channel_value(k_app_idx, 1)", "scope_1"), ("scope.has_trigged", "scope.has_trigged")]:
            self.assertEqual(column_name(expression), name)

    def test_a_line_takes_the_layout_of_its_length(self):
        out = []
        stream = LayoutStream(out.append, [["mode", "duty"], ["a", "b", "c"]], wall=lambda: 1.0)
        stream.feed("1:0.500:")
        stream.feed("1.0:2.0:3.0:")
        stream.feed("power mode")
        self.assertEqual([s["values"] for s in out], [{"Serial/mode": 1, "Serial/duty": 0.5},
                                                      {"Serial/a": 1.0, "Serial/b": 2.0, "Serial/c": 3.0}])
        self.assertEqual(stream.last_text, "power mode")


class TheGate(unittest.TestCase):
    def test_a_listed_power_character_asks_every_time(self):
        gate = SendGate(describe(setup_from(BUCK, "TWIST/DC_DC/buck_current_mode")))
        self.assertEqual(gate.check("p"), "power")
        gate.confirmed("power")
        self.assertEqual(gate.check("p"), "power")
        self.assertIsNone(gate.check("u"))
        self.assertIsNone(gate.check("i"))

    def test_an_unlisted_example_asks_once_for_any_character(self):
        description = describe(setup_from(BUCK, "TWIST/somebody/elses"))
        self.assertFalse(description["listed"])
        self.assertEqual({c["kind"] for c in description["commands"]}, {"possible"})
        gate = SendGate(description)
        self.assertEqual([gate.check(c) for c in "iup"], ["possible"] * 3)
        gate.confirmed("possible")
        self.assertEqual([gate.check(c) for c in "iup"], [None] * 3)
        self.assertEqual(SendGate(description).check("i"), "possible")       # a new session asks again

    def test_a_setup_without_its_example_is_unlisted(self):
        self.assertEqual(SendGate(describe(setup_from(BUCK, None))).check("u"), "possible")

    def test_a_character_the_list_does_not_know_is_possible_power(self):
        edited = BUCK.replace("case 'u':", "case 'x': mode = POWERMODE; break;\n    case 'u':")
        description = describe(setup_from(edited, "TWIST/DC_DC/buck_current_mode"))
        self.assertEqual({c["char"]: c["kind"] for c in description["commands"]}["x"], "possible")
        gate = SendGate(description)
        self.assertEqual(gate.check("x"), "possible")
        self.assertIsNone(gate.check("u"))


class TheBridge(unittest.TestCase):
    """Round 2: the link through the bridge, on a fake example (never a real board)."""

    def bridge(self, events, log):
        from ownstudio_lab.boards import Board
        from ownstudio_lab.bridge import Bridge
        from ownstudio_lab.serial_link import FakeExamplePort
        board = Board("FAKE", "TWIST_V1_4_2", {"1.0": "/dev/fake-console", "1.2": "/dev/fake-thingset"})
        return Bridge(find=lambda: [board], emit=events.append,
                      open_console=lambda b, d: FakeExamplePort(d, period=0.02, log=log))

    def wait(self, test, seconds=3.0):
        import time
        end = time.time() + seconds
        while time.time() < end and not test():
            time.sleep(0.02)
        return test()

    def test_lines_become_samples_and_characters_go_through_the_gate(self):
        events, log = [], os.path.join(tempfile.mkdtemp(), "sent.txt")
        sent = lambda: pathlib.Path(log).read_text().split() if os.path.exists(log) else []
        bridge = self.bridge(events, log)
        opened = bridge.serial_open(setup_from(BUCK, "TWIST/DC_DC/buck_current_mode"))
        self.assertEqual((opened["port"], opened["listed"]), ("/dev/fake-console", True))
        self.assertTrue(self.wait(lambda: any(e.get("event") == "values" for e in events)))
        sample = next(e for e in events if e.get("event") == "values")
        self.assertEqual(set(sample["values"]), {"Serial/mode", "Serial/Vref", "Serial/V1_low_value"})
        self.assertEqual(bridge.serial_send("u"), {"sent": "u"})
        self.assertEqual(bridge.serial_send("p"), {"ask": "power"})
        self.assertEqual(sent(), ["u"])
        self.assertEqual(bridge.serial_send("p", confirmed="power"), {"sent": "p"})
        self.assertTrue(self.wait(lambda: any(e.get("text") == "power mode" for e in events)))
        self.assertTrue(self.wait(lambda: any(e.get("values", {}).get("Serial/V1_low_value") == 12.5 for e in events)))
        self.assertEqual(bridge.serial_send("p", confirmed="possible"), {"ask": "power"})
        self.assertEqual(sent(), ["u", "p"])
        bridge.serial_close()

    def test_an_unlisted_example_asks_once_in_the_session(self):
        events, log = [], os.path.join(tempfile.mkdtemp(), "sent.txt")
        bridge = self.bridge(events, log)
        setup = setup_from(BUCK, None)
        bridge.serial_open(setup)
        self.assertEqual(bridge.serial_send("i"), {"ask": "possible"})
        self.assertEqual(bridge.serial_send("i", confirmed="possible"), {"sent": "i"})
        bridge.serial_close()
        bridge.serial_open(setup)
        self.assertEqual(bridge.serial_send("p"), {"sent": "p"})        # the same session: confirmed once
        bridge.serial_close()
        other = self.bridge([], log)        # a new session (OwnStudio restarted)
        other.serial_open(setup)
        self.assertEqual(other.serial_send("i"), {"ask": "possible"})
        other.serial_close()

    def test_an_upload_closes_the_link(self):
        bridge = self.bridge([], None)
        bridge.flash_fn = lambda *a, **k: (_ for _ in ()).throw(OSError("no board"))
        bridge.serial_open(setup_from(BUCK, "TWIST/DC_DC/buck_current_mode"))
        with self.assertRaises(Exception):
            bridge.flash("manifest.json")
        self.assertIsNone(bridge.serial)


@unittest.skipUnless(EXAMPLES.is_dir(), f"the examples repository is not at {EXAMPLES}")
class TheExamples(unittest.TestCase):
    def test_the_24_examples_that_use_p_refuse_it_until_confirmed(self):
        uses_p = [d for d in example_dirs() if re.search(r"case\s+'p'\s*:", _strip((d / "main.cpp").read_text(errors="replace")))]
        self.assertEqual(len(uses_p), 24)
        for folder in uses_p:
            example = folder.relative_to(EXAMPLES).as_posix()
            with self.subTest(example):
                description = describe(setup_from((folder / "main.cpp").read_text(errors="replace"), example))
                self.assertTrue(description["listed"])
                gate = SendGate(description)
                self.assertEqual(gate.check("p"), "power")
                gate.confirmed("power")
                gate.confirmed("possible")
                self.assertEqual(gate.check("p"), "power")

    def test_the_list_holds_every_character_of_every_example(self):
        listing = load_list()["examples"]
        for folder in example_dirs():
            example = folder.relative_to(EXAMPLES).as_posix()
            chars = {c["char"] for c in commands((folder / "main.cpp").read_text(errors="replace"))}
            with self.subTest(example):
                if chars:
                    self.assertIn(example, listing)
                    self.assertEqual(chars, set(listing[example]["power"] + listing[example]["safe"]))

    def test_every_examples_columns_are_recognised(self):
        recognised = 0
        for folder in example_dirs():
            source = (folder / "main.cpp").read_text(errors="replace")
            prints = re.findall(r'printk\s*\(\s*"\s*%[^"]*:\s*"\s*,', _strip(source))
            with self.subTest(folder.relative_to(EXAMPLES).as_posix()):
                found = layouts(source)
                self.assertEqual(bool(found), bool(prints))
                for layout in found:
                    self.assertTrue(all(re.fullmatch(r"[A-Za-z_][\w.]*(\[\d+\])?", n) for n in layout), layout)
                    out = []
                    LayoutStream(out.append, found, wall=lambda: 0.0).feed(":".join(f"{i}.5" for i in range(len(layout))) + ":")
                    self.assertEqual(len(out[0]["values"]), len(layout))
                recognised += bool(found)
        self.assertGreaterEqual(recognised, 30)


if __name__ == "__main__":
    unittest.main()
