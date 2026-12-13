"""Libraries of a setup, pinned to a commit in its ``src/app.ini`` (slice 3b L1, ADR 0038).

Core's ``platformio.ini`` offers OwnTech's libraries in its ``lib_deps`` list (the ones it
enables are *recommended*, a commented line is offered but off). An example's ``src/app.ini``
replaces that list (``extra_configs``), so OwnStudio writes the setup's own list there, each
git URL pinned to an exact commit (``…control_library.git#<sha>``), the branch it came from
kept beside it as a comment PlatformIO ignores (``; branch main``). Core's file is never written.

Every timeline dot carries ``app.ini`` and so the library commits. A build first drops a library
PlatformIO holds at another commit (``owntech/lib/<env>/<name>``), so the next build fetches the
pin: restoring an older dot rebuilds the same library code (:func:`sync`).

Fetching goes through plain git. ``OWNSTUDIO_GITHUB_ROOT`` points https://github.com/ at a folder
of bare repositories (``<root>/<owner>/<repo>.git``), the stand-in GitHub of the tests (Q347):
the URLs written stay the real ones.
"""

import concurrent.futures
import json
import os
import re
import subprocess
import sys
from dataclasses import asdict, dataclass, field

from .setups import SetupError, commit_event, git

APP_INI = os.path.join("src", "app.ini")
CORE_INI = "platformio.ini"
GITHUB = "https://github.com/"
GIT_TIMEOUT_S = 20
PIN_RE = re.compile(r"^[0-9a-f]{40}$")
HEADER_EXT = (".h", ".hpp", ".hh")
INCLUDE_RE = re.compile(r'^\s*#\s*include\s*[<"]([^>"]+)[>"]')
GITHUB_ADDRESS = re.compile(r"^(?:https://)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$")


@dataclass
class Entry:
    """One line of a ``lib_deps`` list."""
    name: str
    url: str            # without the #ref; for a registry entry, the spec as written
    ref: str | None     # what follows '#': a branch, a tag or a commit
    branch: str | None  # the "; branch x" comment OwnStudio writes beside a pin
    enabled: bool       # False for a commented line (Core's offered-but-off)
    git: bool           # a git URL (pinnable), not a PlatformIO registry name
    origin: str | None = None   # L6: an edited library (symlink://libs/<name>): where its clone came from
    at: str | None = None       # L6: the clone's commit the setup is pinned to ("; edited from <origin> at <sha>")

    @property
    def pin(self):
        return self.ref if self.ref and PIN_RE.match(self.ref) else None

    def line(self):
        spec = f"{self.url}#{self.ref}" if self.ref else self.url
        text = f"{self.name} = {spec}" if self.git or self.name != self.url else spec
        if self.branch:
            text += f"  ; branch {self.branch}"
        if self.origin:
            text += f"  ; edited from {self.origin} at {self.at}"
        return "    " + text

    @property
    def clone(self):
        """L6: the clone's path in the setup (libs/<name>) for an edited library, else None."""
        return self.url[len("symlink://"):] if self.url.startswith("symlink://") else None


@dataclass
class Library:
    """A row of Settings › Libraries."""
    name: str
    url: str
    line: str = ""            # from its library.json
    enabled: bool = False
    recommended: bool = False  # Core enables it
    offered: bool = False      # Core's platformio.ini lists it
    pin: str | None = None
    branch: str | None = None
    status: str = ""           # pinned | not pinned | recommended | off
    used_by: dict | None = None  # {"file", "line"} when the code includes it (Q351)
    web: str | None = None     # the library at its pin, on GitHub
    edited: dict | None = None   # L6: {"at", "origin", "unpublished", "dirty"} while edited in libs/<name>
    proposal: dict | None = None  # L6: {"number", "url", "state", "merged"} of its pull request (Q343)
    fork: str | None = None       # L6: the person's fork it is pinned to, after Share


# --- reading and writing lib_deps --------------------------------------------------

def _parse_spec(text):
    """'name = url#ref ; branch b' or 'url#ref' or a registry name, to an Entry (enabled)."""
    branch = origin = at = None
    m = re.search(r"\s;\s*edited from\s+(\S+)\s+at\s+([0-9a-f]{40})\s*$", text)
    if m:
        origin, at, text = m.group(1), m.group(2), text[:m.start()]
    m = re.search(r"\s;\s*branch\s+(\S+)\s*$", text)
    if m:
        branch, text = m.group(1), text[:m.start()]
    text = re.split(r"\s[;#]", text, maxsplit=1)[0].strip()
    name = None
    if "=" in text and not text.split("=", 1)[0].strip().startswith(("http", "git")):
        name, text = (s.strip() for s in text.split("=", 1))
    is_git = text.startswith(("http://", "https://", "git@", "git+", "file://", "ssh://"))
    ref = None
    if is_git and "#" in text:
        text, ref = text.split("#", 1)
    if is_git:
        text = text.rstrip("/")
    if not name:
        name = re.sub(r"\.git$", "", text.rstrip("/").split("/")[-1]) if is_git else text
    return Entry(name=name, url=text, ref=ref or None, branch=branch, enabled=True, git=is_git, origin=origin, at=at)


def _commented_entry(raw):
    """A commented-out lib_deps line at column 0 (';    name = https://…'), which configparser skips inside the list."""
    t = raw.strip()
    return t[:1] in (";", "#") and "://" in t and "=" in t


def _block(lines):
    """(start, end) of the lib_deps continuation lines in an ini's lines, start = the 'lib_deps=' line."""
    for i, raw in enumerate(lines):
        if re.match(r"^lib_deps\s*=", raw):
            j = i + 1
            while j < len(lines) and (lines[j][:1] in (" ", "\t") or not lines[j].strip() or _commented_entry(lines[j])):
                j += 1
            while j > i + 1 and not lines[j - 1].strip():
                j -= 1
            return i, j
    return None


def read_entries(path):
    """The lib_deps entries of an ini file, commented ones as enabled=False; None when it has no lib_deps."""
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().split("\n")
    except FileNotFoundError:
        return None
    span = _block(lines)
    if span is None:
        return None
    i, j = span
    out = []
    first = lines[i].split("=", 1)[1].strip()
    body = ([first] if first else []) + [l.strip() for l in lines[i + 1:j]]
    for text in body:
        if not text:
            continue
        enabled = True
        if text[0] in ";#":
            text, enabled = text.lstrip(";#").strip(), False
            if not text or ("=" not in text and "://" not in text):
                continue    # a plain comment, not an entry
        e = _parse_spec(text)
        e.enabled = enabled
        out.append(e)
    return out


def write_entries(repo, entries):
    """Writes the setup's list into src/app.ini (made, or the [env] section added, when missing)."""
    path = os.path.join(repo, APP_INI)
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().split("\n")
    except FileNotFoundError:
        lines = ["[env]", ""]
    block = ["lib_deps="] + [e.line() for e in entries if e.enabled]
    span = _block(lines)
    if span:
        lines[span[0]:span[1]] = block
    else:
        at = next((k + 1 for k, l in enumerate(lines) if l.strip() == "[env]"), None)
        if at is None:
            lines += ["", "[env]"]
            at = len(lines)
        lines[at:at] = block
    text = "\n".join(lines)
    if not text.endswith("\n"):
        text += "\n"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def offered(repo):
    """Core's list: what OwnTech offers, the enabled ones recommended."""
    return read_entries(os.path.join(repo, CORE_INI)) or []


def in_use(repo):
    """The setup's own list (src/app.ini), else Core's enabled entries, which the build then uses."""
    own = read_entries(os.path.join(repo, APP_INI))
    if own is not None:
        return [e for e in own if e.enabled]
    return [e for e in offered(repo) if e.enabled]


# --- git, with the stand-in GitHub --------------------------------------------------

def _git_env():
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    for k in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
        env.pop(k, None)
    return env


def _git_args():
    root = os.environ.get("OWNSTUDIO_GITHUB_ROOT")
    args = ["-c", "uploadpack.allowFilter=true"]
    if root:
        args += ["-c", f"url.{os.path.abspath(root)}/.insteadOf={GITHUB}"]
    return args


def remote_git(*args, cwd=None, timeout=GIT_TIMEOUT_S):
    try:
        out = subprocess.run(["git", *_git_args(), *args], cwd=cwd, capture_output=True, text=True,
                             env=_git_env(), timeout=timeout)
    except subprocess.TimeoutExpired:
        raise SetupError(f"git {args[0]}: no answer in {timeout} s")
    if out.returncode != 0:
        raise SetupError(f"git {args[0]}: {out.stderr.strip() or out.stdout.strip()}")
    return out.stdout


def resolve(url, ref=None):
    """(commit, branch) that ``url``'s ``ref`` points to now; the default branch when ref is None."""
    if ref and PIN_RE.match(ref):
        return ref, None
    if ref:
        out = remote_git("ls-remote", url, f"refs/heads/{ref}", f"refs/tags/{ref}", f"refs/tags/{ref}^{{}}")
        found = {}
        for row in out.splitlines():
            sha, name = row.split("\t")
            found[name] = sha
        sha = (found.get(f"refs/tags/{ref}^{{}}") or found.get(f"refs/tags/{ref}") or found.get(f"refs/heads/{ref}"))
        if not sha:
            raise SetupError(f"{url} has no branch or tag {ref}")
        return sha, ref
    out = remote_git("ls-remote", "--symref", url, "HEAD")
    branch, sha = None, None
    for row in out.splitlines():
        if row.startswith("ref: "):
            branch = row[5:].split("\t")[0].removeprefix("refs/heads/")
        elif row.endswith("\tHEAD"):
            sha = row.split("\t")[0]
    if not sha:
        raise SetupError(f"{url} is empty")
    return sha, branch


def cache_root():
    home = os.environ.get("OWNSTUDIO_HOME") or os.path.join(os.path.expanduser("~"), "OwnStudio")
    return os.path.join(home, ".cache", "libs")


def cached(url, cache=None, fetch=True):
    """A bare, blobless clone of the library in OwnStudio's cache (its library.json and headers read from it)."""
    cache = cache or cache_root()
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", re.sub(r"^https?://", "", url).removesuffix(".git"))
    path = os.path.join(cache, name + ".git")
    if not os.path.isdir(path):
        if not fetch:
            return None
        os.makedirs(cache, exist_ok=True)
        remote_git("clone", "--quiet", "--bare", "--filter=blob:none", url, path, timeout=120)
    elif fetch:
        try:
            remote_git("fetch", "--quiet", "--prune", "origin", "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*",
                       cwd=path, timeout=120)
        except SetupError:
            pass    # offline: what the cache has is still good for pins it holds
    return path


def _show(path, sha, file):
    try:
        return remote_git("show", f"{sha}:{file}", cwd=path, timeout=60)
    except SetupError:
        return None


# --- pins -----------------------------------------------------------------------

def pin_entries(entries):
    """Pins every git entry not pinned yet, in parallel; returns (pinned names, {name: why not})."""
    todo = [e for e in entries if e.git and e.enabled and not e.pin]
    unreached = {}

    def one(e):
        sha, branch = resolve(e.url, e.ref)
        return e, sha, branch

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(8, len(todo)))) as pool:
        futures = {pool.submit(one, e): e for e in todo}
        for fut in concurrent.futures.as_completed(futures):
            e = futures[fut]
            try:
                _, sha, branch = fut.result()
            except SetupError as err:
                unreached[e.name] = str(err)
                continue
            e.ref, e.branch = sha, branch or e.branch
    return [e.name for e in todo if e.name not in unreached], unreached


def pin_all(repo):
    """Q331: every library of the setup pinned to the commit its branch points to now, in src/app.ini.

    A setup whose app.ini has no lib_deps gets Core's enabled list, pinned. Writes the file and
    commits nothing (the caller's dot carries it). Libraries that cannot be reached stay unpinned.
    """
    entries = in_use(repo)
    if not entries:
        return {"pinned": [], "unreached": {}}
    pinned, unreached = pin_entries(entries)
    if pinned or read_entries(os.path.join(repo, APP_INI)) is None:
        write_entries(repo, entries)
    return {"pinned": sorted(pinned), "unreached": unreached}


# --- what the code includes (Q351) --------------------------------------------------------

def headers_of(repo, entry, cache=None, fetch=False):
    """Header file names the library holds at its pin: PlatformIO's clone first, else the cache."""
    names = set()
    dirs = [os.path.join(repo, entry.clone)] if entry.clone else _lib_dirs(repo, entry.name)
    for env_dir in dirs:
        for root, _dirs, files in os.walk(env_dir):
            if "/.git" in root:
                continue
            names.update(f for f in files if f.endswith(HEADER_EXT))
    if names or not entry.git:
        return names
    try:
        path = cached(entry.url, cache, fetch=fetch)
    except SetupError:
        return names
    if path and entry.pin:
        try:
            out = remote_git("ls-tree", "-r", "--name-only", entry.pin, cwd=path, timeout=30)
            names.update(os.path.basename(p) for p in out.splitlines() if p.endswith(HEADER_EXT))
        except SetupError:
            pass
    return names


def includes(repo):
    """{header basename: (file, line)} of every #include in the setup's src/, first use kept."""
    found = {}
    src = os.path.join(repo, "src")
    for root, _dirs, files in os.walk(src):
        for f in sorted(files):
            if not f.endswith((".cpp", ".c", ".h", ".hpp", ".cc")):
                continue
            path = os.path.join(root, f)
            try:
                with open(path, encoding="utf-8", errors="replace") as fh:
                    for n, text in enumerate(fh, 1):
                        m = INCLUDE_RE.match(text)
                        if m:
                            found.setdefault(os.path.basename(m.group(1)), (os.path.relpath(path, repo), n))
            except OSError:
                pass
    return found


def used_by(repo, entry, cache=None, fetch=False, code=None):
    code = includes(repo) if code is None else code
    hits = [code[h] for h in headers_of(repo, entry, cache, fetch) if h in code]
    if not hits:
        return None
    file, line = min(hits, key=lambda h: (h[0] != "src/main.cpp", h))
    return {"file": file, "line": line}


# --- PlatformIO's copies --------------------------------------------------------------

def _lib_dirs(repo, name):
    base = os.path.join(repo, "owntech", "lib")
    if not os.path.isdir(base):
        return []
    return [os.path.join(base, env, name) for env in sorted(os.listdir(base))
            if os.path.isdir(os.path.join(base, env, name))]


def built_commit(repo, name):
    """{env: commit} of the library PlatformIO holds in owntech/lib/<env>/<name>."""
    out = {}
    for d in _lib_dirs(repo, name):
        sha = git(d, "rev-parse", "HEAD", check=False).strip() if os.path.exists(os.path.join(d, ".git")) else ""
        out[os.path.basename(os.path.dirname(d))] = sha or None
    return out


def sync(repo):
    """Before a build: drops each PlatformIO copy that is not at the setup's pin, so the build fetches the pin.

    Returns the names dropped. A copy without git (a registry library) and an unpinned entry are left alone.
    """
    import shutil
    dropped = []
    for e in in_use(repo):
        if e.clone:
            # L6: PlatformIO's own copy goes (the build links the clone); a restored dot puts the clone back at
            # the commit that dot names, when the clone holds no unsaved change.
            for d in _lib_dirs(repo, e.name):
                if not os.path.islink(d):
                    shutil.rmtree(d)
                    dropped.append(e.name)
            path = os.path.join(repo, e.clone)
            if e.at and os.path.isdir(os.path.join(path, ".git")) and not git(path, "status", "--porcelain", check=False).strip() \
                    and git(path, "rev-parse", "HEAD", check=False).strip() != e.at:
                git(path, "checkout", "--quiet", e.at, check=False)
            continue
        if not e.pin:
            continue
        for d in _lib_dirs(repo, e.name):
            sha = git(d, "rev-parse", "HEAD", check=False).strip() if os.path.exists(os.path.join(d, ".git")) else None
            if sha is not None and sha != e.pin:
                shutil.rmtree(d)
                dropped.append(e.name)
    return sorted(set(dropped))


# --- Settings › Libraries -------------------------------------------------------------

def _library_json(repo, entry, cache, fetch):
    for d in ([os.path.join(repo, entry.clone)] if entry.clone else []) + _lib_dirs(repo, entry.name):
        p = os.path.join(d, "library.json")
        if os.path.isfile(p):
            try:
                with open(p, encoding="utf-8") as f:
                    return json.load(f)
            except (OSError, ValueError):
                pass
    if not entry.git:
        return {}
    try:
        path = cached(entry.url, cache, fetch=fetch)
    except SetupError:
        return {}
    if not path:
        return {}
    sha = entry.pin
    if not sha:
        try:
            sha = remote_git("rev-parse", entry.ref or "HEAD", cwd=path, timeout=10).strip()
        except SetupError:
            return {}
    text = _show(path, sha, "library.json")
    try:
        return json.loads(text) if text else {}
    except ValueError:
        return {}


def _web(entry):
    m = re.match(r"^https://github\.com/([^/]+)/([^/#]+?)(?:\.git)?$", entry.url)
    if not m:
        return None
    return f"https://github.com/{m.group(1)}/{m.group(2)}" + (f"/tree/{entry.pin}" if entry.pin else "")


def libraries(repo, cache=None, fetch=False):
    """The rows of Settings › Libraries: Core's offered ones, then the setup's own additions."""
    core = offered(repo)
    mine = {e.name: e for e in in_use(repo)}
    code = includes(repo)
    rows, seen = [], set()
    for e in core + [e for e in mine.values() if e.name not in {c.name for c in core}]:
        if e.name in seen:
            continue
        seen.add(e.name)
        use = mine.get(e.name)
        shown = use or e
        info = _library_json(repo, shown, cache, fetch)
        row = Library(name=e.name, url=shown.url, line=(info.get("description") or "").strip(),
                      enabled=use is not None, recommended=any(c.name == e.name and c.enabled for c in core),
                      offered=any(c.name == e.name for c in core),
                      pin=shown.pin if use else None, branch=shown.branch if use else None, web=_web(shown))
        if use:
            row.status = "pinned" if use.pin or not use.git else "not pinned"
            row.used_by = used_by(repo, use, cache, fetch, code)
            mine_state = edit_state(repo).get(e.name, {})
            if use.clone:
                path = os.path.join(repo, use.clone)
                head = git(path, "rev-parse", "HEAD", check=False).strip() if os.path.isdir(path) else ""
                on_remote = git(path, "branch", "-r", "--contains", use.at, check=False).strip() if head and use.at else ""
                row.status, row.pin, row.url = "edited", use.at, use.origin
                row.edited = {"at": use.at, "origin": use.origin, "unpublished": not on_remote,
                              "dirty": bool(head) and (head != use.at or bool(git(path, "status", "--porcelain", check=False).strip()))}
                row.web = _web(Entry(name=e.name, url=use.origin, ref=None, branch=None, enabled=True, git=True))
            elif mine_state.get("fork") and use.url == mine_state["fork"]:
                row.fork = use.url
            row.proposal = mine_state.get("proposal")
        else:
            row.status = "recommended" if row.recommended else "off"
        rows.append(row)
    return rows


def _materialise(repo):
    """The setup's own list, Core's enabled entries copied in (and pinned) when app.ini has none yet."""
    own = read_entries(os.path.join(repo, APP_INI))
    if own is None:
        own = [Entry(**{**asdict(e)}) for e in offered(repo) if e.enabled]
    return [e for e in own if e.enabled]


def set_enabled(repo, name, on):
    """Q351: a switch on or off is one dot; a library the code includes refuses to switch off, with its line."""
    entries = _materialise(repo)
    names = [e.name for e in entries]
    if on:
        if name in names:
            raise SetupError(f"{name} is already used")
        source = next((e for e in offered(repo) if e.name == name), None)
        if source is None:
            raise SetupError(f"{name} is not offered by Core: add it by its GitHub address")
        e = Entry(**asdict(source))
        e.enabled = True
        entries.append(e)
    else:
        e = next((e for e in entries if e.name == name), None)
        if e is None:
            raise SetupError(f"{name} is not used")
        use = used_by(repo, e, fetch=True)
        if use:
            raise SetupError(f"{use['file'].removeprefix('src/')} uses it, line {use['line']}")
        entries.remove(e)
    _, unreached = pin_entries(entries)
    write_entries(repo, entries)
    dot = commit_event(repo, "library", f"library {name}: {'on' if on else 'off'}", {"OwnStudio-Library": name})
    return {"commit": dot.commit, "unreached": unreached}


def add_library(repo, address):
    """Add a library by its GitHub address: pinned to its default branch's commit now, one dot."""
    m = GITHUB_ADDRESS.match(address.strip())
    if not m:
        raise SetupError("give the library's GitHub address, like https://github.com/owner/library")
    owner, repo_name = m.groups()
    url = f"{GITHUB}{owner}/{repo_name}.git"
    entries = _materialise(repo)
    if any(e.url.removesuffix(".git") == url.removesuffix(".git") for e in entries):
        raise SetupError(f"{repo_name} is already used")
    sha, branch = resolve(url)
    name = repo_name
    try:
        path = cached(url)
        info = json.loads(_show(path, sha, "library.json") or "{}")
        name = re.sub(r"[^A-Za-z0-9_.-]+", "_", info.get("name") or repo_name)
    except (SetupError, ValueError):
        pass
    if any(e.name == name for e in entries):
        raise SetupError(f"a library named {name} is already used")
    entries.append(Entry(name=name, url=url, ref=sha, branch=branch, enabled=True, git=True))
    write_entries(repo, entries)
    dot = commit_event(repo, "library", f"library {name}: added", {"OwnStudio-Library": name})
    return {"name": name, "commit": dot.commit, "pin": sha, "branch": branch}


# --- L6: Edit this library, Done editing, Propose to OwnTech… (Q334, Q343) ----------------------------------------

EDIT_STATE = "ownstudio-libraries.json"     # in .git: per library, where an edit came from and its pull request


def edit_state(repo):
    try:
        with open(os.path.join(repo, ".git", EDIT_STATE), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def write_edit_state(repo, state):
    with open(os.path.join(repo, ".git", EDIT_STATE), "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1)


def _exclude_libs(repo):
    """The clones in libs/ have their own history: the setup's git never takes them in."""
    path = os.path.join(repo, ".git", "info", "exclude")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = open(path, encoding="utf-8").read() if os.path.isfile(path) else ""
    if "/libs/" not in text.split("\n"):
        with open(path, "a", encoding="utf-8") as f:
            f.write(("" if not text or text.endswith("\n") else "\n") + "/libs/\n")


def _first_header(path):
    for root, dirs, files in sorted(os.walk(path)):
        dirs[:] = sorted(d for d in dirs if d != ".git")
        for f in sorted(files):
            if f.endswith((".h", ".hpp")):
                return os.path.join(root, f)
    return None


def edit_library(repo, name):
    """Clones the library into libs/<name> at its pin, on a branch ownstudio/<setup branch>; lib_deps points there; one dot."""
    from .setups import current_branch, slug
    entries = _materialise(repo)
    e = next((x for x in entries if x.name == name), None)
    if e is None:
        raise SetupError(f"{name} is not used: switch it on first")
    if e.clone:
        raise SetupError(f"{name} is already being edited, in {e.clone}")
    if not e.git:
        raise SetupError(f"{name} is not a git library: OwnStudio edits only those")
    if not e.pin:
        pin_entries([e])
        if not e.pin:
            raise SetupError(f"{name} cannot be reached: its code cannot be fetched now")
    rel = os.path.join("libs", name)
    path = os.path.join(repo, rel)
    if os.path.exists(path):
        raise SetupError(f"{rel} exists already")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    remote_git("clone", "--quiet", "--no-checkout", e.url, path, timeout=300)
    git(path, "checkout", "--quiet", "-B", f"ownstudio/{slug(current_branch(repo) or 'setup')}", e.pin)
    _exclude_libs(repo)
    origin, base = e.url, e.pin
    e.url, e.ref, e.branch, e.git, e.origin, e.at = f"symlink://{rel}", None, None, False, origin, base
    write_entries(repo, entries)
    state = edit_state(repo)
    state[name] = {"origin": origin, "base": base}
    write_edit_state(repo, state)
    dot = commit_event(repo, "library", f"library {name}: editing", {"OwnStudio-Library": f"{name} {base[:7]}"})
    header = _first_header(path)
    return {"path": path, "open": header, "commit": dot.commit}


def done_editing(repo, name, message=""):
    """Q334: commits the clone's changes (one line), pins the setup to the clone's commit; one dot."""
    from .setups import _identity_env
    entries = _materialise(repo)
    e = next((x for x in entries if x.name == name and x.clone), None)
    if e is None:
        raise SetupError(f"{name} is not being edited")
    path = os.path.join(repo, e.clone)
    if git(path, "status", "--porcelain").strip():
        message = " ".join(str(message or "").split())
        if not message:
            raise SetupError("say in one line what you changed: it is the library's commit message")
        git(path, "add", "-A")
        git(path, "commit", "--quiet", "-m", message, env=_identity_env(path))
    head = git(path, "rev-parse", "HEAD").strip()
    if head == e.at:
        raise SetupError(f"nothing changed in {name} since it was pinned")
    e.at = head
    write_entries(repo, entries)
    dot = commit_event(repo, "library", f"library {name}: edited, at {head[:7]}", {"OwnStudio-Library": f"{name} {head[:7]}"})
    return {"commit": head, "dot": dot.commit}


def proposal_title(repo, name):
    """Q343: the one line a pull request starts with, from the library's commit messages since the pin it was edited from."""
    st = edit_state(repo).get(name, {})
    subjects = st.get("subjects")
    if subjects is None:
        e = next((x for x in in_use(repo) if x.name == name and x.clone), None)
        if e is None or not st.get("base"):
            return ""
        subjects = git(os.path.join(repo, e.clone), "log", "--reverse", "--format=%s", f"{st['base']}..HEAD", check=False).split("\n")
    subjects = [x.strip() for x in subjects if x.strip()]
    line = "; ".join(subjects)
    return line if len(line) <= 72 else line[:71].rstrip() + "…"


def main(argv):
    """python -m ownstudio_lab.libraries <command> <setup> ... ; prints JSON.

    list <setup> [fetch]        the rows of Settings › Libraries
    pin <setup>                 pin every library not pinned yet (no dot)
    set <setup> <name> on|off   a switch, one dot
    add <setup> <address>       add a library by its GitHub address, one dot
    sync <setup>                before a build: drop PlatformIO copies not at their pin
    edit <setup> <name>         Edit this library: a clone in libs/<name>, one dot
    done <setup> <name> [line]  Done editing: the clone's commit pinned, one dot
    title <setup> <name>        the pull request's line, from the commit messages
    built <setup> <name>        the commit PlatformIO holds, per environment
    """
    if len(argv) < 3:
        print(main.__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    try:
        if cmd == "list":
            out = [asdict(r) for r in libraries(args[0], fetch=len(args) > 1 and args[1] == "fetch")]
        elif cmd == "pin":
            out = pin_all(args[0])
        elif cmd == "set":
            out = set_enabled(args[0], args[1], args[2] == "on")
        elif cmd == "add":
            out = add_library(args[0], args[1])
        elif cmd == "sync":
            out = {"dropped": sync(args[0])}
        elif cmd == "built":
            out = built_commit(args[0], args[1])
        elif cmd == "edit":
            out = edit_library(args[0], args[1])
        elif cmd == "done":
            out = done_editing(args[0], args[1], " ".join(args[2:]))
        elif cmd == "title":
            out = {"title": proposal_title(args[0], args[1])}
        else:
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
