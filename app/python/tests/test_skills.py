# SPDX-License-Identifier: LGPL-2.1
"""K2 (#134): the setup skills: shipped well formed, copied into a setup, mirrored, edited, updated."""
import os
import pathlib
import re
import shutil
import tempfile
import unittest

import yaml

from ownstudio_lab import setups as su
from ownstudio_lab import skills
from test_setups import fake_core

BOARDS = pathlib.Path(__file__).resolve().parents[3] / "boards"
TWIST_SKILLS = BOARDS / "twist" / "skills"
FIVE = ["buck-tuning", "grilling", "ownstudio", "owntech-sdk", "twist"]
LIVE_CORE = os.environ.get("OWNSTUDIO_CORE")


def code_of(text):
    """The code a skill shows: fenced blocks and inline code spans."""
    blocks = re.findall(r"```[a-z]*\n(.*?)```", text, re.S)
    rest = re.sub(r"```.*?```", "", text, flags=re.S)
    return "\n".join(blocks + re.findall(r"`([^`\n]+)`", rest))


class Shipped(unittest.TestCase):
    """Q358: every skill well formed, and the board's AGENTS.md is its index."""

    def test_the_twist_ships_the_five_skills(self):
        self.assertEqual(sorted(skills.board_skills(str(BOARDS), "twist")), FIVE)

    def test_each_skill_has_a_name_matching_its_folder_and_a_short_description(self):
        for name in FIVE:
            meta = skills.front_matter(TWIST_SKILLS / name / "SKILL.md")
            self.assertEqual(meta["name"], name)
            self.assertRegex(name, r"^[a-z0-9]+(-[a-z0-9]+)*$")
            self.assertLessEqual(len(meta["description"]), 1024, name)
            self.assertIn("Use when", meta["description"], f"{name}: say when to load it")

    def test_agents_md_keeps_the_power_rule_and_indexes_every_skill(self):
        text = (BOARDS / "twist" / "AGENTS.md").read_text(encoding="utf-8")
        self.assertIn("never switch the converter on", text.lower())
        for name in FIVE:
            self.assertIn(f"`{name}`", text)
        self.assertLess(len(text.splitlines()), 60)

    def test_grilling_credits_matt_pocock_under_mit(self):
        text = (TWIST_SKILLS / "grilling" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("Matt Pocock", text)
        licence = (TWIST_SKILLS / "grilling" / "LICENSE").read_text(encoding="utf-8")
        self.assertTrue(licence.startswith("MIT License"))
        self.assertIn("Matt Pocock", licence)

    def test_no_skill_tells_the_agent_to_switch_power_on(self):
        for name in FIVE:
            code = code_of((TWIST_SKILLS / name / "SKILL.md").read_text(encoding="utf-8"))
            self.assertNotRegex(code, r"procedure[^\n]*--target board", name)
            self.assertNotIn("power-token", code, name)


@unittest.skipUnless(LIVE_CORE, "set OWNSTUDIO_CORE to a Core clone to check the calls the skills name")
class NamesOnlyRealCoreCalls(unittest.TestCase):
    """Q358: a skill names only Core functions and sensor names that exist in the setup's Core."""

    @classmethod
    def setUpClass(cls):
        core = pathlib.Path(LIVE_CORE)
        cls.headers = "\n".join(p.read_text(encoding="utf-8", errors="replace")
                                for p in (core / "zephyr" / "modules").rglob("*.h"))
        cls.board = "\n".join(p.read_text(encoding="utf-8", errors="replace")
                              for p in (core / "zephyr" / "boards" / "shields" / "twist").glob("*"))

    def test_every_api_call_is_declared_in_a_core_header(self):
        for name in FIVE:
            code = code_of((TWIST_SKILLS / name / "SKILL.md").read_text(encoding="utf-8"))
            calls = set(re.findall(r"\b(?:shield|spin|task)\.(?:\w+\.)*?(\w+)\(", code))
            for call in calls:
                self.assertRegex(self.headers, rf"\b{call}\s*\(", f"{name} names {call}(), not in Core")

    def test_every_sensor_and_constant_exists_in_core(self):
        for name in FIVE:
            code = code_of((TWIST_SKILLS / name / "SKILL.md").read_text(encoding="utf-8"))
            for token in set(re.findall(r"\b(?:[VI]\d?_(?:LOW|HIGH)|NO_VALUE|LEG\d|TEMP_\d)\b", code)):
                self.assertTrue(re.search(rf"\b{token}\b", self.headers + self.board), f"{name} names {token}, not in Core")

    def test_the_skills_name_some_calls_at_all(self):
        code = code_of((TWIST_SKILLS / "owntech-sdk" / "SKILL.md").read_text(encoding="utf-8"))
        self.assertGreater(len(re.findall(r"\b(?:shield|spin|task)\.", code)), 8)


class InTheSetup(unittest.TestCase):
    """Q355, Q373: copied at creation, committed, mirrored for Claude Code, edits detected, updates kind."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.tmp.name)
        mirror = str(root / "cache" / "core.git")
        su.update_mirror(fake_core(self.tmp.name), mirror)
        self.boards = root / "boards"
        shutil.copytree(BOARDS / "twist", self.boards / "twist", ignore=shutil.ignore_patterns("__pycache__"))
        self.setup = su.create_setup(mirror, str(root / "s"), "twist", board_root=str(self.boards))

    def tearDown(self):
        self.tmp.cleanup()

    def status(self):
        return {s["name"]: s for s in skills.status(self.setup, str(self.boards))}

    def test_the_skills_are_in_the_first_commit_and_the_mirror_is_ignored(self):
        files = su.git(self.setup, "show", "--name-only", "--format=", "HEAD").split()
        for name in FIVE:
            self.assertIn(f".agents/skills/{name}/SKILL.md", files)
        self.assertIn(".agents/skills/grilling/LICENSE", files)
        for name in FIVE:
            self.assertTrue(pathlib.Path(self.setup, ".claude/skills", name, "SKILL.md").is_file())
        self.assertFalse(su.is_dirty(self.setup))

    def test_status_lists_the_five_unedited_without_updates(self):
        status = self.status()
        self.assertEqual(sorted(status), FIVE)
        for item in status.values():
            self.assertFalse(item["edited"])
            self.assertFalse(item["update"])
            self.assertEqual(item["source"], "board")
            self.assertTrue(item["description"])
        self.assertEqual(status["grilling"]["license"], ".agents/skills/grilling/LICENSE")

    def test_the_mirror_is_rebuilt_from_the_setup_on_open(self):
        mirror = pathlib.Path(self.setup, ".claude/skills")
        shutil.rmtree(mirror / "twist")
        (mirror / "stale").mkdir()
        (mirror / "stale" / "SKILL.md").write_text("old")
        pathlib.Path(self.setup, ".agents/skills/twist/SKILL.md").write_text(
            "---\nname: twist\ndescription: Mine. Use when testing.\n---\nMine.\n")
        self.status()
        self.assertEqual(sorted(os.listdir(mirror)), FIVE)
        self.assertIn("Mine.", (mirror / "twist" / "SKILL.md").read_text())

    def test_an_edited_skill_is_marked_and_never_updated(self):
        own = pathlib.Path(self.setup, ".agents/skills/buck-tuning/SKILL.md")
        own.write_text(own.read_text() + "\nMy own note.\n")
        board = self.boards / "twist" / "skills"
        for name in ("buck-tuning", "twist"):
            path = board / name / "SKILL.md"
            path.write_text(path.read_text() + "\nNewer.\n")
        status = self.status()
        self.assertTrue(status["buck-tuning"]["edited"])
        self.assertTrue(status["buck-tuning"]["update"])
        self.assertTrue(status["twist"]["update"])
        self.assertFalse(status["ownstudio"]["update"])
        before = len(su.timeline(self.setup))
        out = skills.update(self.setup, str(self.boards))
        self.assertEqual(out["moved"], ["twist"])
        self.assertEqual(out["kept"], ["buck-tuning"])
        self.assertIn("My own note.", own.read_text())
        self.assertIn("Newer.", pathlib.Path(self.setup, ".agents/skills/twist/SKILL.md").read_text())
        self.assertIn("Newer.", pathlib.Path(self.setup, ".claude/skills/twist/SKILL.md").read_text())
        dots = su.timeline(self.setup)
        self.assertEqual(len(dots), before + 1)
        self.assertEqual(dots[-1].event, "update")
        status = self.status()
        self.assertFalse(status["twist"]["update"])
        self.assertFalse(status["twist"]["edited"])
        self.assertTrue(status["buck-tuning"]["edited"])

    def test_nothing_to_update_makes_no_dot(self):
        before = len(su.timeline(self.setup))
        self.assertEqual(skills.update(self.setup, str(self.boards))["commit"], None)
        self.assertEqual(len(su.timeline(self.setup)), before)

    def test_a_skill_the_board_does_not_ship_is_the_persons(self):
        folder = pathlib.Path(self.setup, ".agents/skills/mine")
        folder.mkdir()
        (folder / "SKILL.md").write_text("---\nname: mine\ndescription: Mine. Use when testing.\n---\n")
        status = self.status()
        self.assertEqual(status["mine"]["source"], "added")
        self.assertFalse(status["mine"]["edited"])
        self.assertTrue(pathlib.Path(self.setup, ".claude/skills/mine/SKILL.md").is_file())

    def test_a_broken_front_matter_is_listed_with_its_problem(self):
        pathlib.Path(self.setup, ".agents/skills/twist/SKILL.md").write_text("no front matter\n")
        self.assertIn("front matter", self.status()["twist"]["problem"])


if __name__ == "__main__":
    unittest.main()
