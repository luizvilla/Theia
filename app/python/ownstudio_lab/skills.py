# SPDX-License-Identifier: LGPL-2.1
"""A setup's skills (plan K2, ADR 0031): the instructions its coding agents load on demand.

A board ships skills as folders ``<board>/skills/<name>/SKILL.md``. A new setup gets a copy
in ``.agents/skills/`` (the folder Codex reads), committed with it, and the hash of each copy
as shipped in ``setup.yaml`` (``skills: {name: {shipped: <hash>}}``). Claude Code reads
``.claude/skills/``: OwnStudio mirrors the setup's skills there on every open, and git
ignores the mirror.

A skill whose folder no longer has its shipped hash is **edited**: the person's or an agent's
change. A board skill whose hash differs from the shipped one has an **update**; an update
replaces an unedited skill as one timeline dot and never touches an edited one.

    python -m ownstudio_lab.skills status <setup> [boards root]
    python -m ownstudio_lab.skills update <setup> <boards root> [name ...]
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys

import yaml

SKILLS_DIR = ".agents/skills"
MIRROR_DIR = ".claude/skills"
SETUP_FILE = "ownstudio/setup.yaml"
_IGNORED = shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store")


class SkillError(Exception):
    pass


def folder_hash(path):
    """sha256 over the folder's files (relative path and bytes), in a stable order."""
    digest = hashlib.sha256()
    for root, dirs, files in os.walk(path):
        dirs[:] = sorted(d for d in dirs if d != "__pycache__")
        for name in sorted(files):
            if name.endswith(".pyc") or name == ".DS_Store":
                continue
            full = os.path.join(root, name)
            digest.update(os.path.relpath(full, path).replace(os.sep, "/").encode() + b"\0")
            with open(full, "rb") as f:
                digest.update(f.read())
            digest.update(b"\0")
    return digest.hexdigest()[:16]


def front_matter(skill_md):
    """The ``name`` and ``description`` of a SKILL.md's YAML front matter."""
    with open(skill_md, encoding="utf-8") as f:
        text = f.read()
    match = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not match:
        raise SkillError(f"{skill_md} has no front matter")
    meta = yaml.safe_load(match.group(1)) or {}
    if not meta.get("name") or not meta.get("description"):
        raise SkillError(f"{skill_md} needs a name and a description")
    return {"name": str(meta["name"]), "description": " ".join(str(meta["description"]).split())}


def board_skills(board_root, board, description=None):
    """{name: folder} of the board's skills, from ``skills:`` in its board.yaml."""
    if description is None:
        path = os.path.join(board_root, board, "board.yaml")
        with open(path, encoding="utf-8") as f:
            description = yaml.safe_load(f) or {}
    relative = description.get("skills")
    if not relative:
        return {}
    folder = os.path.join(board_root, board, str(relative))
    if not os.path.isdir(folder):
        raise SkillError(f"the {board} board's skills are missing: {folder}")
    return {name: os.path.join(folder, name) for name in sorted(os.listdir(folder))
            if os.path.isfile(os.path.join(folder, name, "SKILL.md"))}


def copy_board_skills(dest, board_root, board, description):
    """Copy the board's skills into a new setup; returns setup.yaml's ``skills`` entry."""
    shipped = {}
    for name, source in board_skills(board_root, board, description).items():
        target = os.path.join(dest, SKILLS_DIR, name)
        shutil.copytree(source, target, ignore=_IGNORED)
        shipped[name] = {"shipped": folder_hash(target)}
    return shipped


def mirror(repo):
    """Rebuild ``.claude/skills/`` from ``.agents/skills/`` (Claude Code's folder; never committed)."""
    target = os.path.join(repo, MIRROR_DIR)
    if os.path.isdir(target):
        shutil.rmtree(target)
    source = os.path.join(repo, SKILLS_DIR)
    if not os.path.isdir(source):
        return []
    names = []
    for name in sorted(os.listdir(source)):
        if os.path.isfile(os.path.join(source, name, "SKILL.md")):
            shutil.copytree(os.path.join(source, name), os.path.join(target, name), ignore=_IGNORED)
            names.append(name)
    return names


def _read_setup(repo):
    with open(os.path.join(repo, SETUP_FILE), encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def status(repo, board_root=None, mirror_too=True):
    """Every skill of the setup: name, description, path, edited, update; mirrored first.

    ``update`` is true when the board ships another version than the one this setup got.
    A skill the board does not ship (added by the person, K4) has ``source: "added"``.
    """
    if mirror_too:
        mirror(repo)
    setup = _read_setup(repo)
    recorded = setup.get("skills") or {}
    board = setup.get("board")
    shipped_now = {}
    if board_root and board:
        try:
            shipped_now = {n: folder_hash(p) for n, p in board_skills(board_root, board).items()}
        except (OSError, SkillError):
            shipped_now = {}
    out = []
    folder = os.path.join(repo, SKILLS_DIR)
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        skill_md = os.path.join(folder, name, "SKILL.md")
        if not os.path.isfile(skill_md):
            continue
        try:
            meta = front_matter(skill_md)
            problem = None
        except (SkillError, yaml.YAMLError) as e:
            meta, problem = {"name": name, "description": ""}, str(e)
        entry = recorded.get(name) if isinstance(recorded.get(name), dict) else None
        shipped = entry.get("shipped") if entry else None
        current = folder_hash(os.path.join(folder, name))
        edited = shipped is not None and current != shipped
        update = shipped is not None and name in shipped_now and shipped_now[name] != shipped
        item = {"name": name, "title": meta["name"], "description": meta["description"],
                "path": os.path.relpath(skill_md, repo).replace(os.sep, "/"),
                "source": "board" if shipped is not None else "added",
                "edited": edited, "update": update}
        if problem:
            item["problem"] = problem
        if os.path.isfile(os.path.join(folder, name, "LICENSE")):
            item["license"] = os.path.relpath(os.path.join(folder, name, "LICENSE"), repo).replace(os.sep, "/")
        out.append(item)
    return out


def update(repo, board_root, names=None):
    """Replace the unedited skills that have an update with the board's version: one ``update`` dot.

    Edited skills are never touched: they come back in ``kept``.
    """
    from .setups import commit_event   # setups imports this module

    setup = _read_setup(repo)
    board = setup.get("board")
    available = board_skills(board_root, board)
    recorded = dict(setup.get("skills") or {})
    moved, kept = [], []
    for item in status(repo, board_root, mirror_too=False):
        if not item["update"] or (names and item["name"] not in names):
            continue
        if item["edited"]:
            kept.append(item["name"])
            continue
        target = os.path.join(repo, SKILLS_DIR, item["name"])
        shutil.rmtree(target)
        shutil.copytree(available[item["name"]], target, ignore=_IGNORED)
        recorded[item["name"]] = {"shipped": folder_hash(target)}
        moved.append(item["name"])
    if not moved:
        return {"moved": [], "kept": kept, "commit": None}
    setup["skills"] = recorded
    with open(os.path.join(repo, SETUP_FILE), "w", encoding="utf-8") as f:
        yaml.safe_dump(setup, f, sort_keys=False)
    dot = commit_event(repo, "update", f"update: skill{'s' if len(moved) > 1 else ''} {', '.join(moved)}")
    mirror(repo)
    return {"moved": moved, "kept": kept, "commit": dot.commit}


def main(argv):
    if len(argv) < 3 or argv[1] not in ("status", "update"):
        print(__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    try:
        if cmd == "status":
            out = status(args[0], args[1] if len(args) > 1 else None)
        else:
            out = update(args[0], args[1], args[2:] or None)
    except (SkillError, OSError, IndexError) as e:
        json.dump({"error": str(e)}, sys.stdout)
        print()
        return 1
    json.dump(out, sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
