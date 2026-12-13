# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b L5: Get them, a colleague's new dots (Q335, Q340–Q342; frames 48–55).

A setup opened from someone's share (L4) has them as a remote. **check** fetches their branch into a ref of its
own (``refs/ownstudio/incoming/…``), never into the person's work, and says how many new dots wait: the line in
Settings › Updates. **Get them** takes them; it never merges into the person's line (SPEC §13):

1. nothing of the person's since: a fast-forward, the person moves to the colleague's last dot (Q342), and
   Back to where I was is the dot they were on;
2. dots of their own meanwhile: the colleague's dots go on their lane (``by-<login>/<branch>``), the person stays;
3. shared again: that lane grows;
4. unsaved changes: kept first as a dot, then as 2;
5. history rewritten: the new dots go on the lane from the last dot both still have; the ones got before stay on
   ``by-<login>-before/<branch>``, greyed, until hidden;
6. cannot be reached: an error that says so; nothing changes.
"""
import json
import subprocess
import sys

from . import github as gh
from . import libraries as lib
from .setups import (SETUP_FILE, SetupError, colleague_lane, commit_event, current_branch, git, is_dirty, opened_from,
                     timeline)
import yaml

INCOMING = "refs/ownstudio/incoming"


def _incoming(src):
    return f"{INCOMING}/{src['remote']}/{src['branch']}"


def _got(src):
    return f"refs/remotes/{src['remote']}/{src['branch']}"


def _rev(repo, ref):
    return git(repo, "rev-parse", "--verify", "--quiet", ref, check=False).strip() or None


def _ancestor(repo, a, b):
    return subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", a, b], capture_output=True).returncode == 0


def _fetch(repo, src):
    try:
        # --refmap=: the remote's own ref (what Get them took) is not moved by git's opportunistic update.
        lib.remote_git(*gh.git_auth_args(), "fetch", "--quiet", "--no-tags", "--refmap=", src["remote"],
                       f"+refs/heads/{src['branch']}:{_incoming(src)}", cwd=repo, timeout=120)
    except SetupError as e:
        raise SetupError(f"{src['owner']}'s setup cannot be reached: deleted, made private, or no network") from e
    return _rev(repo, _incoming(src))


def _new_dots(repo, head, have):
    """The dots of ``head`` that ``have`` does not hold."""
    if have == head:
        return []
    fresh = set(git(repo, "rev-list", head, *(["--not", have] if have else [])).split())
    return [d for d in timeline(repo, head) if d.commit in fresh]


def _about(repo, head):
    try:
        data = yaml.safe_load(git(repo, "show", f"{head}:{SETUP_FILE}")) or {}
    except (SetupError, yaml.YAMLError):
        data = {}
    share = data.get("share") if isinstance(data.get("share"), dict) else {}
    return {"name": str(data.get("name") or ""), "what": str(share.get("what") or ""),
            "date": git(repo, "show", "-s", "--format=%cI", head).strip()}


def check(repo):
    """The Updates line (frame 48): None for a setup not opened from a share."""
    src = opened_from(repo)
    if not src:
        return None
    out = {"login": src["owner"], "branch": src["branch"], "remote": src["remote"]}
    try:
        head = _fetch(repo, src)
    except SetupError as e:
        return {**out, "unreachable": True, "problem": str(e), "new": 0}
    have = _rev(repo, _got(src))
    return {**out, **_about(repo, head), "unreachable": False, "head": head, "new": len(_new_dots(repo, head, have)),
            "rewritten": bool(have) and not _ancestor(repo, have, head)}


def waiting(repo, head):
    """How many of ``head``'s dots Get them has not taken yet (no network)."""
    src = opened_from(repo)
    if not src or not _rev(repo, head):
        return 0
    return len(_new_dots(repo, head, _rev(repo, _got(src))))


def get_them(repo):
    """Takes the colleague's new dots, case by case (frame 49). Returns what the toast says."""
    src = opened_from(repo)
    if not src:
        raise SetupError("this setup was not opened from someone's share")
    login = src["owner"]
    head = _fetch(repo, src)
    old = _rev(repo, _got(src))
    got = _new_dots(repo, head, old)
    rewritten = bool(old) and not _ancestor(repo, old, head)
    lane = colleague_lane(login, src["branch"])
    # A lane already drawn: its branch holds dots that are not on the person's line (case 1 leaves it merged).
    lane_rev = _rev(repo, f"refs/heads/{lane}")
    had_lane = lane_rev is not None and not _ancestor(repo, lane_rev, "HEAD")
    branch = current_branch(repo)
    if branch == lane:
        raise SetupError(f"you are on {login}'s lane: switch to your own branch, then Get them")
    kept = None
    if is_dirty(repo):
        kept = commit_event(repo, "save", f"unsaved work, kept before getting {login}'s dots").commit
    mine = _rev(repo, "HEAD")
    git(repo, "update-ref", _got(src), head)
    before = None
    if rewritten and not _ancestor(repo, old, mine):
        before = colleague_lane(login, src["branch"], before=True)
        git(repo, "branch", "--quiet", "-f", before, old)
    git(repo, "branch", "--quiet", "-f", lane, head)
    last = timeline(repo, head)[-1]
    result = {"login": login, "got": len(got), "last": {"commit": last.commit, "summary": last.summary, "event": last.event},
              "lane": lane, "before": before, "kept": kept, "moved": False, "back": None}
    if branch and not kept and _ancestor(repo, mine, head):
        git(repo, "merge", "--quiet", "--ff-only", head)
        return {**result, "case": 1, "moved": mine != head, "back": mine, "lane": None}
    if rewritten:
        base = git(repo, "merge-base", mine, head, check=False).strip()
        dot = next((d for d in timeline(repo, head) if d.commit == base), None)
        return {**result, "case": 5, "from": {"commit": base, "summary": dot.summary if dot else "", "date": dot.date if dot else ""}}
    if kept:
        return {**result, "case": 4}
    return {**result, "case": 3 if had_lane and old else 2}


def main(argv):
    """python -m ownstudio_lab.colleagues check|get <setup> ; prints JSON."""
    if len(argv) < 3:
        print(main.__doc__, file=sys.stderr)
        return 2
    cmd, repo = argv[1], argv[2]
    try:
        if cmd == "check":
            out = check(repo)
        elif cmd == "get":
            out = get_them(repo)
        else:
            print(main.__doc__, file=sys.stderr)
            return 2
    except SetupError as e:
        json.dump({"error": str(e)}, sys.stdout)
        print()
        return 1
    json.dump(out, sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
