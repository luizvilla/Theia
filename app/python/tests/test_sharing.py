# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L3: sign-in by device flow and Share, against the fake GitHub API and the stand-in (Q333, Q334, Q337, Q338, Q349)."""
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

CORE_URL = "https://github.com/owntech-foundation/Core.git"


def approve(base, user_code, login):
    req = urllib.request.Request(base + "/_fake/approve", data=json.dumps({"user_code": user_code, "login": login}).encode(),
                                 method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def sign_in(base, login="luizvilla"):
    code = gh.start_sign_in()
    approve(base, code["user_code"], login)
    return gh.poll_sign_in(code["device_code"])


class Sharing(unittest.TestCase):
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
        self.branch = su.current_branch(self.setup)

    def tearDown(self):
        self.tmp.cleanup()

    def bare(self, owner, name):
        return standin.bare_path(self.github, owner, name)

    def on_github(self, owner, name, ref):
        out = subprocess.run(["git", "-C", self.bare(owner, name), "rev-parse", "--verify", "--quiet", ref], capture_output=True, text=True)
        return out.stdout.strip() or None

    def ls(self, owner, name, ref):
        return subprocess.run(["git", "-C", self.bare(owner, name), "ls-tree", "-r", "--name-only", ref], capture_output=True, text=True).stdout.split()

    # --- sign-in (Q349) --------------------------------------------------------------------------

    def test_sign_in_by_device_flow_keeps_the_token_for_its_owner_only(self):
        self.assertEqual(gh.whoami(), {"signed_in": False, "login": None})
        code = gh.start_sign_in()
        self.assertRegex(code["user_code"], r"^\d{4}-\d{4}$")
        self.assertEqual(gh.poll_sign_in(code["device_code"]), {"state": "pending"})
        approve(self.base, code["user_code"], "luizvilla")
        self.assertEqual(gh.poll_sign_in(code["device_code"]), {"state": "signed_in", "login": "luizvilla"})
        self.assertEqual(gh.whoami(), {"signed_in": True, "login": "luizvilla"})
        path = os.path.join(os.environ["OWNSTUDIO_HOME"], ".auth", "github.json")
        self.assertEqual(oct(os.stat(path).st_mode & 0o777), "0o600")
        gh.sign_out()
        self.assertFalse(gh.whoami()["signed_in"])

    def test_without_the_registered_app_real_sign_in_says_so(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            del os.environ["OWNSTUDIO_GITHUB_API"]
            with self.assertRaisesRegex(su.SetupError, "not registered yet"):
                gh.start_sign_in()

    def test_share_asks_for_the_account_and_nothing_before(self):
        st = sharing.status(self.setup)
        self.assertEqual((st["signed_in"], st["visibility"], st["shared"]), (False, "private", None))
        with self.assertRaisesRegex(su.SetupError, "sign in to GitHub first"):
            sharing.share(self.setup, "public", "a buck")

    # --- Share, public: the person's fork of Core ---------------------------------------------------

    def test_public_share_pushes_the_branch_and_its_timeline_to_the_persons_fork_of_core(self):
        sign_in(self.base)
        os.makedirs(os.path.join(self.setup, "ownstudio", "records"), exist_ok=True)
        with open(os.path.join(self.setup, "ownstudio", "records", "capture.csv"), "w") as f:
            f.write("t,v\n0,1\n")
        out = sharing.share(self.setup, "public", "Buck at 12 V, PI tuned")
        self.assertEqual(out["url"], f"https://github.com/luizvilla/Core/tree/{self.branch}")
        self.assertEqual(self.on_github("luizvilla", "Core", self.branch), su.git(self.setup, "rev-parse", "HEAD").strip())
        meta = json.load(open(os.path.join(self.github, "github.json")))["repos"]["luizvilla/core"]
        self.assertEqual(meta["parent"], "owntech-foundation/Core")               # a fork, made because it was missing
        files = self.ls("luizvilla", "Core", self.branch)
        self.assertIn("ownstudio/setup.yaml", files)
        self.assertFalse(any(f.startswith("ownstudio/records/") for f in files))  # records never pushed
        dots = su.timeline(self.setup)
        self.assertEqual((dots[-1].event, dots[-1].summary), ("share", "shared: Buck at 12 V, PI tuned"))
        self.assertEqual(sharing.status(self.setup)["what"], "Buck at 12 V, PI tuned")
        # Shared again with nothing new: no new dot, the same branch moves.
        su.milestone(self.setup, "faster loop")
        again = sharing.share(self.setup, "public", "Buck at 12 V, PI tuned")
        self.assertEqual(again["commit"], self.on_github("luizvilla", "Core", self.branch))
        self.assertEqual(su.timeline(self.setup)[-1].event, "milestone")

    def test_what_is_it_is_filled_from_the_last_milestone(self):
        su.milestone(self.setup, "Boost at 48 V, PI retuned")
        st = sharing.status(self.setup)
        self.assertEqual((st["what"], st["what_from_milestone"]), ("Boost at 48 V, PI retuned", True))

    def test_a_repository_named_core_that_is_not_a_fork_is_refused(self):
        sign_in(self.base)
        standin.make_repo(self.github, "luizvilla", "Core", {"README": "mine\n"})
        with self.assertRaisesRegex(su.SetupError, "is not a fork of owntech-foundation/Core"):
            sharing.share(self.setup, "public", "a buck")

    # --- Share, private: a private repository; Invite… ------------------------------------------------

    def test_private_share_makes_a_private_repository_with_the_same_history_and_invites(self):
        sign_in(self.base)
        out = sharing.share(self.setup, "private", "Buck, private")
        self.assertEqual(out["repo"], "luizvilla/twist-buck")
        meta = json.load(open(os.path.join(self.github, "github.json")))["repos"]["luizvilla/twist-buck"]
        self.assertEqual((meta["private"], meta.get("parent")), (True, None))    # private, not a fork
        self.assertEqual(self.on_github("luizvilla", "twist-buck", self.branch), su.git(self.setup, "rev-parse", "HEAD").strip())
        self.assertEqual(su.git(self.setup, "remote", "get-url", "core").strip(), CORE_URL)   # Core updates still come from core
        res = sharing.invite(self.setup, ["jean", "@marie"])
        self.assertEqual(res["invited"], [{"login": "jean", "accepted": False}, {"login": "marie", "accepted": False}])
        # Someone not invited does not see it; the invited one does once accepted.
        gh.sign_out()
        sign_in(self.base, "paul")
        self.assertIsNone(gh.api_get("/repos/luizvilla/twist-buck"))
        gh.sign_out()
        sign_in(self.base, "jean")
        inv = gh.api_get("/user/repository_invitations", need_account=True)
        self.assertEqual([i["repository"]["full_name"] for i in inv], ["luizvilla/twist-buck"])
        gh.api("PATCH", f"/user/repository_invitations/{inv[0]['id']}")
        self.assertEqual(gh.api_get("/repos/luizvilla/twist-buck")["private"], True)

    def test_invite_needs_a_private_share_first(self):
        sign_in(self.base)
        with self.assertRaisesRegex(su.SetupError, "share it as Private first"):
            sharing.invite(self.setup, ["jean"])

    def test_a_branch_github_holds_more_dots_of_is_refused_not_overwritten(self):
        sign_in(self.base)
        sharing.share(self.setup, "public", "a buck")
        standin.commit(self.bare("luizvilla", "Core"), {"zephyr/theirs.txt": "x\n"}, "done on GitHub", branch=self.branch)
        su.milestone(self.setup, "mine")
        with self.assertRaisesRegex(su.SetupError, "GitHub has dots of this branch that are not here"):
            sharing.share(self.setup, "public", "a buck")

    # --- Q334: an edited library on no remote --------------------------------------------------------

    def edit_library(self):
        """What L6's Edit this library leaves: a clone in libs/, lib_deps pointing at it, a commit of the person's."""
        path = os.path.join(self.setup, "libs", "control_library")
        lib.remote_git("clone", "--quiet", "https://github.com/owntech-foundation/control_library.git", path)
        with open(os.path.join(path, "src", "pid.h"), "w") as f:
            f.write("// my faster PI\n")
        subprocess.run(["git", "-C", path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "my faster PI"], check=True)
        with open(os.path.join(self.setup, ".gitignore"), "a") as f:
            f.write("libs/\n")
        entries = lib._materialise(self.setup)
        for e in entries:
            if e.name == "control_library":
                e.url, e.ref, e.branch, e.git = "symlink://libs/control_library", None, None, False
        lib.write_entries(self.setup, entries)
        su.commit_event(self.setup, "library", "library control_library: editing")
        return subprocess.run(["git", "-C", path, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()

    def test_an_edited_librarys_commit_on_no_remote_is_offered_to_the_persons_fork_first(self):
        sign_in(self.base)
        mine = self.edit_library()
        st = sharing.status(self.setup)
        self.assertEqual([(u["name"], u["commit"]) for u in st["unpublished"]], [("control_library", mine)])
        with self.assertRaisesRegex(su.SetupError, "your change to control_library is on no remote yet"):
            sharing.share(self.setup, "public", "a buck")
        out = sharing.publish_library(self.setup, "control_library")
        self.assertEqual(out["url"], "https://github.com/luizvilla/control_library.git")
        self.assertEqual(self.on_github("luizvilla", "control_library", out["branch"]), mine)
        e = {x.name: x for x in lib.read_entries(os.path.join(self.setup, lib.APP_INI))}["control_library"]
        self.assertEqual((e.url, e.pin), ("https://github.com/luizvilla/control_library.git", mine))   # a pinned URL again
        self.assertFalse(os.path.exists(os.path.join(self.setup, "libs", "control_library")))
        self.assertEqual(sharing.status(self.setup)["unpublished"], [])
        sharing.share(self.setup, "public", "a buck with my PI")
        self.assertFalse(su.is_dirty(self.setup))


if __name__ == "__main__":
    unittest.main()
