# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L1: libraries pinned in the setup's src/app.ini, on a stand-in GitHub (ADR 0038, Q331, Q345, Q351)."""
import os
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

from ownstudio_lab import libraries as lib
from ownstudio_lab import setups as su
from ownstudio_lab import standin

from test_setups import run


def fake_pio_fetch(setup, env="USB"):
    """What PlatformIO does with lib_deps on a build: clone each git entry missing in owntech/lib/<env>/ at its ref.

    A copy already there is kept (as PlatformIO keeps an installed library), which is why lib.sync drops stale ones.
    """
    for e in lib.in_use(setup):
        dest = os.path.join(setup, "owntech", "lib", env, e.name)
        if os.path.isdir(dest) or not e.git:
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        lib.remote_git("clone", "--quiet", e.url, dest)
        if e.ref:
            run(dest, "git", "checkout", "--quiet", e.ref)


class Libraries(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.tmp.name
        self.github = os.path.join(root, "github")
        self.repos = standin.owntech(self.github)
        core = standin.core(self.github)
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(OWNSTUDIO_GITHUB_ROOT=self.github, OWNSTUDIO_HOME=os.path.join(root, "home"))
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        mirror = os.path.join(root, "home", ".cache", "core.git")
        su.update_mirror(core, mirror)
        self.setup = su.create_setup(mirror, os.path.join(root, "home", "s"), "twist", "twist-buck")
        self.examples = os.path.join(root, "examples")
        standin.example(self.examples)
        self.load = lambda: su.load_example(self.setup, self.examples, "TWIST/DC_DC/buck_voltage_mode")
        supported = mock.patch("ownstudio_lab.examples.supported", return_value=["TWIST/DC_DC/buck_voltage_mode"])
        supported.start()
        self.addCleanup(supported.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def read(self, path):
        with open(os.path.join(self.setup, path)) as f:
            return f.read()

    def entries(self):
        return {e.name: e for e in lib.read_entries(os.path.join(self.setup, lib.APP_INI))}

    def head_of(self, repo):
        return standin.head(self.repos[repo])

    # --- Q331: loading an example pins every library, the branch kept beside it ------------------

    def test_loading_an_example_pins_every_library_to_its_branch_commit_in_the_same_dot(self):
        core_ini = self.read("platformio.ini")
        out = self.load()
        e = self.entries()
        self.assertEqual(e["control_library"].pin, self.head_of("control_library"))
        self.assertEqual(e["control_library"].branch, "main")
        self.assertEqual(e["scope"].pin, standin.head(self.repos["scopemimicry"], "v1.0.0"))
        self.assertEqual(e["scope"].branch, "v1.0.0")
        self.assertIn("control_library = https://github.com/owntech-foundation/control_library.git#"
                      + self.head_of("control_library") + "  ; branch main", self.read("src/app.ini"))
        self.assertEqual(sorted(out["libraries"]["pinned"]), ["control_library", "scope"])
        self.assertEqual(su.timeline(self.setup)[-1].event, "example")       # pins in the example's own dot
        self.assertFalse(su.is_dirty(self.setup))
        self.assertEqual(self.read("platformio.ini"), core_ini)             # Core's file never written
        self.assertIn("board_shield = twist", self.read("src/app.ini"))     # the rest of app.ini kept

    def test_an_example_without_lib_deps_gets_cores_enabled_list_pinned(self):
        ex = os.path.join(self.examples, "TWIST", "DC_DC", "buck_voltage_mode", "app.ini")
        with open(ex, "w") as f:
            f.write("[env]\nboard_shield = twist\n")
        self.load()
        e = self.entries()
        self.assertEqual(sorted(e), ["control_library", "scope"])           # thingset is commented in Core: off
        self.assertEqual(e["scope"].pin, self.head_of("scopemimicry"))

    def test_a_library_that_cannot_be_reached_stays_unpinned_and_the_example_still_loads(self):
        shutil.rmtree(self.repos["scopemimicry"])
        out = self.load()
        self.assertIn("scope", out["libraries"]["unreached"])
        self.assertIsNone(self.entries()["scope"].pin)
        self.assertEqual(self.entries()["control_library"].pin, self.head_of("control_library"))
        rows = {r.name: r for r in lib.libraries(self.setup)}
        self.assertEqual(rows["scope"].status, "not pinned")

    def test_the_pin_stays_when_the_branch_moves_on(self):
        self.load()
        first = self.head_of("control_library")
        standin.commit(self.repos["control_library"], {"src/pid.h": "// newer\n"}, "newer")
        lib.pin_all(self.setup)
        self.assertEqual(self.entries()["control_library"].pin, first)
        self.assertFalse(su.is_dirty(self.setup))

    # --- restoring an older dot rebuilds the same library commits -------------------------------------

    def test_restoring_an_older_dot_rebuilds_the_library_commits_it_pinned(self):
        self.load()
        old_pin = self.head_of("control_library")
        fake_pio_fetch(self.setup)
        self.assertEqual(lib.built_commit(self.setup, "control_library"), {"USB": old_pin})
        old_dot = su.timeline(self.setup)[-1].commit
        # A newer commit, taken in by a fresh pin (as L2's Update will): switch off, then on again.
        newer = standin.commit(self.repos["control_library"], {"src/pid.h": "// newer\n"}, "newer")
        run(self.setup, "git", "rm", "--quiet", "src/main.cpp")
        su.commit_event(self.setup, "code", "no code")
        lib.set_enabled(self.setup, "control_library", False)
        lib.set_enabled(self.setup, "control_library", True)
        self.assertEqual(self.entries()["control_library"].pin, newer)
        self.assertEqual(lib.sync(self.setup), ["control_library"])
        fake_pio_fetch(self.setup)
        self.assertEqual(lib.built_commit(self.setup, "control_library"), {"USB": newer})
        # Back to the example's dot: the next build holds the old commit again.
        su.restore(self.setup, old_dot)
        self.assertEqual(self.entries()["control_library"].pin, old_pin)
        self.assertEqual(lib.sync(self.setup), ["control_library"])
        fake_pio_fetch(self.setup)
        self.assertEqual(lib.built_commit(self.setup, "control_library"), {"USB": old_pin})
        self.assertEqual(lib.sync(self.setup), [])                          # at its pin: nothing to drop

    # --- Settings › Libraries --------------------------------------------------------------------

    def test_the_rows_list_cores_offer_with_lines_from_library_json(self):
        self.load()
        rows = {r.name: r for r in lib.libraries(self.setup, fetch=True)}
        self.assertEqual(list(rows), ["control_library", "scope", "thingset"])
        self.assertEqual(rows["control_library"].line, "PI, PID and filters for the control law")
        self.assertEqual(rows["thingset"].line, "data objects over USB")
        self.assertEqual((rows["control_library"].status, rows["control_library"].enabled), ("pinned", True))
        self.assertEqual((rows["thingset"].status, rows["thingset"].enabled, rows["thingset"].recommended), ("off", False, False))
        self.assertTrue(rows["scope"].recommended)
        self.assertEqual(rows["control_library"].used_by, {"file": "src/main.cpp", "line": 1})
        self.assertIsNone(rows["scope"].used_by)
        self.assertEqual(rows["control_library"].web,
                         f"https://github.com/owntech-foundation/control_library/tree/{self.head_of('control_library')}")

    def test_the_line_comes_from_platformios_copy_when_a_build_holds_one(self):
        self.load()
        fake_pio_fetch(self.setup)
        with open(os.path.join(self.setup, "owntech", "lib", "USB", "scope", "library.json"), "w") as f:
            f.write('{"name": "scopemimicry", "description": "the scope, as built"}')
        rows = {r.name: r for r in lib.libraries(self.setup)}           # no fetch: read from disk
        self.assertEqual(rows["scope"].line, "the scope, as built")

    def test_a_library_core_enables_but_the_setup_does_not_is_recommended(self):
        self.load()
        lib.set_enabled(self.setup, "scope", False)
        rows = {r.name: r for r in lib.libraries(self.setup)}
        self.assertEqual((rows["scope"].status, rows["scope"].enabled), ("recommended", False))

    # --- Q351: a switch is one dot; an included library refuses to switch off -----------------------

    def test_a_switch_off_or_on_is_one_dot(self):
        self.load()
        before = len(su.timeline(self.setup))
        lib.set_enabled(self.setup, "scope", False)
        self.assertNotIn("scope", self.entries())
        lib.set_enabled(self.setup, "thingset", True)
        self.assertEqual(self.entries()["thingset"].pin, self.head_of("thingset-zephyr"))
        dots = su.timeline(self.setup)
        self.assertEqual(len(dots), before + 2)
        self.assertEqual([d.event for d in dots[-2:]], ["library", "library"])
        self.assertEqual([d.summary for d in dots[-2:]], ["library scope: off", "library thingset: on"])
        self.assertFalse(su.is_dirty(self.setup))

    def test_a_library_main_cpp_includes_refuses_to_switch_off_with_its_line(self):
        self.load()
        before = su.timeline(self.setup)
        with self.assertRaisesRegex(su.SetupError, r"^main\.cpp uses it, line 1$"):
            lib.set_enabled(self.setup, "control_library", False)
        self.assertEqual(su.timeline(self.setup), before)
        self.assertIn("control_library", self.entries())

    def test_add_a_library_by_its_github_address(self):
        standin.make_repo(self.github, "jean", "my_filters", standin.library("my_filters", "a notch filter", "notch.h"))
        self.load()
        out = lib.add_library(self.setup, "https://github.com/jean/my_filters")
        self.assertEqual(out["name"], "my_filters")
        e = self.entries()["my_filters"]
        self.assertEqual((e.url, e.pin, e.branch), ("https://github.com/jean/my_filters.git",
                                                   standin.head(standin.bare_path(self.github, "jean", "my_filters")), "main"))
        self.assertEqual(su.timeline(self.setup)[-1].summary, "library my_filters: added")
        rows = {r.name: r for r in lib.libraries(self.setup, fetch=True)}
        self.assertEqual((rows["my_filters"].line, rows["my_filters"].offered), ("a notch filter", False))
        with self.assertRaisesRegex(su.SetupError, "already used"):
            lib.add_library(self.setup, "github.com/jean/my_filters.git")
        with self.assertRaisesRegex(su.SetupError, "GitHub address"):
            lib.add_library(self.setup, "https://gitlab.com/jean/my_filters")

    def test_a_setup_whose_app_ini_has_no_list_gets_cores_list_on_its_first_switch(self):
        with open(os.path.join(self.setup, lib.APP_INI), "w") as f:
            f.write("[env]\n")
        su.commit_event(self.setup, "code", "no list")
        lib.set_enabled(self.setup, "thingset", True)
        self.assertEqual(sorted(self.entries()), ["control_library", "scope", "thingset"])
        self.assertTrue(all(e.pin for e in self.entries().values()))
        self.assertNotIn("#", lib.read_entries(os.path.join(self.setup, "platformio.ini"))[0].url)


class LibDeps(unittest.TestCase):
    """The ini reading and writing, with PlatformIO's own reading as the judge."""

    def test_entries_round_trip_and_platformio_reads_the_pins(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "src"))
            path = os.path.join(d, lib.APP_INI)
            with open(path, "w") as f:
                f.write("[env]\nboard_shield = twist\nlib_deps=\n    a = https://github.com/o/a.git\n"
                        "    https://github.com/o/b.git#dev\n    bblanchon/ArduinoJson@^6\n\nbuild_flags = -O2\n")
            entries = lib.read_entries(path)
            self.assertEqual([(e.name, e.ref, e.git) for e in entries],
                             [("a", None, True), ("b", "dev", True), ("bblanchon/ArduinoJson@^6", None, False)])
            entries[0].ref, entries[0].branch = "a" * 40, "main"
            lib.write_entries(d, entries)
            with open(path) as f:
                text = f.read()
            self.assertIn("build_flags = -O2", text)
            self.assertIn("    bblanchon/ArduinoJson@^6\n", text)
            again = lib.read_entries(path)
            self.assertEqual((again[0].pin, again[0].branch), ("a" * 40, "main"))
            import configparser                 # PlatformIO's own settings (config.py: inline_comment_prefixes)
            cp = configparser.ConfigParser(inline_comment_prefixes=("#", ";"))
            cp.read(path)
            deps = [l.strip() for l in cp["env"]["lib_deps"].splitlines() if l.strip()]
            self.assertEqual(deps[0], "a = https://github.com/o/a.git#" + "a" * 40)

    def test_an_app_ini_without_lib_deps_gets_the_list_in_its_env_section(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "src"))
            with open(os.path.join(d, lib.APP_INI), "w") as f:
                f.write("[env]\nboard_shield = twist\n")
            lib.write_entries(d, [lib.Entry("a", "https://github.com/o/a.git", "b" * 40, "main", True, True)])
            with open(os.path.join(d, lib.APP_INI)) as f:
                text = f.read()
            self.assertTrue(text.startswith("[env]\nlib_deps=\n    a = https://github.com/o/a.git#" + "b" * 40))
            self.assertIn("board_shield = twist", text)


if __name__ == "__main__":
    unittest.main()
