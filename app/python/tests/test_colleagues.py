# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L5: Get them, a colleague's new dots: frame 49's six cases, one test each, on the stand-in GitHub and the
fake of its API (Q335, Q340–Q342). jean and luizvilla each have their own OwnStudio home and GitHub account."""
import json
import os
import shutil
import tempfile
import unittest
import urllib.request
from unittest import mock

from ownstudio_lab import colleagues
from ownstudio_lab import fake_github
from ownstudio_lab import gallery
from ownstudio_lab import github as gh
from ownstudio_lab import libraries as lib
from ownstudio_lab import setups as su
from ownstudio_lab import sharing
from ownstudio_lab import standin
from ownstudio_lab import updates
from ownstudio_lab.setups import SetupError

CORE_URL = "https://github.com/owntech-foundation/Core.git"


class GetThem(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = root = self.tmp.name
        self.github = os.path.join(root, "github")
        standin.owntech(self.github)
        self.core = standin.core(self.github)
        self.server, self.base = fake_github.serve(self.github)
        self.addCleanup(self.server.shutdown)
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(OWNSTUDIO_GITHUB_ROOT=self.github, OWNSTUDIO_GITHUB_API=self.base, OWNSTUDIO_GITHUB_LOGIN=self.base)
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        examples = os.path.join(root, "examples")
        standin.example(examples)
        supported = mock.patch("ownstudio_lab.examples.supported", return_value=["TWIST/DC_DC/buck_voltage_mode"])
        supported.start()
        self.addCleanup(supported.stop)
        # jean shares twist-boost; luizvilla opens it from the gallery
        home = self.be("jean")
        self.jean = su.create_setup(self.mirror, os.path.join(home, "setups", "twist-boost"), "twist", "twist-boost", upstream=CORE_URL)
        su.load_example(self.jean, examples, "TWIST/DC_DC/buck_voltage_mode")
        su.commit_event(self.jean, "build", "jean: built")
        sharing.share(self.jean, "public", "Boost at 48 V, PI retuned")
        self.branch = su.current_branch(self.jean)
        self.be("luizvilla")
        card = {"owner": "jean", "repo": "Core", "branch": self.branch}
        self.copy = gallery.open_card(card["owner"], card["repo"], card["branch"], self.mirror, upstream=CORE_URL)["setup"]
        self.lane = f"by-jean/{self.branch}"

    def tearDown(self):
        self.tmp.cleanup()

    def be(self, login):
        home = os.path.join(self.root, f"home-{login}")
        os.environ["OWNSTUDIO_HOME"] = home
        self.mirror = os.path.join(home, ".cache", "core.git")
        if not os.path.isdir(self.mirror):
            su.update_mirror(self.core, self.mirror)
        if not gh.account():
            code = gh.start_sign_in()
            req = urllib.request.Request(self.base + "/_fake/approve", data=json.dumps({"user_code": code["user_code"], "login": login}).encode(),
                                         method="POST", headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req).read()
            gh.poll_sign_in(code["device_code"])
        return home

    def jean_shares(self, *events):
        """jean makes dots and shares again."""
        self.be("jean")
        for e in events:
            with open(os.path.join(self.jean, "ownstudio", "notes.txt"), "a") as f:
                f.write(f"{e}\n")
            su.commit_event(self.jean, e, f"jean: {e}")
        sharing.share(self.jean, "public", "Boost at 48 V, PI retuned")
        self.be("luizvilla")
        return su.git(self.jean, "rev-parse", "HEAD").strip()

    def mine(self, summary="my design change"):
        with open(os.path.join(self.copy, "ownstudio", "mine.txt"), "a") as f:
            f.write(summary + "\n")
        return su.commit_event(self.copy, "design", summary).commit

    def head(self):
        return su.git(self.copy, "rev-parse", "HEAD").strip()

    def lane_of(self, name):
        strip = su.strip(self.copy)
        return next((l for l in strip["lanes"] if l["name"] == name), None)

    # --- the Updates line (frame 48) ------------------------------------------------------------------------------
    def test_new_dots_wait_as_one_line_in_updates_never_fetched_into_the_work(self):
        line = colleagues.check(self.copy)
        self.assertEqual((line["login"], line["new"], line["unreachable"]), ("jean", 0, False))
        before = self.head()
        self.jean_shares("build", "run", "milestone")
        status = updates.check(self.copy)
        c = status["colleague"]
        self.assertEqual((c["login"], c["new"], c["name"], c["what"]), ("jean", 3, "twist-boost", "Boost at 48 V, PI retuned"))
        self.assertTrue(status["news"])
        self.assertEqual(self.head(), before)
        self.assertEqual(su.git(self.copy, "rev-parse", f"jean/{self.branch}").strip(), before, "the remote's ref is not moved by a check")
        self.assertEqual(su.git(self.copy, "branch", "--list", "by-jean/*").strip(), "")
        colleagues.get_them(self.copy)
        self.assertEqual(updates.status(self.copy)["colleague"]["new"], 0)

    # --- the six cases (frame 49) ---------------------------------------------------------------------------------
    def test_1_nothing_changed_here_you_move_to_their_last_dot_and_can_go_back(self):
        before = self.head()
        theirs = self.jean_shares("build", "run", "milestone")
        out = colleagues.get_them(self.copy)
        self.assertEqual((out["case"], out["got"], out["moved"], out["back"], out["lane"]), (1, 3, True, before, None))
        self.assertEqual(out["last"]["summary"], "jean: milestone")
        self.assertEqual(self.head(), theirs)
        self.assertEqual(su.current_branch(self.copy), self.branch)
        self.assertEqual(su.strip(self.copy)["lanes"], [], "no lane: their dots joined the line")
        su.restore(self.copy, out["back"])        # Back to where I was
        self.assertEqual(self.head(), before)
        su.back_to_latest(self.copy)
        self.mine()                                # then a dot of your own: jean's next ones are case 2, not "shared again"
        self.jean_shares("build")
        self.assertEqual(colleagues.get_them(self.copy)["case"], 2)

    def test_2_your_own_dots_meanwhile_theirs_go_on_their_lane_you_stay(self):
        shared = self.head()
        mine = self.mine()
        self.jean_shares("build", "run", "milestone")
        out = colleagues.get_them(self.copy)
        self.assertEqual((out["case"], out["got"], out["moved"], out["lane"]), (2, 3, False, self.lane))
        self.assertEqual(self.head(), mine)
        lane = self.lane_of(self.lane)
        self.assertEqual((lane["from"], lane["by"], lane["ghost"]), (shared, "jean", False))
        self.assertEqual([d["summary"] for d in lane["dots"]], ["jean: build", "jean: run", "jean: milestone"])

    def test_3_shared_again_the_lane_grows(self):
        self.mine()
        self.jean_shares("build", "run", "milestone")
        colleagues.get_them(self.copy)
        mine = self.head()
        self.jean_shares("design", "build")
        out = colleagues.get_them(self.copy)
        self.assertEqual((out["case"], out["got"]), (3, 2))
        self.assertEqual(self.head(), mine)
        self.assertEqual(len(self.lane_of(self.lane)["dots"]), 5)

    def test_4_unsaved_changes_are_kept_first_as_a_dot_then_as_case_2(self):
        self.jean_shares("build", "run", "milestone")
        with open(os.path.join(self.copy, "src", "main.cpp"), "a") as f:
            f.write("// unsaved\n")
        out = colleagues.get_them(self.copy)
        self.assertEqual(out["case"], 4)
        kept = su.timeline(self.copy)[-1]
        self.assertEqual((kept.commit, kept.event, kept.by), (out["kept"], "save", None))
        self.assertEqual(self.head(), out["kept"])
        self.assertFalse(su.is_dirty(self.copy))
        self.assertEqual(len(self.lane_of(self.lane)["dots"]), 3)

    def test_5_history_rewritten_new_dots_on_a_lane_the_old_ones_greyed_until_hidden(self):
        self.mine()
        self.jean_shares("build", "run", "milestone")
        colleagues.get_them(self.copy)
        # jean starts again two dots back and shares by force
        self.be("jean")
        restart = su.git(self.jean, "rev-parse", "HEAD~3").strip()
        su.git(self.jean, "reset", "--quiet", "--hard", restart)
        for e in ("design", "build", "milestone"):
            with open(os.path.join(self.jean, "ownstudio", "again.txt"), "a") as f:
                f.write(e + "\n")
            su.commit_event(self.jean, e, f"jean again: {e}")
        lib.remote_git(*gh.git_auth_args(), "push", "--quiet", "--force", "github", self.branch, cwd=self.jean)
        self.be("luizvilla")
        out = colleagues.get_them(self.copy)
        self.assertEqual((out["case"], out["got"], out["before"]), (5, 3, f"by-jean-before/{self.branch}"))
        self.assertEqual(out["from"]["commit"], restart)
        new = self.lane_of(self.lane)
        self.assertEqual([d["summary"] for d in new["dots"]], ["jean again: design", "jean again: build", "jean again: milestone"])
        old = self.lane_of(out["before"])
        self.assertEqual((old["ghost"], old["by"], len(old["dots"])), (True, "jean", 3))
        su.hide_lane(self.copy, out["before"])
        self.assertTrue(self.lane_of(out["before"])["hidden"], "hidden, nothing deleted")

    def test_6_cannot_be_reached_says_so_and_changes_nothing(self):
        self.jean_shares("build")
        strip = su.strip(self.copy)
        shutil.move(standin.bare_path(self.github, "jean", "Core"), os.path.join(self.root, "gone.git"))
        line = colleagues.check(self.copy)
        self.assertEqual((line["unreachable"], line["new"]), (True, 0))
        with self.assertRaisesRegex(SetupError, "jean's setup cannot be reached: deleted, made private, or no network"):
            colleagues.get_them(self.copy)
        self.assertEqual(su.strip(self.copy), strip)

    # --- the author's initial (Q341) ------------------------------------------------------------------------------
    def test_every_dot_not_yours_carries_its_authors_name(self):
        line = su.timeline(self.copy)
        self.assertTrue(line and all(d.by == "jean" for d in line), "the dots that came with the copy are jean's")
        mine = self.mine()
        self.jean_shares("build")
        colleagues.get_them(self.copy)
        by = {d.commit: d.by for d in su.timeline(self.copy)}
        self.assertIsNone(by[mine])
        self.assertEqual({d["by"] for d in self.lane_of(self.lane)["dots"]}, {"jean"})


if __name__ == "__main__":
    unittest.main()
