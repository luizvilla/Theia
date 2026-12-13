# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L4: Settings › People and the gallery of File → Open from GitHub… (Q336, Q339, Q340; frames 46, 56).

People: OwnTech always, others followed once by GitHub name, kept for the person (``<home>/.auth/people.json``,
beside the sign-in), not per setup. The gallery: the setups each followed person shared, which are the branches
of their fork of OwnTech's Core holding ``ownstudio/setup.yaml`` (for OwnTech, branches of Core itself), and the
private repositories shared with the person (accepted, or an invitation still waiting). Each card is drawn from
its ``setup.yaml``: name, board, canvas and the "What is it?" written when sharing; nothing else is stored.
Opening a card makes a copy in ``<home>/setups/`` from the local Core mirror, the author as a remote named after
them, on their branch; L5's Get them fetches from that remote.
"""
import json
import os
import sys
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor

import yaml

from . import github as gh
from . import libraries as lib
from .setups import CORE_REMOTE, SETUP_FILE, SetupError, git, slug

OWNTECH = "owntech-foundation"
CORE = "Core"
from .setups import OPENED_FROM as OPENED   # in .git: where a copy came from (L5)


def _home():
    return os.environ.get("OWNSTUDIO_HOME") or os.path.join(os.path.expanduser("~"), "OwnStudio")


def _people_path():
    return os.path.join(_home(), ".auth", "people.json")


def _followed():
    try:
        with open(_people_path(), encoding="utf-8") as f:
            names = json.load(f).get("following", [])
        return [n for n in names if isinstance(n, str) and n.lower() != OWNTECH.lower()]
    except (FileNotFoundError, ValueError):
        return []


def _write_followed(names):
    path = _people_path()
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"following": names}, f, indent=1)


def people():
    """OwnTech first and fixed, then the people followed, in the order they were added."""
    return [{"login": OWNTECH, "fixed": True}] + [{"login": n, "fixed": False} for n in _followed()]


def follow(login):
    login = (login or "").strip().lstrip("@")
    if not login or "/" in login or " " in login:
        raise SetupError("a GitHub name, like jean-dupont")
    if not gh.account():
        raise SetupError("sign in to GitHub first")
    if login.lower() == OWNTECH.lower() or login.lower() in (n.lower() for n in _followed()):
        return people()
    if gh.api_get(f"/users/{login}") is None:
        raise SetupError(f"GitHub has no one called {login}")
    _write_followed(_followed() + [login])
    return people()


def unfollow(login):
    if (login or "").lower() == OWNTECH.lower():
        raise SetupError("OwnTech is always followed: its setups are the examples")
    _write_followed([n for n in _followed() if n.lower() != (login or "").lower()])
    return people()


# --- the gallery ------------------------------------------------------------------------------------------------

def _setup_yaml(owner, repo, branch):
    got = gh.api_get(f"/repos/{owner}/{repo}/contents/{SETUP_FILE}?ref={branch}")
    if not got or got.get("encoding") != "base64":
        return None
    try:
        data = yaml.safe_load(b64decode(got["content"]).decode("utf-8"))
    except (ValueError, yaml.YAMLError):
        return None
    return data if isinstance(data, dict) else None


def _card(owner, repo, branch, sha, private, invitation=None):
    data = _setup_yaml(owner, repo, branch)
    if data is None:
        return None
    commit = gh.api_get(f"/repos/{owner}/{repo}/commits/{sha}") or {}
    share = data.get("share") if isinstance(data.get("share"), dict) else {}
    return {"owner": owner, "repo": repo, "branch": branch, "name": str(data.get("name") or branch), "board": str(data.get("board") or ""),
            "what": str(share.get("what") or ""), "canvas": data.get("canvas") or {"nodes": [], "wires": []},
            "date": ((commit.get("commit") or {}).get("committer") or {}).get("date", ""), "private": private, "invitation": invitation}


def _cards_of_repo(owner, repo, private, invitation=None):
    branches = gh.api_get(f"/repos/{owner}/{repo}/branches") or []
    with ThreadPoolExecutor(max_workers=8) as pool:
        cards = pool.map(lambda b: _card(owner, repo, b["name"], b["commit"]["sha"], private, invitation), branches)
    return [c for c in cards if c]


def _shared_by(login):
    """A followed person's public setups: the branches of their fork of Core holding a setup (OwnTech: Core's)."""
    if login.lower() == OWNTECH.lower():
        return _cards_of_repo(OWNTECH, CORE, False)
    fork = gh.api_get(f"/repos/{login}/{CORE}")
    parent = ((fork or {}).get("parent") or {}).get("full_name", "")
    if not fork or not fork.get("fork") or parent.lower() != f"{OWNTECH}/{CORE}".lower():
        return []
    return _cards_of_repo(fork["owner"]["login"], fork["name"], False)


def _shared_with_me():
    """Private repositories others shared with the person: accepted ones, and invitations still waiting."""
    acct = gh.account()
    if not acct:
        return []
    me = acct["login"].lower()
    out = []
    for r in gh.api_get("/user/repos?affiliation=collaborator", need_account=True) or []:
        if r.get("private") and r["owner"]["login"].lower() != me:
            out.append((r["owner"]["login"], r["name"], None))
    cards = []
    for owner, name, _ in out:
        cards += _cards_of_repo(owner, name, True)
    # Before it is accepted, GitHub shows an invitation's repository but not its branches: the card is drawn from
    # the repository (its description is the "What is it?" Share wrote); opening it accepts the invitation.
    for inv in gh.api_get("/user/repository_invitations", need_account=True) or []:
        r = inv["repository"]
        cards.append({"owner": r["owner"]["login"], "repo": r["name"], "branch": "", "name": r["name"], "board": "",
                      "what": r.get("description") or "", "canvas": None, "date": inv.get("created_at", ""), "private": True,
                      "invitation": str(inv["id"])})
    return cards


def gallery():
    """{cards, people: [{login, fixed, shared}], unreachable: [login]}, newest first."""
    folks = people()
    unreachable = []

    def scan(login):
        try:
            return _shared_by(login)
        except SetupError:
            unreachable.append(login)
            return []

    with ThreadPoolExecutor(max_workers=4) as pool:
        per_person = list(pool.map(scan, [p["login"] for p in folks]))
    cards = [c for cs in per_person for c in cs]
    try:
        cards += _shared_with_me()
    except SetupError:
        unreachable.append("shared with you")
    cards.sort(key=lambda c: c["date"], reverse=True)
    for p in folks:
        p["shared"] = sum(1 for c in cards if c["owner"].lower() == p["login"].lower())
    return {"cards": cards, "people": folks, "unreachable": unreachable}


# --- opening a card -------------------------------------------------------------------------------------------

def open_card(owner, repo, branch, mirror, upstream=None, invitation=None, setups_dir=None):
    """Makes the person's copy of a shared setup: the Core mirror cloned, the author's branch fetched from their
    remote (named after them) and checked out. Returns {setup, branch, remote}."""
    if invitation:
        gh.api("PATCH", f"/user/repository_invitations/{invitation}", {})
    if not branch:      # an invitation's card: the newest setup of the repository, now readable
        cards = sorted(_cards_of_repo(owner, repo, True), key=lambda c: c["date"], reverse=True)
        if not cards:
            raise SetupError(f"{owner}/{repo} holds no OwnStudio setup yet")
        branch = cards[0]["branch"]
    data = _setup_yaml(owner, repo, branch)
    if data is None:
        raise SetupError(f"{owner}/{repo} has no OwnStudio setup on {branch}")
    base = os.path.join(setups_dir or os.path.join(_home(), "setups"), slug(str(data.get("name") or branch)))
    dest = base
    n = 2
    while os.path.exists(dest):
        dest = f"{base}-{n}"
        n += 1
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    try:
        lib.remote_git("clone", "--quiet", "--no-checkout", mirror, dest, timeout=300)
        if upstream:
            git(dest, "remote", "add", CORE_REMOTE, upstream)
        remote = slug(owner) or "author"
        if remote in (CORE_REMOTE, "origin"):
            remote = f"{remote}-{owner}"
        git(dest, "remote", "add", remote, f"https://github.com/{owner}/{repo}.git")
        lib.remote_git(*gh.git_auth_args(), "fetch", "--quiet", remote, f"refs/heads/{branch}:refs/remotes/{remote}/{branch}",
                       cwd=dest, timeout=300)
        git(dest, "checkout", "--quiet", "-B", branch, "--track", f"{remote}/{branch}")
    except Exception:
        import shutil
        shutil.rmtree(dest, ignore_errors=True)
        raise
    opened = {"owner": owner, "repo": repo, "branch": branch, "remote": remote}
    with open(os.path.join(dest, ".git", OPENED), "w", encoding="utf-8") as f:
        json.dump(opened, f, indent=1)
    return {"setup": dest, **opened}


def opened_from(repo):
    try:
        with open(os.path.join(repo, ".git", OPENED), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return None


def main(argv):
    """people | follow <login> | unfollow <login> | gallery | open <owner> <repo> <branch> <mirror> [upstream] [invitation]"""
    cmd, args = (argv[0] if argv else ""), argv[1:]
    try:
        if cmd == "people":
            out = {"people": people()}
        elif cmd == "follow":
            out = {"people": follow(args[0])}
        elif cmd == "unfollow":
            out = {"people": unfollow(args[0])}
        elif cmd == "gallery":
            out = gallery()
        elif cmd == "open":
            out = open_card(args[0], args[1], args[2], args[3], upstream=(args[4] if len(args) > 4 and args[4] else None),
                            invitation=(args[5] if len(args) > 5 and args[5] else None))
        else:
            raise SetupError(main.__doc__)
    except SetupError as e:
        out = {"error": str(e)}
    print(json.dumps(out))


if __name__ == "__main__":
    main(sys.argv[1:])
