"""A small fake of GitHub's API over the stand-in's bare repositories (slice 3b, Q347).

It answers the calls OwnStudio makes, no more: sign-in by device flow, the signed-in user, repositories (forks,
private ones, a person's own), collaborators and invitations, branches and their files, pull requests. The
repositories are bare git repositories under ``<root>/<owner>/<repo>.git`` (``standin.py``), so OwnStudio's git
reaches them through ``OWNSTUDIO_GITHUB_ROOT`` (git's insteadOf); what git cannot hold (private or public, forks,
collaborators, pull requests, tokens) is kept in ``<root>/github.json``.

A person approving the device code on github.com is ``POST /_fake/approve {"user_code", "login"}``; tests do it.

    python -m ownstudio_lab.fake_github serve <root> [port]     prints the address, then serves until stopped
"""

import json
import os
import re
import secrets
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import standin

STATE = "github.json"


class Fake:
    def __init__(self, root):
        self.root = root
        self.lock = threading.Lock()
        os.makedirs(root, exist_ok=True)

    # --- state ---
    def load(self):
        try:
            with open(os.path.join(self.root, STATE), encoding="utf-8") as f:
                return json.load(f)
        except (FileNotFoundError, ValueError):
            return {}

    def save(self, state):
        with open(os.path.join(self.root, STATE), "w", encoding="utf-8") as f:
            json.dump(state, f, indent=1)

    def meta(self, state, owner, name):
        key = f"{owner}/{name}".lower()
        return state.setdefault("repos", {}).get(key)

    def exists(self, owner, name):
        return os.path.isdir(standin.bare_path(self.root, owner, name))

    def repo_json(self, state, owner, name):
        m = self.meta(state, owner, name) or {}
        path = standin.bare_path(self.root, owner, name)
        head = subprocess.run(["git", "-C", path, "symbolic-ref", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
        out = {"name": name, "full_name": f"{owner}/{name}", "owner": {"login": owner}, "private": m.get("private", False),
               "fork": bool(m.get("parent")), "html_url": f"https://github.com/{owner}/{name}",
               "clone_url": f"https://github.com/{owner}/{name}.git", "default_branch": head or "main",
               "description": m.get("description", "")}
        if m.get("parent"):
            p_owner, p_name = m["parent"].split("/")
            out["parent"] = {"full_name": m["parent"], "owner": {"login": p_owner}, "name": p_name}
        return out

    def can_see(self, state, login, owner, name):
        m = self.meta(state, owner, name) or {}
        if not m.get("private"):
            return True
        return login is not None and (login.lower() == owner.lower() or login.lower() in [c.lower() for c in m.get("collaborators", [])])

    def branches(self, owner, name):
        path = standin.bare_path(self.root, owner, name)
        out = subprocess.run(["git", "-C", path, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"],
                             capture_output=True, text=True).stdout
        return [{"name": l.split(" ")[0], "commit": {"sha": l.split(" ")[1]}} for l in out.splitlines() if l]

    def file(self, owner, name, ref, path):
        out = subprocess.run(["git", "-C", standin.bare_path(self.root, owner, name), "show", f"{ref}:{path}"],
                             capture_output=True, text=True)
        return out.stdout if out.returncode == 0 else None


class Handler(BaseHTTPRequestHandler):
    fake: Fake = None

    def log_message(self, *args):
        pass

    def reply(self, code, body=None):
        data = json.dumps(body if body is not None else {}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n).decode() if n else ""
        if not raw:
            return {}
        if "json" in (self.headers.get("Content-Type") or "") or raw.startswith("{"):
            return json.loads(raw)
        return {k: v[0] for k, v in parse_qs(raw).items()}

    def login(self, state):
        auth = self.headers.get("Authorization") or ""
        m = re.match(r"^(?:token|Bearer)\s+(\S+)$", auth)
        return state.get("tokens", {}).get(m.group(1)) if m else None

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def do_PATCH(self):
        self.route("PATCH")

    def route(self, method):
        f = self.fake
        url = urlparse(self.path)
        path = url.path.rstrip("/")
        with f.lock:
            state = f.load()
            body = self.body() if method in ("POST", "PUT", "PATCH") else {}
            me = self.login(state)
            out = self.answer(method, path, parse_qs(url.query), body, state, me)
            f.save(state)
        self.reply(*out)

    def answer(self, method, path, query, body, state, me):
        f = self.fake
        # --- device flow ---
        if method == "POST" and path == "/login/device/code":
            code = {"device_code": secrets.token_hex(16), "user_code": f"{secrets.randbelow(10000):04d}-{secrets.randbelow(10000):04d}",
                    "verification_uri": "https://github.com/login/device", "expires_in": 900, "interval": 1}
            state.setdefault("devices", {})[code["device_code"]] = {"user_code": code["user_code"], "login": None,
                                                                    "scope": body.get("scope", "")}
            return 200, code
        if method == "POST" and path == "/login/oauth/access_token":
            d = state.get("devices", {}).get(body.get("device_code"))
            if not d:
                return 200, {"error": "expired_token"}
            if not d["login"]:
                return 200, {"error": "authorization_pending"}
            token = "gho_" + secrets.token_hex(12)
            state.setdefault("tokens", {})[token] = d["login"]
            del state["devices"][body["device_code"]]
            return 200, {"access_token": token, "token_type": "bearer", "scope": d["scope"]}
        if method == "POST" and path == "/_fake/approve":
            for d in state.get("devices", {}).values():
                if d["user_code"] == body.get("user_code"):
                    d["login"] = body["login"]
                    return 200, {"approved": True}
            return 404, {"message": "no such code"}
        # --- the API ---
        if path == "/user" and method == "GET":
            return (200, {"login": me}) if me else (401, {"message": "Requires authentication"})
        m = re.match(r"^/repos/([^/]+)/([^/]+)$", path)
        if m and method == "GET":
            owner, name = m.groups()
            if not f.exists(owner, name) or not f.can_see(state, me, owner, name):
                return 404, {"message": "Not Found"}
            return 200, f.repo_json(state, owner, name)
        m = re.match(r"^/repos/([^/]+)/([^/]+)/forks$", path)
        if m and method == "POST":
            if not me:
                return 401, {"message": "Requires authentication"}
            owner, name = m.groups()
            if not f.exists(owner, name):
                return 404, {"message": "Not Found"}
            if not f.exists(me, name):
                dest = standin.bare_path(f.root, me, name)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                subprocess.run(["git", "clone", "--quiet", "--bare", standin.bare_path(f.root, owner, name), dest], check=True,
                               capture_output=True)
                state.setdefault("repos", {})[f"{me}/{name}".lower()] = {"parent": f"{owner}/{name}"}
            return 202, f.repo_json(state, me, name)
        if path == "/user/repos" and method == "POST":
            if not me:
                return 401, {"message": "Requires authentication"}
            name = body["name"]
            if f.exists(me, name):
                return 422, {"message": "name already exists on this account"}
            dest = standin.bare_path(f.root, me, name)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            subprocess.run(["git", "init", "--quiet", "--bare", "-b", "main", dest], check=True, capture_output=True)
            state.setdefault("repos", {})[f"{me}/{name}".lower()] = {"private": bool(body.get("private")),
                                                                    "description": body.get("description", "")}
            return 201, f.repo_json(state, me, name)
        m = re.match(r"^/repos/([^/]+)/([^/]+)/collaborators/([^/]+)$", path)
        if m and method == "PUT":
            owner, name, user = m.groups()
            if not me or me.lower() != owner.lower():
                return 403, {"message": "Must have admin rights"}
            meta = state.setdefault("repos", {}).setdefault(f"{owner}/{name}".lower(), {})
            meta.setdefault("invited", [])
            if user not in meta["invited"] and user not in meta.get("collaborators", []):
                meta["invited"].append(user)
            return 201, {"invitee": {"login": user}}
        m = re.match(r"^/repos/([^/]+)/([^/]+)/(collaborators|invitations)$", path)
        if m and method == "GET":
            owner, name, kind = m.groups()
            meta = f.meta(state, owner, name) or {}
            if kind == "collaborators":
                return 200, [{"login": owner}] + [{"login": u} for u in meta.get("collaborators", [])]
            return 200, [{"id": i, "invitee": {"login": u}} for i, u in enumerate(meta.get("invited", []))]
        if path == "/user/repository_invitations" and method == "GET":
            if not me:
                return 401, {"message": "Requires authentication"}
            out = []
            for key, meta in state.get("repos", {}).items():
                for u in meta.get("invited", []):
                    if u.lower() == me.lower():
                        owner, name = key.split("/")
                        out.append({"id": f"{key}:{u}", "inviter": {"login": owner}, "repository": f.repo_json(state, owner, name)})
            return 200, out
        m = re.match(r"^/user/repository_invitations/(.+)$", path)
        if m and method == "PATCH":
            key, user = m.group(1).rsplit(":", 1)
            meta = state.get("repos", {}).get(key)
            if not meta or not me or user.lower() != me.lower() or user not in meta.get("invited", []):
                return 404, {"message": "Not Found"}
            meta["invited"].remove(user)
            meta.setdefault("collaborators", []).append(user)
            return 204, {}
        m = re.match(r"^/users/([^/]+)$", path)
        if m and method == "GET":
            user = m.group(1)
            known = {o.lower() for o in os.listdir(f.root) if os.path.isdir(os.path.join(f.root, o))} | {u.lower() for u in state.get("tokens", {}).values()}
            return (200, {"login": user}) if user.lower() in known else (404, {"message": "Not Found"})
        m = re.match(r"^/repos/([^/]+)/([^/]+)/commits/([0-9a-f]{7,40})$", path)
        if m and method == "GET":
            owner, name, sha = m.groups()
            if not f.exists(owner, name) or not f.can_see(state, me, owner, name):
                return 404, {"message": "Not Found"}
            out = subprocess.run(["git", "-C", standin.bare_path(f.root, owner, name), "show", "-s", "--format=%cI%x00%an%x00%s", sha],
                                 capture_output=True, text=True)
            if out.returncode != 0:
                return 404, {"message": "Not Found"}
            date, author, subject = out.stdout.strip().split("\0")
            return 200, {"sha": sha, "commit": {"committer": {"date": date}, "author": {"name": author, "date": date}, "message": subject}}
        m = re.match(r"^/users/([^/]+)/repos$", path)
        if m and method == "GET":
            owner = m.group(1)
            base = os.path.join(f.root, owner)
            names = sorted(n[:-4] for n in os.listdir(base) if n.endswith(".git")) if os.path.isdir(base) else []
            return 200, [f.repo_json(state, owner, n) for n in names if f.can_see(state, me, owner, n)
                         and not (f.meta(state, owner, n) or {}).get("private")]
        if path == "/user/repos" and method == "GET":
            if not me:
                return 401, {"message": "Requires authentication"}
            out = []
            for key, meta in state.get("repos", {}).items():
                owner, name = key.split("/")
                if f.exists(owner, name) and (owner == me.lower() or me.lower() in [c.lower() for c in meta.get("collaborators", [])]):
                    out.append(f.repo_json(state, owner, name))
            return 200, out
        m = re.match(r"^/repos/([^/]+)/([^/]+)/branches$", path)
        if m and method == "GET":
            owner, name = m.groups()
            if not f.exists(owner, name) or not f.can_see(state, me, owner, name):
                return 404, {"message": "Not Found"}
            return 200, f.branches(owner, name)
        m = re.match(r"^/repos/([^/]+)/([^/]+)/contents/(.+)$", path)
        if m and method == "GET":
            owner, name, file = m.groups()
            if not f.exists(owner, name) or not f.can_see(state, me, owner, name):
                return 404, {"message": "Not Found"}
            text = f.file(owner, name, (query.get("ref") or ["HEAD"])[0], file)
            if text is None:
                return 404, {"message": "Not Found"}
            import base64
            return 200, {"path": file, "encoding": "base64", "content": base64.b64encode(text.encode()).decode()}
        m = re.match(r"^/repos/([^/]+)/([^/]+)/pulls$", path)
        if m and method == "POST":
            owner, name = m.groups()
            if not me:
                return 401, {"message": "Requires authentication"}
            pulls = state.setdefault("pulls", [])
            number = len(pulls) + 1
            pr = {"number": number, "base_repo": f"{owner}/{name}", "title": body.get("title", ""), "body": body.get("body", ""),
                  "head": body.get("head"), "base": body.get("base"), "state": "open", "user": me}
            pulls.append(pr)
            return 201, self.pull_json(pr)
        m = re.match(r"^/repos/([^/]+)/([^/]+)/pulls/(\d+)$", path)
        if m and method in ("GET", "PATCH"):
            owner, name, number = m.groups()
            pr = next((p for p in state.get("pulls", []) if p["number"] == int(number) and p["base_repo"].lower() == f"{owner}/{name}".lower()), None)
            if not pr:
                return 404, {"message": "Not Found"}
            if method == "PATCH":       # the fake's maintainers close or merge it
                pr["state"] = body.get("state", pr["state"])
                pr["merged"] = bool(body.get("merged", pr.get("merged")))
            return 200, self.pull_json(pr)
        return 404, {"message": f"the fake GitHub has no {method} {path}"}

    @staticmethod
    def pull_json(pr):
        owner, name = pr["base_repo"].split("/")
        return {"number": pr["number"], "title": pr["title"], "body": pr["body"], "state": pr["state"], "merged": pr.get("merged", False),
                "html_url": f"https://github.com/{owner}/{name}/pull/{pr['number']}", "head": {"label": pr["head"]},
                "base": {"ref": pr["base"]}, "user": {"login": pr["user"]}}


def serve(root, port=0):
    """Starts the fake in a thread; returns (server, base_url)."""
    handler = type("BoundHandler", (Handler,), {"fake": Fake(root)})
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


def main(argv):
    if len(argv) >= 3 and argv[1] == "serve":
        server, url = serve(argv[2], int(argv[3]) if len(argv) > 3 else 0)
        print(url, flush=True)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            server.shutdown()
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
