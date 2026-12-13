"""Setup settings › Sharing (slice 3b L3, Q330, Q333, Q334, Q337, Q338, frames 45, 57).

**Share** pushes the setup's branch, with its timeline, to the person's GitHub: Public is their fork of OwnTech's
Core (made if missing); Private is a private repository of their own with the same history, named after the
setup (not a fork: Core updates still come from the ``core`` remote; only a pull request to Core from it is lost).
"What is it?" is one line, filled from the last milestone, kept in ``ownstudio/setup.yaml`` (``share:``) and shown
on the gallery's card. Records never go: they are outside git. An edited library whose commit is on no remote is
offered to the person's fork of that library first (Q334). Private: **Invite…** by GitHub names.
"""

import json
import os
import re
import shutil
import sys

import yaml

from . import github as gh
from . import libraries as lib
from .setups import SETUP_FILE, SetupError, commit_event, current_branch, git, is_dirty, slug

REMOTE = "github"           # the person's own GitHub copy of the setup
CORE_REPO = ("owntech-foundation", "Core")
STATE_FILE = "ownstudio-share.json"


def _state_path(repo):
    return os.path.join(git(repo, "rev-parse", "--absolute-git-dir").strip(), STATE_FILE)


def _read_state(repo):
    try:
        with open(_state_path(repo), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def _write_state(repo, state):
    with open(_state_path(repo), "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1)


def _setup_yaml(repo):
    with open(os.path.join(repo, SETUP_FILE), encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def _write_setup_yaml(repo, data):
    with open(os.path.join(repo, SETUP_FILE), "w", encoding="utf-8") as f:
        yaml.safe_dump(data, f, sort_keys=False, allow_unicode=True)


def last_milestone(repo):
    """Q337: the name of the newest milestone on the branch, "What is it?"'s first words."""
    out = git(repo, "log", "--format=%s%x1f%(trailers:key=OwnStudio-Event,valueonly)", "-n", "500", check=False)
    for row in out.splitlines():
        subject, _, event = row.partition("\x1f")
        if event.strip() == "milestone":
            return subject.removeprefix("milestone: ").strip()
    return ""


def repo_name(repo):
    """The private repository's name: the setup's name."""
    return slug(_setup_yaml(repo).get("name") or os.path.basename(os.path.abspath(repo)))


def status(repo):
    """What Settings › Sharing shows, without asking GitHub."""
    share = _setup_yaml(repo).get("share") or {}
    state = _read_state(repo)
    who = gh.whoami()
    return {"signed_in": who["signed_in"], "login": who["login"], "branch": current_branch(repo),
            "visibility": share.get("visibility", "private"), "what": share.get("what") or last_milestone(repo),
            "what_from_milestone": not share.get("what"), "shared": state.get("shared"),
            "unpublished": unpublished_libraries(repo)}


# --- edited libraries (Q334) ---------------------------------------------------------------------

def _edited(repo):
    """lib_deps entries that point at a clone in libs/ (Edit this library, L6)."""
    out = []
    for e in lib.in_use(repo):
        m = re.match(r"^symlink://(.+)$", e.url)
        if m:
            out.append((e, os.path.join(repo, m.group(1))))
    return out


def unpublished_libraries(repo):
    """[{name, commit, origin}] of edited libraries whose commit no remote of their clone holds."""
    out = []
    for e, path in _edited(repo):
        if not os.path.isdir(os.path.join(path, ".git")):
            continue
        head = git(path, "rev-parse", "HEAD", check=False).strip()
        on_remote = git(path, "branch", "-r", "--contains", head, check=False).strip() if head else ""
        origin = git(path, "remote", "get-url", "origin", check=False).strip()
        if head and not on_remote:
            out.append({"name": e.name, "commit": head, "origin": origin})
    return out


def publish_library(repo, name):
    """Q334: the edited library's commit pushed to the person's fork of it; lib_deps returns to a pinned URL; one dot."""
    acct = gh.account()
    if not acct:
        raise SetupError("sign in to GitHub first")
    found = next(((e, p) for e, p in _edited(repo) if e.name == name), None)
    if not found:
        raise SetupError(f"{name} is not an edited library")
    e, path = found
    origin = git(path, "remote", "get-url", "origin").strip()
    m = re.match(r"^https://github\.com/([^/]+)/([^/]+?)(?:\.git)?$", origin)
    if not m:
        raise SetupError(f"{name} does not come from GitHub ({origin})")
    owner, rname = m.groups()
    fork = _ensure_fork(owner, rname, acct["login"])
    url = f"https://github.com/{acct['login']}/{fork['name']}.git"
    head = git(path, "rev-parse", "HEAD").strip()
    branch = f"ownstudio/{slug(current_branch(repo) or 'setup')}"
    if "mine" in git(path, "remote").split():
        git(path, "remote", "set-url", "mine", url)
    else:
        git(path, "remote", "add", "mine", url)
    lib.remote_git(*gh.git_auth_args(), "push", "--quiet", "mine", f"{head}:refs/heads/{branch}", cwd=path, timeout=120)
    lib.remote_git("fetch", "--quiet", "mine", cwd=path, timeout=60)
    entries = lib._materialise(repo)
    for x in entries:
        if x.name == name:
            x.url, x.ref, x.branch, x.git, x.origin, x.at = url, head, branch, True, None, None
    lib.write_entries(repo, entries)
    # What Propose to OwnTech… needs once the clone is gone (L6): the fork, the branch, the commit messages.
    state = lib.edit_state(repo)
    st = state.setdefault(name, {"origin": origin})
    base = st.get("base")
    subjects = git(path, "log", "--reverse", "--format=%s", f"{base}..{head}", check=False).split("\n") if base else []
    st.update(fork=url, branch=branch, head=head, subjects=[x for x in subjects if x.strip()], upstream=f"{owner}/{rname}")
    lib.write_edit_state(repo, state)
    rel = os.path.relpath(path, repo)
    shutil.rmtree(path)
    tracked = git(repo, "ls-files", "--", rel).strip()
    if tracked:
        git(repo, "rm", "-r", "--quiet", "--cached", "--", rel)
    dot = commit_event(repo, "library", f"library {name}: shared to your fork", {"OwnStudio-Library": f"{name} {head[:7]}"})
    return {"name": name, "url": url, "commit": head, "branch": branch, "dot": dot.commit}


def propose_library(repo, name, title=""):
    """Q343: Propose to OwnTech…: the library's commit on the person's fork (pushed first if no remote has it),
    then a pull request through GitHub's API, from that branch to the library's default branch. No dot: the setup
    does not change. The pull request's state is kept for the row's chip."""
    acct = gh.account()
    if not acct:
        raise SetupError("sign in to GitHub first")
    title = " ".join(str(title or "").split()) or lib.proposal_title(repo, name)
    if not title:
        raise SetupError("say in one line what the change does: it is the pull request's title")
    edited = next((e for e, _ in _edited(repo) if e.name == name), None)
    if edited is not None:
        publish_library(repo, name)
    st = lib.edit_state(repo).get(name) or {}
    if not st.get("fork") or not st.get("branch"):
        raise SetupError(f"{name} has no change of yours to propose: Edit this library first")
    if (st.get("proposal") or {}).get("state") == "open":
        raise SetupError(f"{name} is already proposed: pull request #{st['proposal']['number']}")
    owner, rname = st["upstream"].split("/")
    upstream = gh.api_get(f"/repos/{owner}/{rname}") or {}
    body = "Proposed from OwnStudio.\n\n" + "\n".join(f"- {x}" for x in st.get("subjects") or [])
    _, pr = gh.api("POST", f"/repos/{owner}/{rname}/pulls",
                   {"title": title, "head": f"{acct['login']}:{st['branch']}", "base": upstream.get("default_branch") or "main", "body": body})
    state = lib.edit_state(repo)
    state[name]["proposal"] = {"number": pr["number"], "url": pr["html_url"], "state": pr["state"], "merged": bool(pr.get("merged"))}
    lib.write_edit_state(repo, state)
    return state[name]["proposal"]


def proposals(repo):
    """Asks GitHub where each open pull request is now (the row's chip: open, merged, closed)."""
    state = lib.edit_state(repo)
    changed = False
    for name, st in state.items():
        p = st.get("proposal")
        if not p or p.get("state") != "open":
            continue
        owner, rname = st["upstream"].split("/")
        got = gh.api_get(f"/repos/{owner}/{rname}/pulls/{p['number']}")
        if got:
            new = {**p, "state": got["state"], "merged": bool(got.get("merged"))}
            if new != p:
                st["proposal"], changed = new, True
    if changed:
        lib.write_edit_state(repo, state)
    return {n: st["proposal"] for n, st in state.items() if st.get("proposal")}


# --- Share ------------------------------------------------------------------------------------

def _ensure_fork(owner, name, login):
    mine = gh.api_get(f"/repos/{login}/{name}", need_account=True)
    if mine:
        parent = (mine.get("parent") or {}).get("full_name", "")
        if not mine.get("fork") or parent.lower() != f"{owner}/{name}".lower():
            raise SetupError(f"{login}/{name} exists on GitHub and is not a fork of {owner}/{name}")
        return mine
    _, fork = gh.api("POST", f"/repos/{owner}/{name}/forks", {})
    return fork


def _ensure_private(name, login, what):
    mine = gh.api_get(f"/repos/{login}/{name}", need_account=True)
    if mine:
        if not mine.get("private"):
            raise SetupError(f"{login}/{name} exists on GitHub and is public: rename the setup, or choose Public")
        return mine
    _, made = gh.api("POST", "/user/repos", {"name": name, "private": True, "description": what or "An OwnStudio setup"})
    return made


def share(repo, visibility, what):
    """Pushes the branch and its timeline: Public to the person's fork of Core, Private to a private repository."""
    if visibility not in ("public", "private"):
        raise SetupError("Who can see it is public or private")
    acct = gh.account()
    if not acct:
        raise SetupError("sign in to GitHub first")
    branch = current_branch(repo)
    if branch is None:
        raise SetupError("you are on an older dot: go back to the latest one, or make a branch, first")
    what = " ".join(str(what or "").split())
    if not what:
        raise SetupError("say in one line what it is: it is shown on the card")
    if is_dirty(repo):
        commit_event(repo, "save", "unsaved work, kept before sharing")
    unpublished = unpublished_libraries(repo)
    if unpublished:
        names = ", ".join(u["name"] for u in unpublished)
        raise SetupError(f"your change to {names} is on no remote yet: push it to your fork of it first")
    data = _setup_yaml(repo)
    share_info = {"what": what, "visibility": visibility}
    if data.get("share") != share_info:
        data["share"] = share_info
        _write_setup_yaml(repo, data)
        commit_event(repo, "share", f"shared: {what}")
    login = acct["login"]
    if visibility == "public":
        target = _ensure_fork(*CORE_REPO, login)
    else:
        target = _ensure_private(repo_name(repo), login, what)
    url = f"https://github.com/{login}/{target['name']}.git"
    if REMOTE in git(repo, "remote").split():
        git(repo, "remote", "set-url", REMOTE, url)
    else:
        git(repo, "remote", "add", REMOTE, url)
    try:
        lib.remote_git(*gh.git_auth_args(), "push", "--quiet", REMOTE, f"refs/heads/{branch}:refs/heads/{branch}", cwd=repo, timeout=300)
    except SetupError as e:
        if "rejected" in str(e) or "non-fast-forward" in str(e) or "fetch first" in str(e):
            raise SetupError("GitHub has dots of this branch that are not here: get them first, or share as another branch")
        raise
    lib.remote_git("fetch", "--quiet", REMOTE, cwd=repo, timeout=120)
    shared = {"url": f"https://github.com/{login}/{target['name']}/tree/{branch}", "visibility": visibility, "repo": f"{login}/{target['name']}",
              "branch": branch, "commit": git(repo, "rev-parse", "HEAD").strip()}
    state = _read_state(repo)
    state["shared"] = shared
    _write_state(repo, state)
    return shared


def invite(repo, names):
    """Q338: Invite… by GitHub names, to the private repository the setup was shared to."""
    shared = _read_state(repo).get("shared")
    if not shared or shared.get("visibility") != "private":
        raise SetupError("share it as Private first: invitations are to its private repository")
    owner, name = shared["repo"].split("/")
    out = []
    for n in [x.strip().lstrip("@") for x in re.split(r"[,\s]+", " ".join(names)) if x.strip()]:
        if not re.match(r"^[A-Za-z0-9-]+$", n):
            raise SetupError(f"{n} is not a GitHub name")
        gh.api("PUT", f"/repos/{owner}/{name}/collaborators/{n}", {"permission": "pull"})
        out.append(n)
    return {"invited": invited(repo)}


def invited(repo):
    """The people invited to the private repository, and those who accepted."""
    shared = _read_state(repo).get("shared")
    if not shared or shared.get("visibility") != "private" or not gh.account():
        return []
    owner, name = shared["repo"].split("/")
    pending = gh.api_get(f"/repos/{owner}/{name}/invitations", need_account=True) or []
    joined = gh.api_get(f"/repos/{owner}/{name}/collaborators", need_account=True) or []
    out = [{"login": c["login"], "accepted": True} for c in joined if c["login"].lower() != owner.lower()]
    out += [{"login": i["invitee"]["login"], "accepted": False} for i in pending]
    return out


def main(argv):
    """python -m ownstudio_lab.sharing <command> <setup> ... ; prints JSON.

    status <setup>                      what Settings › Sharing shows (no network)
    share <setup> <public|private> <what is it>
    invite <setup> <name> [name ...]
    invited <setup>
    publish-library <setup> <name>      push an edited library to the person's fork of it
    propose <setup> <name> [title]      Propose to OwnTech…: a pull request from the fork
    proposals <setup>                   the pull requests' states now
    """
    if len(argv) < 3:
        print(main.__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    try:
        out = {"status": lambda: status(args[0]), "share": lambda: share(args[0], args[1], args[2]),
               "invite": lambda: invite(args[0], args[1:]), "invited": lambda: invited(args[0]),
               "publish-library": lambda: publish_library(args[0], args[1]),
               "propose": lambda: propose_library(args[0], args[1], " ".join(args[2:])), "proposals": lambda: proposals(args[0])}[cmd]()
    except KeyError:
        print(main.__doc__, file=sys.stderr)
        return 2
    except (SetupError, IndexError) as e:
        json.dump({"error": str(e)}, sys.stdout)
        print()
        return 1
    json.dump(out, sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
