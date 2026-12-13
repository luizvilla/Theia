"""Setup settings › Updates (slice 3b L2, Q328, Q332, Q346, Q350): OwnTech Core and the libraries.

New commits are looked for (``check``) when Setup settings opens, once a day and on Look for updates; they
are shown, never applied by themselves. **Update** brings Core in as one ``update`` dot when the setup changed
none of the files the update changes; otherwise the merge is tried on the side, in a separate worktree, on a
branch ``core-<sha7>`` that the timeline shows as a lane; a merge with conflicts changes nothing and waits as
"Conflicts in N files", **Resolve…** making the separate copy with the conflicts for the merge editor, **Abort**
always there. A library's Update moves its pin (one ``library`` dot).

What was found is kept in ``.git/ownstudio-updates.json`` (outside the setup's history).
"""

import datetime
import json
import os
import re
import shutil
import sys

from . import libraries as lib
from .setups import CORE_REMOTE, SetupError, commit_event, current_branch, git, is_dirty, slug

STATE_FILE = "ownstudio-updates.json"
CONFLICT_MARK = re.compile(r"^(<{7}|>{7}) ", re.M)
MAX_SUBJECTS = 10


def _state_path(repo):
    return os.path.join(git(repo, "rev-parse", "--absolute-git-dir").strip(), STATE_FILE)


def read_state(repo):
    try:
        with open(_state_path(repo), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def _write_state(repo, state):
    with open(_state_path(repo), "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1)


def _now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


# --- Core ---------------------------------------------------------------------------

def _core_branch(repo):
    """Core's default branch as the remote says (refs/remotes/core/HEAD), else main, else master."""
    head = git(repo, "symbolic-ref", "--quiet", f"refs/remotes/{CORE_REMOTE}/HEAD", check=False).strip()
    if head:
        return head.rsplit("/", 1)[-1]
    for b in ("main", "master"):
        if git(repo, "rev-parse", "--verify", "--quiet", f"refs/remotes/{CORE_REMOTE}/{b}", check=False).strip():
            return b
    return None


def fetch_core(repo):
    """Fetches OwnTech's Core into refs/remotes/core/*; False when there is no core remote."""
    if CORE_REMOTE not in git(repo, "remote").split():
        return False
    lib.remote_git("fetch", "--quiet", "--prune", CORE_REMOTE, cwd=repo, timeout=120)
    lib.remote_git("remote", "set-head", CORE_REMOTE, "--auto", cwd=repo, timeout=60)
    return True


def _subjects(repo, rng):
    out = git(repo, "log", "--format=%h %s", f"--max-count={MAX_SUBJECTS}", rng, check=False)
    return [l for l in out.splitlines() if l]


def core_news(repo):
    """{branch, head, new, commits} of Core's commits the setup does not have yet (after a fetch)."""
    branch = _core_branch(repo)
    if not branch:
        return {"branch": None, "head": None, "new": 0, "commits": []}
    ref = f"refs/remotes/{CORE_REMOTE}/{branch}"
    head = git(repo, "rev-parse", ref).strip()
    new = int(git(repo, "rev-list", "--count", f"HEAD..{ref}").strip() or 0)
    return {"branch": branch, "head": head, "new": new, "commits": _subjects(repo, f"HEAD..{ref}") if new else []}


# --- libraries ------------------------------------------------------------------------

def library_news(repo):
    """[{name, pin, branch, head, new, commits}] for each pinned library whose branch moved on."""
    out = []
    for e in lib.in_use(repo):
        if not (e.git and e.pin and e.branch):
            continue
        try:
            head, _ = lib.resolve(e.url, e.branch)
        except SetupError:
            continue
        if head == e.pin:
            continue
        commits, new = [], None
        try:
            path = lib.cached(e.url)
            new = int(lib.remote_git("rev-list", "--count", f"{e.pin}..{head}", cwd=path, timeout=30).strip() or 0)
            commits = [l for l in lib.remote_git("log", "--format=%h %s", f"--max-count={MAX_SUBJECTS}", f"{e.pin}..{head}",
                                                 cwd=path, timeout=30).splitlines() if l]
        except SetupError:
            pass
        out.append({"name": e.name, "pin": e.pin, "branch": e.branch, "head": head, "new": new, "commits": commits})
    return out


# --- the check ------------------------------------------------------------------------

def check(repo):
    """Looks for new commits of Core and of the libraries; applies nothing. Kept in .git/ownstudio-updates.json."""
    state = read_state(repo)
    problems = []
    try:
        fetched = fetch_core(repo)
    except SetupError as e:
        fetched, problems = None, [f"OwnTech Core could not be reached: {e}"]
    core = core_news(repo) if fetched is not False else None
    libs = library_news(repo)
    from . import colleagues
    colleague = colleagues.check(repo)        # L5: a colleague's new dots, for a setup opened from their share
    before = ((state.get("core") or {}).get("head"), sorted((l["name"], l["head"]) for l in state.get("libraries", [])),
              (state.get("colleague") or {}).get("head"))
    after = (core or {}).get("head"), sorted((l["name"], l["head"]) for l in libs), (colleague or {}).get("head")
    news = bool((core and core["new"]) or libs or (colleague and colleague["new"]))
    # Updates may have been marked seen while the fetch ran: read it again just before writing.
    seen_now = read_state(repo).get("seen", False)
    state.update(checked=_now(), core=core, libraries=libs, problems=problems, colleague=colleague,
                 seen=(seen_now and before == after and news) or not news)
    conflicts = state.get("conflicts")
    if conflicts and core and conflicts.get("head") != core["head"]:
        state.pop("conflicts")          # Core moved on: the next Update tries again
    _write_state(repo, state)
    return status(repo)


def status(repo):
    """What Settings › Updates shows, without fetching: the last check, conflicts waiting, a merge being resolved."""
    state = read_state(repo)
    core = state.get("core")
    if core and core.get("head"):
        # The setup may have taken the update since the check (an Update, a merge by hand).
        core = {**core, **core_news(repo)}
    libs = []
    pins = {e.name: e.pin for e in lib.in_use(repo)}
    for l in state.get("libraries", []):
        if pins.get(l["name"]) and pins[l["name"]] != l["head"]:
            libs.append(l)
    colleague = state.get("colleague")
    if colleague and colleague.get("head"):
        # Get them may have taken them since the check.
        from . import colleagues
        colleague = {**colleague, "new": colleagues.waiting(repo, colleague["head"])}
    news = bool((core and core.get("new")) or libs or (colleague and colleague.get("new")))
    return {"checked": state.get("checked"), "core": core, "libraries": libs, "problems": state.get("problems", []), "colleague": colleague,
            "conflicts": state.get("conflicts"), "resolving": state.get("resolving"), "news": news,
            "seen": state.get("seen", False) or not news, "side": state.get("side")}


def mark_seen(repo):
    state = read_state(repo)
    state["seen"] = True
    _write_state(repo, state)
    return status(repo)


# --- Update: Core -----------------------------------------------------------------------

def _changed(repo, a, b):
    return set(p for p in git(repo, "diff", "--name-only", a, b).splitlines() if p)


def _side_branch(repo, head):
    name = f"core-{head[:7]}"
    n = 1
    branch = name
    while git(repo, "rev-parse", "--verify", "--quiet", f"refs/heads/{branch}", check=False).strip():
        n += 1
        branch = f"{name}-{n}"
    return branch


def _merge_message(head, summary):
    return f"{summary}\n\nOwnStudio-Event: update\nOwnStudio-Core: {head}\n"


def _identity(repo):
    from .setups import _identity_env
    return _identity_env(repo)


def update_core(repo):
    """Q328, Q346: Core's new commits as one dot, or a lane "core-<sha7>" when the setup changed the same files,
    or nothing changed and "Conflicts in N files" waiting."""
    news = core_news(repo)
    if not news["new"]:
        raise SetupError("OwnTech Core has nothing new: Look for updates first")
    branch = current_branch(repo)
    if branch is None:
        raise SetupError("you are on an older dot: go back to the latest one first")
    if is_dirty(repo):
        commit_event(repo, "save", "unsaved work, kept before a Core update")
    ref = f"refs/remotes/{CORE_REMOTE}/{news['branch']}"
    head = news["head"]
    base = git(repo, "merge-base", "HEAD", ref).strip()
    overlap = sorted(_changed(repo, base, "HEAD") & _changed(repo, base, ref))
    summary = f"OwnTech Core: {news['new']} new commit{'s' if news['new'] != 1 else ''} ({head[:7]})"
    state = read_state(repo)
    if not overlap:
        git(repo, "merge", "--quiet", "--no-ff", "-m", _merge_message(head, summary), ref, env=_identity(repo))
        state.pop("conflicts", None)
        state.pop("side", None)
        _write_state(repo, state)
        return {"result": "updated", "commit": git(repo, "rev-parse", "HEAD").strip(), "branch": branch}
    side = _side_branch(repo, head)
    tmp = _worktree_path(repo, side, scratch=True)
    git(repo, "worktree", "add", "--quiet", "-b", side, tmp, "HEAD")
    try:
        out = git(tmp, "merge", "--no-ff", "-m", _merge_message(head, summary), ref, check=False, env=_identity(repo))
        unmerged = sorted(p for p in git(tmp, "diff", "--name-only", "--diff-filter=U").splitlines() if p)
        if unmerged or "CONFLICT" in out:
            git(tmp, "merge", "--abort", check=False)
            _drop_worktree(repo, tmp, side)
            state["conflicts"] = {"head": head, "files": unmerged, "branch": side}
            state.pop("side", None)
            _write_state(repo, state)
            return {"result": "conflicts", "files": unmerged}
    except SetupError:
        _drop_worktree(repo, tmp, side)
        raise
    git(repo, "worktree", "remove", "--force", tmp)
    state.pop("conflicts", None)
    state["side"] = {"head": head, "branch": side, "files": overlap}
    _write_state(repo, state)
    return {"result": "side", "branch": side, "files": overlap}


def _worktree_path(repo, branch, scratch=False):
    home = os.environ.get("OWNSTUDIO_HOME") or os.path.join(os.path.expanduser("~"), "OwnStudio")
    name = f"{slug(os.path.basename(os.path.abspath(repo)))}-{branch}"
    path = os.path.join(home, ".cache", "merges" if not scratch else "merge-tries", name)
    if os.path.exists(path):
        shutil.rmtree(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


def _drop_worktree(repo, path, branch):
    git(repo, "worktree", "remove", "--force", path, check=False)
    if os.path.exists(path):
        shutil.rmtree(path, ignore_errors=True)
    git(repo, "worktree", "prune", check=False)
    if branch:
        git(repo, "branch", "-D", branch, check=False)


def resolve(repo):
    """Resolve…: the merge on a separate copy, its conflicts left for the merge editor; returns {path, files}."""
    state = read_state(repo)
    if state.get("resolving"):
        return state["resolving"]
    conflicts = state.get("conflicts")
    if not conflicts:
        raise SetupError("there are no conflicts to resolve")
    news = core_news(repo)
    ref = f"refs/remotes/{CORE_REMOTE}/{news['branch']}"
    side = _side_branch(repo, conflicts["head"])
    path = _worktree_path(repo, side)
    git(repo, "worktree", "add", "--quiet", "-b", side, path, "HEAD")
    summary = f"OwnTech Core: {news['new']} new commits ({conflicts['head'][:7]}), conflicts resolved"
    git(path, "merge", "--no-ff", "--no-commit", conflicts["head"], check=False, env=_identity(repo))
    files = sorted(p for p in git(path, "diff", "--name-only", "--diff-filter=U").splitlines() if p)
    # The three versions of each file, for the three-way merge editor: the common base, yours, OwnTech's.
    stages_root = path + "-versions"
    shutil.rmtree(stages_root, ignore_errors=True)
    stages = {}
    for f in files:
        stages[f] = {}
        for n, name in ((1, "base"), (2, "mine"), (3, "core")):
            target = os.path.join(stages_root, name, f)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "w", encoding="utf-8") as fh:
                fh.write(git(path, "show", f":{n}:{f}", check=False))
            stages[f][name] = target
    state["resolving"] = {"path": path, "branch": side, "files": files, "head": conflicts["head"], "summary": summary,
                          "ref": ref, "versions": stages}
    _write_state(repo, state)
    return state["resolving"]


def finish(repo):
    """Finish the merge: every conflict resolved and saved; the merge is committed on the side lane."""
    state = read_state(repo)
    r = state.get("resolving")
    if not r:
        raise SetupError("no merge is being resolved")
    left = []
    for f in r["files"]:
        try:
            with open(os.path.join(r["path"], f), encoding="utf-8", errors="replace") as fh:
                if CONFLICT_MARK.search(fh.read()):
                    left.append(f)
        except FileNotFoundError:
            pass
    if left:
        raise SetupError(f"still to resolve: {', '.join(left)}")
    git(r["path"], "add", "--all")
    git(r["path"], "commit", "--quiet", "--no-verify", "-m", _merge_message(r["head"], r["summary"]), env=_identity(repo))
    commit = git(r["path"], "rev-parse", "HEAD").strip()
    git(repo, "worktree", "remove", "--force", r["path"])
    git(repo, "worktree", "prune", check=False)
    shutil.rmtree(r["path"] + "-versions", ignore_errors=True)
    state.pop("resolving")
    state.pop("conflicts", None)
    state["side"] = {"head": r["head"], "branch": r["branch"], "files": r["files"]}
    _write_state(repo, state)
    return {"result": "side", "branch": r["branch"], "commit": commit}


def abort(repo):
    """Abort: the separate copy and its branch go; the setup is as it was."""
    state = read_state(repo)
    r = state.pop("resolving", None)
    if r:
        git(r["path"], "merge", "--abort", check=False)
        _drop_worktree(repo, r["path"], r["branch"])
        shutil.rmtree(r["path"] + "-versions", ignore_errors=True)
    _write_state(repo, state)
    return status(repo)


# --- Update: libraries -----------------------------------------------------------------------

def update_libraries(repo, names=None):
    """Q332: each library with newer commits moves its pin to its branch's commit now; one dot for the Update."""
    news = {l["name"]: l for l in status(repo)["libraries"] if names is None or l["name"] in names}
    if not news:
        raise SetupError("no library has an update: Look for updates first")
    if current_branch(repo) is None:
        raise SetupError("you are on an older dot: go back to the latest one first")
    if is_dirty(repo):
        commit_event(repo, "save", "unsaved work, kept before a library update")
    entries = lib._materialise(repo)
    moved = []
    for e in entries:
        n = news.get(e.name)
        if n and e.pin == n["pin"]:
            e.ref = n["head"]
            moved.append(f"{e.name} {n['pin'][:7]} → {n['head'][:7]}")
    if not moved:
        raise SetupError("the libraries changed since the check: Look for updates again")
    lib.write_entries(repo, entries)
    names_moved = [m.split(" ")[0] for m in moved]
    dot = commit_event(repo, "library", f"library update: {', '.join(names_moved)}",
                       {"OwnStudio-Library": ", ".join(moved)})
    return {"commit": dot.commit, "moved": moved}


def main(argv):
    """python -m ownstudio_lab.updates <command> <setup> ; prints JSON.

    status <setup>          what Settings › Updates shows (no fetch)
    check <setup>           look for updates (fetch Core, ask each library's branch)
    seen <setup>            the gear's dot goes
    core <setup>            Update Core
    libraries <setup> [name ...]   Update the libraries (all with an update when none named)
    resolve <setup>         the separate copy with the conflicts
    finish <setup>          commit the resolved merge on its lane
    abort <setup>           drop the separate copy
    """
    if len(argv) < 3:
        print(main.__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    try:
        out = {"status": lambda: status(args[0]), "check": lambda: check(args[0]), "seen": lambda: mark_seen(args[0]),
               "core": lambda: update_core(args[0]), "libraries": lambda: update_libraries(args[0], args[1:] or None),
               "resolve": lambda: resolve(args[0]), "finish": lambda: finish(args[0]), "abort": lambda: abort(args[0])}[cmd]()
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
