# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L4: Settings › People and the gallery of Open from GitHub…, against the fake GitHub API and the stand-in
(Q336, Q339, Q340; frames 46, 56). jean and luizvilla each have their own OwnStudio home and GitHub account."""
import contextlib
import io
import json
import os
import subprocess
import tempfile
import unittest
import urllib.request
from unittest import mock

from ownstudio_lab import fake_github
from ownstudio_lab import gallery
from ownstudio_lab import github as gh
from ownstudio_lab import setups as su
from ownstudio_lab import sharing
from ownstudio_lab import standin
from ownstudio_lab.setups import SetupError

CORE_URL = "https://github.com/owntech-foundation/Core.git"


def approve(base, user_code, login):
    req = urllib.request.Request(base + "/_fake/approve", data=json.dumps({"user_code": user_code, "login": login}).encode(),
                                 method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


class Gallery(unittest.TestCase):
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
        self.examples = os.path.join(root, "examples")
        standin.example(self.examples)
        supported = mock.patch("ownstudio_lab.examples.supported", return_value=["TWIST/DC_DC/buck_voltage_mode"])
        supported.start()
        self.addCleanup(supported.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def be(self, login, signed_in=True):
        """Switches to login's own OwnStudio home (and GitHub account)."""
        home = os.path.join(self.root, f"home-{login}")
        os.environ["OWNSTUDIO_HOME"] = home
        self.mirror = os.path.join(home, ".cache", "core.git")
        if not os.path.isdir(self.mirror):
            su.update_mirror(self.core, self.mirror)
        if signed_in and not gh.account():
            code = gh.start_sign_in()
            approve(self.base, code["user_code"], login)
            gh.poll_sign_in(code["device_code"])
        return home

    def shared_setup(self, login, name, what, visibility="public", invite=()):
        home = self.be(login)
        setup = su.create_setup(self.mirror, os.path.join(home, "setups", name), "twist", name, upstream=CORE_URL)
        su.load_example(setup, self.examples, "TWIST/DC_DC/buck_voltage_mode")
        su.commit_event(setup, "save", f"{login}'s own change")
        sharing.share(setup, visibility, what)
        if invite:
            sharing.invite(setup, list(invite))
        return setup

    # --- People (Q336) ------------------------------------------------------------------------------------------
    def test_owntech_is_always_followed_and_others_are_added_once_by_github_name(self):
        self.be("jean")         # jean exists on GitHub
        self.be("luizvilla", signed_in=False)
        self.assertEqual(gallery.people(), [{"login": "owntech-foundation", "fixed": True}])
        with self.assertRaisesRegex(SetupError, "sign in to GitHub first"):
            gallery.follow("jean")
        self.be("luizvilla")
        with self.assertRaisesRegex(SetupError, "GitHub has no one called nobody-here"):
            gallery.follow("nobody-here")
        gallery.follow("jean")
        gallery.follow("@jean")
        self.assertEqual([p["login"] for p in gallery.people()], ["owntech-foundation", "jean"])
        with self.assertRaisesRegex(SetupError, "always followed"):
            gallery.unfollow("owntech-foundation")
        gallery.unfollow("jean")
        self.assertEqual([p["login"] for p in gallery.people()], ["owntech-foundation"])

    # --- the gallery (Q339) -------------------------------------------------------------------------------------
    def test_the_gallery_lists_the_setups_the_people_followed_shared_each_card_from_its_setup_yaml(self):
        self.shared_setup("jean", "twist-boost", "Boost at 48 V, PI retuned")
        self.shared_setup("mariana", "buck-mppt", "MPPT on the solar panel, first try")
        self.be("luizvilla")
        gallery.follow("jean")
        got = gallery.gallery()
        self.assertEqual([(c["owner"], c["name"], c["what"]) for c in got["cards"]], [("jean", "twist-boost", "Boost at 48 V, PI retuned")])
        card = got["cards"][0]
        self.assertEqual((card["repo"], card["branch"], card["board"], card["private"]), ("Core", "buck-voltage-mode", "twist", False))
        self.assertEqual(card["canvas"]["nodes"][0]["part"], "twist")
        self.assertRegex(card["date"], r"^\d{4}-\d\d-\d\dT")
        self.assertEqual({p["login"]: p["shared"] for p in got["people"]}, {"owntech-foundation": 0, "jean": 1})
        self.assertEqual(got["unreachable"], [])
        gallery.follow("mariana")
        self.assertEqual(sorted(c["owner"] for c in gallery.gallery()["cards"]), ["jean", "mariana"])

    def test_owntechs_setups_are_core_branches_holding_a_setup(self):
        self.be("luizvilla")
        shared = os.path.join(self.root, "owntech-share")
        subprocess.run(["git", "clone", "--quiet", self.core, shared], check=True)
        os.makedirs(os.path.join(shared, "ownstudio"))
        with open(os.path.join(shared, "ownstudio", "setup.yaml"), "w") as f:
            f.write("name: buck_current_mode\nboard: twist\nshare:\n  what: 'Example: buck in current mode'\n")
        su.git(shared, "checkout", "--quiet", "-b", "ownstudio/buck_current_mode")
        su.git(shared, "add", "-A")
        su.git(shared, "-c", "user.name=OwnTech", "-c", "user.email=o@t", "commit", "--quiet", "-m", "example")
        su.git(shared, "push", "--quiet", "origin", "ownstudio/buck_current_mode")
        cards = gallery.gallery()["cards"]
        self.assertEqual([(c["owner"], c["name"], c["what"]) for c in cards], [("owntech-foundation", "buck_current_mode", "Example: buck in current mode")])

    def test_a_core_that_is_not_a_fork_of_owntechs_shows_nothing(self):
        home = self.be("jean")
        gh.api("POST", "/user/repos", {"name": "Core", "private": False})
        setup = su.create_setup(self.mirror, os.path.join(home, "setups", "boost"), "twist", "boost")
        su.git(setup, "push", "--quiet", standin.bare_path(self.github, "jean", "Core"), "HEAD:refs/heads/boost")
        self.be("luizvilla")
        gallery.follow("jean")
        self.assertEqual(gallery.gallery()["cards"], [])

    def test_a_private_setup_shared_with_you_waits_as_an_invitation_then_opens(self):
        jean = self.shared_setup("jean", "twist-boost", "Boost at 48 V, PI retuned", visibility="private", invite=["luizvilla"])
        self.be("luizvilla")
        cards = gallery.gallery()["cards"]
        self.assertEqual(len(cards), 1)
        card = cards[0]
        self.assertEqual((card["owner"], card["repo"], card["what"], card["private"], card["branch"]),
                         ("jean", "twist-boost", "Boost at 48 V, PI retuned", True, ""))
        self.assertTrue(card["invitation"])
        opened = gallery.open_card("jean", "twist-boost", "", self.mirror, upstream=CORE_URL, invitation=card["invitation"])
        self.assertEqual(su.git(opened["setup"], "rev-parse", "HEAD").strip(), su.git(jean, "rev-parse", "HEAD").strip())
        cards = gallery.gallery()["cards"]       # accepted: now drawn from its setup.yaml, and not twice
        self.assertEqual([(c["name"], c["branch"], c["invitation"]) for c in cards], [("twist-boost", "buck-voltage-mode", None)])

    # --- opening a card (Q340) ----------------------------------------------------------------------------------
    def test_opening_a_card_makes_your_copy_with_the_author_as_a_remote(self):
        jean = self.shared_setup("jean", "twist-boost", "Boost at 48 V, PI retuned")
        home = self.be("luizvilla")
        gallery.follow("jean")
        card = gallery.gallery()["cards"][0]
        opened = gallery.open_card(card["owner"], card["repo"], card["branch"], self.mirror, upstream=CORE_URL)
        copy = opened["setup"]
        self.assertEqual(copy, os.path.join(home, "setups", "twist-boost"))
        self.assertEqual(opened["remote"], "jean")
        self.assertEqual(su.current_branch(copy), "buck-voltage-mode")
        self.assertEqual(su.git(copy, "rev-parse", "HEAD").strip(), su.git(jean, "rev-parse", "HEAD").strip())
        self.assertEqual(su.git(copy, "rev-parse", "--abbrev-ref", "@{upstream}").strip(), "jean/buck-voltage-mode")
        self.assertEqual(su.git(copy, "remote", "get-url", "jean").strip(), "https://github.com/jean/Core.git")
        self.assertEqual(su.git(copy, "remote", "get-url", "core").strip(), CORE_URL)
        self.assertEqual(gallery.opened_from(copy)["remote"], "jean")
        summaries = [d.summary for d in su.timeline(copy)]
        self.assertIn("jean's own change", summaries)
        self.assertIn("shared: Boost at 48 V, PI retuned", summaries)
        self.assertEqual(su.git(copy, "status", "--porcelain").strip(), "")
        again = gallery.open_card(card["owner"], card["repo"], card["branch"], self.mirror, upstream=CORE_URL)
        self.assertEqual(again["setup"], copy + "-2")

    def test_a_setup_made_in_the_app_has_cores_remote_for_updates(self):
        home = self.be("luizvilla", signed_in=False)
        dest = os.path.join(home, "setups", "made")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            su.main(["setups", "create", self.mirror, dest, "twist", "made", "", CORE_URL])
        self.assertIn('"setup"', out.getvalue())
        self.assertEqual(su.git(dest, "remote", "get-url", "core").strip(), CORE_URL)


if __name__ == "__main__":
    unittest.main()
