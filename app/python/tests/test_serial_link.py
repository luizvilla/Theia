# SPDX-License-Identifier: LGPL-2.1
"""W3 (#89, frame 28, Q290): the serial data link of the classic examples.

Done when: the 24 examples that use `p` refuse it until confirmed; every example's columns are recognised; no agent
sends a character (the agents' sandbox has no serial device and no tool reaches the link; see agent-policy).
Round 3 (Luiz, 2026-12-09): instead of "possible power once per session", each command is marked "switches the
converter on" or not, kept in the setup; a command nobody marked asks first; the person adds, deletes and orders
commands.
"""
import os
import pathlib
import re
import tempfile
import unittest

from ownstudio_lab.serial_link import (LayoutStream, SendGate, _strip, column_name, commands, describe, layouts,
                                       load_list, save_settings, add_command, remove_command)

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


class TheMarks(unittest.TestCase):
    def kinds(self, description):
        return {c["send"]: (c["kind"], c["marked_by"]) for c in description["commands"]}

    def test_a_listed_example_is_marked_by_the_list_and_p_asks_every_time(self):
        description = describe(setup_from(BUCK, "TWIST/DC_DC/buck_current_mode"))
        self.assertEqual(self.kinds(description)["p"], ("power", "list"))
        self.assertEqual(self.kinds(description)["u"], ("safe", "list"))
        gate = SendGate(description)
        self.assertEqual([gate.check("p"), gate.check("p"), gate.check("u")], ["power", "power", None])

    def test_an_unlisted_example_is_unmarked_until_the_person_says(self):
        setup = setup_from(BUCK, "TWIST/somebody/elses")
        description = describe(setup)
        self.assertFalse(description["listed"])
        self.assertEqual({c["kind"] for c in description["commands"]}, {"unmarked"})
        self.assertEqual(SendGate(description).check("i"), "mark")
        for c in description["commands"]:
            if c["send"] in "ip":
                c["kind"], c["marked_by"] = ("power" if c["send"] == "p" else "safe"), "person"
        save_settings(setup, description["commands"])
        again = describe(setup)        # kept in the setup: the next session knows
        self.assertEqual(self.kinds(again)["i"], ("safe", "person"))
        self.assertEqual(self.kinds(again)["p"], ("power", "person"))
        self.assertEqual(self.kinds(again)["u"], ("unmarked", None))
        gate = SendGate(again)
        self.assertEqual([gate.check("i"), gate.check("p"), gate.check("u")], [None, "power", "mark"])

    def test_the_person_can_unmark_the_lists_power(self):
        setup = setup_from(BUCK, "TWIST/DC_DC/buck_current_mode")
        commands_ = describe(setup)["commands"]
        next(c for c in commands_ if c["send"] == "p").update(kind="safe", marked_by="person")
        save_settings(setup, commands_)
        self.assertIsNone(SendGate(describe(setup)).check("p"))

    def test_a_character_the_list_does_not_know_is_unmarked(self):
        edited = BUCK.replace("case 'u':", "case 'x': mode = POWERMODE; break;\n    case 'u':")
        description = describe(setup_from(edited, "TWIST/DC_DC/buck_current_mode"))
        self.assertEqual(self.kinds(description)["x"], ("unmarked", None))
        self.assertEqual(SendGate(description).check("x"), "mark")

    def test_the_order_is_kept(self):
        setup = setup_from(BUCK, "TWIST/DC_DC/buck_current_mode")
        commands_ = describe(setup)["commands"]
        save_settings(setup, [c for c in commands_ if c["send"] == "p"] + [c for c in commands_ if c["send"] != "p"])
        again = describe(setup)
        self.assertEqual([c["send"] for c in again["commands"]], ["p", "h", "i", "u"])
        self.assertEqual(again["commands"][0]["marked_by"], "list")      # moving a command does not make its mark the person's

    def test_a_new_command_is_a_case_in_the_communication_task(self):
        source, line = add_command(BUCK, "z", "zero the reference")
        lines = source.split("\n")
        self.assertEqual(lines[line - 1:line + 3], ["    case 'z':", '        printk("zero the reference\\n");',
                                                    "        /* OwnStudio: write what 'z' does here */", "        break;"])
        self.assertIn("|     press z : zero the reference       |", source)
        self.assertEqual([c["char"] for c in commands(source)], ["h", "i", "p", "u", "z"])
        self.assertEqual(commands(source)[-1]["text"], "zero the reference")
        with self.assertRaises(ValueError):
            add_command(source, "z", "again")
        self.assertEqual(remove_command(source, "z"), BUCK)
        edited = source.replace("/* OwnStudio: write what 'z' does here */", "Vref = 0;")
        with self.assertRaises(ValueError):
            remove_command(edited, "z")       # the person's code is removed in main.cpp, never here

    def test_only_the_setups_commands_are_sent(self):
        with self.assertRaises(ValueError):
            SendGate(describe(setup_from(BUCK, "TWIST/DC_DC/buck_current_mode"))).check("z")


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

    def test_lines_become_samples_and_commands_go_through_the_gate(self):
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
        self.assertEqual(bridge.serial_send("p"), {"ask": "power"})      # every time
        self.assertEqual(sent(), ["u", "p"])
        bridge.serial_close()

    def test_an_unmarked_command_is_marked_first_and_the_mark_is_kept(self):
        events, log = [], os.path.join(tempfile.mkdtemp(), "sent.txt")
        bridge = self.bridge(events, log)
        setup = setup_from(BUCK, None)
        bridge.serial_open(setup)
        self.assertEqual(bridge.serial_send("i", confirmed="power"), {"ask": "mark"})    # no yes skips the mark
        bridge.serial_mark(setup, "i", False)
        self.assertEqual(bridge.serial_send("i"), {"sent": "i"})
        bridge.serial_mark(setup, "p", True)
        self.assertEqual(bridge.serial_send("p"), {"ask": "power"})
        bridge.serial_close()
        other = self.bridge([], log)        # a new session (OwnStudio restarted): the marks stay
        other.serial_open(setup)
        self.assertEqual((other.serial_send("i"), other.serial_send("p"), other.serial_send("u")),
                         ({"sent": "i"}, {"ask": "power"}, {"ask": "mark"}))
        with self.assertRaises(ValueError):
            other.serial_send("hello")
        other.serial_close()

    def test_adding_a_command_writes_its_case_and_keeps_its_mark(self):
        bridge = self.bridge([], None)
        setup = setup_from(BUCK, "TWIST/DC_DC/buck_current_mode")
        bridge.serial_open(setup)
        added = bridge.serial_add(setup, "z", "zero the reference", False)
        self.assertIn("case 'z':", pathlib.Path(added["file"]).read_text())
        self.assertEqual(added["description"]["commands"][-1], {"send": "z", "text": "zero the reference", "kind": "safe",
                                                                "marked_by": "person", "added": True})
        self.assertEqual(bridge.serial_send("z"), {"sent": "z"})
        bridge.serial_remove(setup, "z")
        self.assertNotIn("case 'z':", pathlib.Path(added["file"]).read_text())
        with self.assertRaises(ValueError):
            bridge.serial_send("z")
        bridge.serial_close()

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
                self.assertEqual([gate.check("p"), gate.check("p")], ["power", "power"])
                self.assertTrue(all(c["kind"] != "unmarked" for c in description["commands"]))

    def test_the_list_holds_every_character_of_every_example(self):
        listing = load_list()["examples"]
        for folder in example_dirs():
            example = folder.relative_to(EXAMPLES).as_posix()
            chars = {c["char"] for c in commands((folder / "main.cpp").read_text(errors="replace"))}
            with self.subTest(example):
                if chars:
                    self.assertIn(example, listing)
                    self.assertEqual(chars, set(listing[example]["power"] + listing[example]["safe"]))

    def test_a_command_can_be_added_to_every_example_with_a_menu(self):
        for folder in example_dirs():
            source = (folder / "main.cpp").read_text(errors="replace")
            taken = {c["char"] for c in commands(source)}
            if not taken:
                continue
            char = next(c for c in "zxwvk" if c not in taken)
            with self.subTest(folder.relative_to(EXAMPLES).as_posix()):
                out, line = add_command(source, char, "a command of my own")
                self.assertEqual([c["char"] for c in commands(out)], [c["char"] for c in commands(source)] + [char])
                self.assertEqual(out.split("\n")[line - 1].strip(), f"case '{char}':")
                self.assertEqual(_strip(out).count("{") - _strip(out).count("}"), _strip(source).count("{") - _strip(source).count("}"))
                self.assertEqual(layouts(out), layouts(source))
                self.assertEqual(remove_command(out, char), source)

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
