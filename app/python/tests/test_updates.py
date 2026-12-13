# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L2: Settings › Updates against stand-in remotes (Q328, Q332, Q346, Q350)."""
import os
import tempfile
import unittest
from unittest import mock

from ownstudio_lab import libraries as lib
from ownstudio_lab import setups as su
from ownstudio_lab import standin
from ownstudio_lab import updates as up

CORE_URL = "https://github.com/owntech-foundation/Core.git"


class Updates(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.tmp.name
        self.github = os.path.join(root, "github")
        self.repos = standin.owntech(self.github)
        self.core = standin.core(self.github)
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(OWNSTUDIO_GITHUB_ROOT=self.github, OWNSTUDIO_HOME=os.path.join(root, "home"))
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        mirror = os.path.join(root, "home", ".cache", "core.git")
        su.update_mirror(self.core, mirror)
        self.setup = su.create_setup(mirror, os.path.join(root, "home", "s"), "twist", "twist-buck", upstream=CORE_URL)
        examples = os.path.join(root, "examples")
        standin.example(examples)
        supported = mock.patch("ownstudio_lab.examples.supported", return_value=["TWIST/DC_DC/buck_voltage_mode"])
        supported.start()
        self.addCleanup(supported.stop)
        su.load_example(self.setup, examples, "TWIST/DC_DC/buck_voltage_mode")

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        return su.git(self.setup, *args).strip()

    def read(self, path):
        with open(os.path.join(self.setup, path)) as f:
            return f.read()

    def write(self, path, text):
        full = os.path.join(self.setup, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w") as f:
            f.write(text)

    def core_commit(self, files, message="Core: newer"):
        return standin.commit(self.core, files, message)

    def snapshot(self):
        return self.git("rev-parse", "HEAD"), self.git("branch", "--format=%(refname:short)"), su.is_dirty(self.setup)

    # --- new commits shown, never applied by themselves --------------------------------------------------

    def test_a_check_shows_cores_new_commits_and_applies_nothing(self):
        self.assertEqual(up.check(self.setup)["core"]["new"], 0)
        self.core_commit({"zephyr/new.txt": "new\n"}, "Core: a new board file")
        before = self.snapshot()
        out = up.check(self.setup)
        self.assertEqual(out["core"]["new"], 1)
        self.assertTrue(out["core"]["commits"][0].endswith("Core: a new board file"))
        self.assertTrue(out["news"])
        self.assertIsNotNone(out["checked"])
        self.assertEqual(self.snapshot(), before)
        self.assertFalse(os.path.exists(os.path.join(self.setup, "zephyr/new.txt")))
        self.assertEqual(up.status(self.setup)["core"]["new"], 1)          # kept, read without fetching

    def test_an_unreachable_core_is_said_and_nothing_changes(self):
        os.rename(self.core, self.core + ".gone")
        before = self.snapshot()
        out = up.check(self.setup)
        self.assertTrue(out["problems"] and out["problems"][0].startswith("OwnTech Core could not be reached"))
        self.assertEqual(self.snapshot(), before)

    # --- Update is one dot (Core) -------------------------------------------------------------------------

    def test_update_brings_core_in_as_one_dot_when_the_setup_changed_none_of_its_files(self):
        sha = self.core_commit({"zephyr/new.txt": "new\n"})
        up.check(self.setup)
        before = len(su.timeline(self.setup))
        out = up.update_core(self.setup)
        self.assertEqual(out["result"], "updated")
        self.assertEqual(self.read("zephyr/new.txt"), "new\n")
        dots = su.timeline(self.setup)
        self.assertEqual(len(dots), before + 1)                              # Core's commit is not a dot of its own
        self.assertEqual(dots[-1].event, "update")
        self.assertIn(sha[:7], dots[-1].summary)
        self.assertEqual(su.current_branch(self.setup), "buck-voltage-mode")
        self.assertFalse(su.is_dirty(self.setup))
        self.assertEqual(up.check(self.setup)["core"]["new"], 0)

    def test_a_core_update_over_changed_core_files_merges_on_the_side_as_a_lane(self):
        self.write("zephyr/boards/README", "boards\nmy own line\n")
        su.commit_event(self.setup, "code", "my change to a Core file")
        self.core_commit({"zephyr/boards/README": "boards\n", "zephyr/boards/LATER": "x\n"})
        # Core changes the same file elsewhere: a clean three-way merge, but on the side.
        self.core_commit({"zephyr/boards/README": "Core's first line\nboards\n"}, "Core: README header")
        up.check(self.setup)
        before = self.snapshot()
        out = up.update_core(self.setup)
        self.assertEqual(out["result"], "side")
        self.assertTrue(out["branch"].startswith("core-"))
        self.assertEqual(out["files"], ["zephyr/boards/README"])
        self.assertEqual(self.git("rev-parse", "HEAD"), before[0])          # your work unchanged
        self.assertEqual(self.read("zephyr/boards/README"), "boards\nmy own line\n")
        merged = self.git("show", f"{out['branch']}:zephyr/boards/README")
        self.assertEqual(merged, "Core's first line\nboards\nmy own line")
        self.assertIn(out["branch"], self.git("branch", "--format=%(refname:short)").split())
        lanes = [l["name"] for l in su.strip(self.setup).get("lanes", [])]
        self.assertIn(out["branch"], lanes)                                 # the timeline shows it as a lane
        self.assertEqual(self.git("worktree", "list").count("\n"), 0)       # no separate copy left
        self.assertEqual(up.status(self.setup)["side"]["branch"], out["branch"])

    # --- conflicts: nothing changes; Resolve… on a separate copy; Abort ------------------------------------

    def conflict(self):
        self.write("zephyr/boards/README", "mine\n")
        su.commit_event(self.setup, "code", "my README")
        self.core_commit({"zephyr/boards/README": "Core's\n"}, "Core: README")
        up.check(self.setup)

    def test_a_conflicting_core_update_changes_nothing_and_waits_with_the_count(self):
        self.conflict()
        before = self.snapshot()
        out = up.update_core(self.setup)
        self.assertEqual(out, {"result": "conflicts", "files": ["zephyr/boards/README"]})
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.git("worktree", "list").count("\n"), 0)
        self.assertEqual(up.status(self.setup)["conflicts"]["files"], ["zephyr/boards/README"])

    def test_resolve_makes_a_separate_copy_and_finish_commits_the_merge_on_its_lane(self):
        self.conflict()
        up.update_core(self.setup)
        before = self.snapshot()
        r = up.resolve(self.setup)
        self.assertNotEqual(os.path.realpath(r["path"]), os.path.realpath(self.setup))
        self.assertEqual(r["files"], ["zephyr/boards/README"])
        with open(os.path.join(r["path"], "zephyr/boards/README")) as f:
            self.assertIn("<<<<<<< ", f.read())
        v = r["versions"]["zephyr/boards/README"]
        texts = {k: open(v[k]).read() for k in ("base", "mine", "core")}
        self.assertEqual(texts, {"base": "boards\n", "mine": "mine\n", "core": "Core's\n"})
        head_dirty = lambda: (self.git("rev-parse", "HEAD"), su.current_branch(self.setup), su.is_dirty(self.setup))
        self.assertEqual(head_dirty(), (before[0], "buck-voltage-mode", False))   # the setup is untouched meanwhile
        with self.assertRaisesRegex(su.SetupError, "still to resolve: zephyr/boards/README"):
            up.finish(self.setup)
        with open(os.path.join(r["path"], "zephyr/boards/README"), "w") as f:
            f.write("mine and Core's\n")
        out = up.finish(self.setup)
        self.assertEqual(out["branch"], r["branch"])
        self.assertEqual(self.git("show", f"{r['branch']}:zephyr/boards/README"), "mine and Core's")
        self.assertEqual(self.git("log", "-1", "--format=%(trailers:key=OwnStudio-Event,valueonly)", r["branch"]), "update")
        self.assertEqual(head_dirty(), (before[0], "buck-voltage-mode", False))
        self.assertIn(r["branch"], [l["name"] for l in su.strip(self.setup)["lanes"]])
        self.assertFalse(os.path.exists(r["path"]))
        self.assertFalse(os.path.exists(r["path"] + "-versions"))
        st = up.status(self.setup)
        self.assertIsNone(st["conflicts"])
        self.assertIsNone(st["resolving"])

    def test_abort_drops_the_separate_copy_and_its_branch(self):
        self.conflict()
        up.update_core(self.setup)
        before = self.snapshot()
        r = up.resolve(self.setup)
        up.abort(self.setup)
        self.assertFalse(os.path.exists(r["path"]))
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.git("worktree", "list").count("\n"), 0)
        self.assertIsNotNone(up.status(self.setup)["conflicts"])            # still waiting, Resolve… again later

    # --- libraries: Update moves a pin ------------------------------------------------------------------

    def test_a_librarys_newer_commits_are_shown_and_update_moves_its_pin_as_one_dot(self):
        pin = lib.read_entries(os.path.join(self.setup, lib.APP_INI))[0].pin
        newer = standin.commit(self.repos["control_library"], {"src/pid.h": "// faster\n"}, "Filters: faster PI anti-windup")
        out = up.check(self.setup)
        self.assertEqual([(l["name"], l["pin"], l["head"], l["new"]) for l in out["libraries"]], [("control_library", pin, newer, 1)])
        self.assertTrue(out["libraries"][0]["commits"][0].endswith("Filters: faster PI anti-windup"))
        self.assertEqual(lib.read_entries(os.path.join(self.setup, lib.APP_INI))[0].pin, pin)   # not applied
        before = len(su.timeline(self.setup))
        res = up.update_libraries(self.setup)
        self.assertEqual(res["moved"], [f"control_library {pin[:7]} → {newer[:7]}"])
        e = lib.read_entries(os.path.join(self.setup, lib.APP_INI))[0]
        self.assertEqual((e.pin, e.branch), (newer, "main"))
        dots = su.timeline(self.setup)
        self.assertEqual(len(dots), before + 1)
        self.assertEqual((dots[-1].event, dots[-1].summary), ("library", "library update: control_library"))
        self.assertEqual(up.status(self.setup)["libraries"], [])
        self.assertFalse(su.is_dirty(self.setup))

    def test_a_tag_pin_does_not_move_with_main(self):
        standin.commit(self.repos["scopemimicry"], {"src/ScopeMimicry.h": "// newer\n"}, "newer")
        names = [l["name"] for l in up.check(self.setup)["libraries"]]
        self.assertNotIn("scope", names)                                    # pinned from v1.0.0: the tag did not move

    # --- Q350: the daily check's dot on the gear -------------------------------------------------------------

    def test_the_gear_dot_shows_new_things_until_seen_and_again_for_newer_ones(self):
        self.assertTrue(up.check(self.setup)["seen"])                      # nothing new: no dot
        self.core_commit({"zephyr/a.txt": "a\n"})
        self.assertFalse(up.check(self.setup)["seen"])
        self.assertTrue(up.mark_seen(self.setup)["seen"])
        self.assertTrue(up.check(self.setup)["seen"])                      # the same news: still seen
        self.core_commit({"zephyr/b.txt": "b\n"})
        self.assertFalse(up.check(self.setup)["seen"])                     # newer news: the dot again


class TimelineWithCore(unittest.TestCase):
    """Core's own commits, merged in, are not dots: the update dot stands for them."""

    def test_cores_commits_merged_in_are_not_code_dots(self):
        with tempfile.TemporaryDirectory() as root:
            github = os.path.join(root, "github")
            core = standin.core(github)
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(OWNSTUDIO_GITHUB_ROOT=github, OWNSTUDIO_HOME=os.path.join(root, "home"))
            with mock.patch.dict(os.environ, env, clear=True):
                mirror = os.path.join(root, "core.git")
                su.update_mirror(core, mirror)
                setup = su.create_setup(mirror, os.path.join(root, "s"), "twist", "s", upstream=CORE_URL)
                for i in range(3):
                    standin.commit(core, {f"zephyr/{i}.txt": f"{i}\n"}, f"Core {i}")
                up.check(setup)
                up.update_core(setup)
                events = [d.event for d in su.timeline(setup)]
                self.assertEqual(events, ["create", "update"])


if __name__ == "__main__":
    unittest.main()
