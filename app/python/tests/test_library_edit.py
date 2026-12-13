# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L6: Edit this library, Done editing, Propose to OwnTech… (Q334, Q343; frame 31), on the stand-in GitHub
and the fake of its API."""
import configparser
import json
import os
import subprocess
import tempfile
import unittest
import urllib.request
from unittest import mock

from ownstudio_lab import fake_github
from ownstudio_lab import github as gh
from ownstudio_lab import libraries as lib
from ownstudio_lab import setups as su
from ownstudio_lab import sharing
from ownstudio_lab import standin
from ownstudio_lab.setups import SetupError

CORE_URL = "https://github.com/owntech-foundation/Core.git"
LIB_URL = "https://github.com/owntech-foundation/control_library.git"


class LibraryEdit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.tmp.name
        self.github = os.path.join(root, "github")
        self.repos = standin.owntech(self.github)
        self.core = standin.core(self.github)
        self.server, self.base = fake_github.serve(self.github)
        self.addCleanup(self.server.shutdown)
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(OWNSTUDIO_GITHUB_ROOT=self.github, OWNSTUDIO_HOME=os.path.join(root, "home"),
                   OWNSTUDIO_GITHUB_API=self.base, OWNSTUDIO_GITHUB_LOGIN=self.base)
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        mirror = os.path.join(root, "home", ".cache", "core.git")
        su.update_mirror(self.core, mirror)
        self.setup = su.create_setup(mirror, os.path.join(root, "home", "twist-buck"), "twist", "twist-buck", upstream=CORE_URL)
        examples = os.path.join(root, "examples")
        standin.example(examples)
        supported = mock.patch("ownstudio_lab.examples.supported", return_value=["TWIST/DC_DC/buck_voltage_mode"])
        supported.start()
        self.addCleanup(supported.stop)
        su.load_example(self.setup, examples, "TWIST/DC_DC/buck_voltage_mode")
        self.pin = self.entry().pin
        self.clone = os.path.join(self.setup, "libs", "control_library")

    def tearDown(self):
        self.tmp.cleanup()

    def entry(self):
        return {e.name: e for e in lib.read_entries(os.path.join(self.setup, lib.APP_INI))}["control_library"]

    def row(self):
        return {r.name: r for r in lib.libraries(self.setup)}["control_library"]

    def sign_in(self):
        code = gh.start_sign_in()
        req = urllib.request.Request(self.base + "/_fake/approve", data=json.dumps({"user_code": code["user_code"], "login": "luizvilla"}).encode(),
                                     method="POST", headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req).read()
        gh.poll_sign_in(code["device_code"])

    def change(self, text="// my faster PI\n", file="src/pid.h"):
        with open(os.path.join(self.clone, file), "w") as f:
            f.write(text)

    def fake_state(self):
        with open(os.path.join(self.github, "github.json")) as f:
            return json.load(f)

    # --- Edit this library (Q334) ---------------------------------------------------------------------------------
    def test_edit_clones_the_library_at_its_pin_and_points_lib_deps_there_in_one_dot(self):
        out = lib.edit_library(self.setup, "control_library")
        self.assertEqual(out["path"], self.clone)
        self.assertEqual(su.git(self.clone, "rev-parse", "HEAD").strip(), self.pin)
        self.assertEqual(su.current_branch(self.clone), "ownstudio/buck-voltage-mode")
        self.assertEqual(out["open"], os.path.join(self.clone, "src", "pid.h"))
        e = self.entry()
        self.assertEqual((e.url, e.origin, e.at, e.git), ("symlink://libs/control_library", LIB_URL, self.pin, False))
        with open(os.path.join(self.setup, lib.APP_INI)) as f:
            self.assertIn(f"control_library = symlink://libs/control_library  ; edited from {LIB_URL} at {self.pin}", f.read())
        self.assertEqual(su.git(self.setup, "log", "-1", "--format=%s").strip(), "library control_library: editing")
        self.assertFalse(su.is_dirty(self.setup))
        self.assertEqual(su.git(self.setup, "ls-files", "libs").strip(), "", "the clone is not part of the setup's history")
        row = self.row()
        self.assertEqual((row.status, row.pin, row.url), ("edited", self.pin, LIB_URL))
        self.assertEqual(row.edited, {"at": self.pin, "origin": LIB_URL, "unpublished": False, "dirty": False})
        self.assertEqual(row.line, "PI, PID and filters for the control law")      # read from the clone
        with self.assertRaisesRegex(SetupError, "already being edited"):
            lib.edit_library(self.setup, "control_library")
        with self.assertRaisesRegex(SetupError, "thingset is not used"):
            lib.edit_library(self.setup, "thingset")

    def test_platformio_reads_the_edited_line_as_the_clone(self):
        lib.edit_library(self.setup, "control_library")
        ini = configparser.ConfigParser(inline_comment_prefixes=("#", ";"), interpolation=None)
        ini.read(os.path.join(self.setup, lib.APP_INI))
        deps = [l.strip() for l in ini["env"]["lib_deps"].splitlines() if l.strip()]
        self.assertIn("control_library = symlink://libs/control_library", deps)

    def test_an_edited_library_the_code_includes_still_refuses_to_switch_off(self):
        lib.edit_library(self.setup, "control_library")
        with self.assertRaisesRegex(SetupError, "main.cpp uses it, line 1"):
            lib.set_enabled(self.setup, "control_library", False)

    # --- Done editing (Q334) ----------------------------------------------------------------------------------------
    def test_done_editing_commits_in_the_clone_and_pins_the_setup_to_that_commit(self):
        lib.edit_library(self.setup, "control_library")
        with self.assertRaisesRegex(SetupError, "nothing changed in control_library"):
            lib.done_editing(self.setup, "control_library", "nothing")
        self.change()
        self.assertTrue(self.row().edited["dirty"])
        with self.assertRaisesRegex(SetupError, "say in one line what you changed"):
            lib.done_editing(self.setup, "control_library", "  ")
        out = lib.done_editing(self.setup, "control_library", "Filters: my faster PI")
        head = su.git(self.clone, "rev-parse", "HEAD").strip()
        self.assertEqual(out["commit"], head)
        self.assertEqual(su.git(self.clone, "log", "-1", "--format=%s").strip(), "Filters: my faster PI")
        self.assertEqual(self.entry().at, head)
        self.assertEqual(su.git(self.setup, "log", "-1", "--format=%s").strip(), f"library control_library: edited, at {head[:7]}")
        self.assertEqual(self.row().edited, {"at": head, "origin": LIB_URL, "unpublished": True, "dirty": False})
        self.assertEqual(sharing.unpublished_libraries(self.setup)[0]["commit"], head)

    def test_restoring_an_older_dot_puts_the_clone_back_at_that_dots_commit(self):
        lib.edit_library(self.setup, "control_library")
        editing_dot = su.git(self.setup, "rev-parse", "HEAD").strip()
        self.change()
        lib.done_editing(self.setup, "control_library", "my faster PI")
        su.restore(self.setup, editing_dot)
        lib.sync(self.setup)
        self.assertEqual(su.git(self.clone, "rev-parse", "HEAD").strip(), self.pin)
        su.back_to_latest(self.setup)
        lib.sync(self.setup)
        self.assertEqual(su.git(self.clone, "rev-parse", "HEAD").strip(), self.entry().at)

    def test_a_platformio_copy_of_an_edited_library_is_dropped_before_a_build(self):
        lib.edit_library(self.setup, "control_library")
        copy = os.path.join(self.setup, "owntech", "lib", "spin", "control_library")
        subprocess.run(["git", "clone", "--quiet", standin.bare_path(self.github, "owntech-foundation", "control_library"), copy], check=True)
        self.assertEqual(lib.sync(self.setup), ["control_library"])
        self.assertFalse(os.path.exists(copy))

    # --- Propose to OwnTech… (Q343) ---------------------------------------------------------------------------------
    def test_the_proposals_line_comes_from_the_commit_messages(self):
        lib.edit_library(self.setup, "control_library")
        self.change()
        lib.done_editing(self.setup, "control_library", "Filters: faster PI anti-windup")
        self.assertEqual(lib.proposal_title(self.setup, "control_library"), "Filters: faster PI anti-windup")
        self.change("// docs\n", "README.md")
        lib.done_editing(self.setup, "control_library", "Docs: the PI's limits")
        self.assertEqual(lib.proposal_title(self.setup, "control_library"), "Filters: faster PI anti-windup; Docs: the PI's limits")
        self.change("// more\n")
        lib.done_editing(self.setup, "control_library", "x" * 80)
        self.assertEqual(len(lib.proposal_title(self.setup, "control_library")), 72)

    def test_propose_pushes_to_the_persons_fork_first_then_opens_a_pull_request(self):
        self.sign_in()
        lib.edit_library(self.setup, "control_library")
        self.change()
        mine = lib.done_editing(self.setup, "control_library", "Filters: faster PI anti-windup")["commit"]
        pr = sharing.propose_library(self.setup, "control_library")
        self.assertEqual((pr["number"], pr["state"], pr["url"]), (1, "open", "https://github.com/owntech-foundation/control_library/pull/1"))
        sent = self.fake_state()["pulls"][0]
        self.assertEqual((sent["base_repo"], sent["head"], sent["base"], sent["title"]),
                         ("owntech-foundation/control_library", "luizvilla:ownstudio/buck-voltage-mode", "main", "Filters: faster PI anti-windup"))
        self.assertIn("- Filters: faster PI anti-windup", sent["body"])
        out = subprocess.run(["git", "-C", standin.bare_path(self.github, "luizvilla", "control_library"), "rev-parse", "ownstudio/buck-voltage-mode"],
                             capture_output=True, text=True)
        self.assertEqual(out.stdout.strip(), mine, "the commit is on the person's fork")
        e = self.entry()
        self.assertEqual((e.url, e.pin), ("https://github.com/luizvilla/control_library.git", mine))
        row = self.row()
        self.assertEqual((row.proposal["state"], row.fork), ("open", "https://github.com/luizvilla/control_library.git"))
        with self.assertRaisesRegex(SetupError, "already proposed: pull request #1"):
            sharing.propose_library(self.setup, "control_library", "again")
        # OwnTech merges it: the chip follows
        req = urllib.request.Request(self.base + "/repos/owntech-foundation/control_library/pulls/1", method="PATCH",
                                     data=json.dumps({"state": "closed", "merged": True}).encode(), headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req).read()
        self.assertEqual(sharing.proposals(self.setup)["control_library"]["merged"], True)
        self.assertEqual(self.row().proposal["state"], "closed")

    def test_propose_needs_a_change_and_the_sign_in(self):
        with self.assertRaisesRegex(SetupError, "sign in to GitHub first"):
            sharing.propose_library(self.setup, "control_library", "x")
        self.sign_in()
        with self.assertRaisesRegex(SetupError, "no change of yours to propose"):
            sharing.propose_library(self.setup, "control_library", "x")


if __name__ == "__main__":
    unittest.main()
