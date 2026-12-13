"""GitHub for OwnStudio (slice 3b, Q329, Q348, Q349): sign-in by device flow, the API, pushing with the token.

Sign-in is asked only the first time something needs it (Share, Invite…, the gallery's private setups, People):
OwnStudio shows a short code, the browser opens github.com/login/device, the person types it and approves
"OwnStudio" (OwnTech's OAuth app, only its public Client ID). The token is kept in ``<home>/.auth/github.json``,
readable by its owner only. Pins, updates and Get them from public setups need no account.

Addresses, each overridable for the fake (``fake_github.py``): ``OWNSTUDIO_GITHUB_API`` (https://api.github.com),
``OWNSTUDIO_GITHUB_LOGIN`` (https://github.com), ``OWNSTUDIO_GITHUB_CLIENT_ID`` (OwnTech's app, #116).
"""

import base64
import json
import os
import sys
import urllib.error
import urllib.request

from .setups import SetupError

# OwnTech's OAuth app "OwnStudio" (Q348, checklist docs/design/github-oauth-app-checklist.md). Public, not a secret.
# Empty until owntech-foundation registers it (#116): real sign-in says so; the fake takes any.
CLIENT_ID = ""
SCOPE = "repo"
TIMEOUT_S = 20


def api_base():
    return os.environ.get("OWNSTUDIO_GITHUB_API", "https://api.github.com").rstrip("/")


def login_base():
    return os.environ.get("OWNSTUDIO_GITHUB_LOGIN", "https://github.com").rstrip("/")


def client_id():
    return os.environ.get("OWNSTUDIO_GITHUB_CLIENT_ID") or CLIENT_ID or ("fake" if "OWNSTUDIO_GITHUB_API" in os.environ else "")


def _auth_path():
    home = os.environ.get("OWNSTUDIO_HOME") or os.path.join(os.path.expanduser("~"), "OwnStudio")
    return os.path.join(home, ".auth", "github.json")


def account():
    """{login, token} of the person signed in, or None."""
    try:
        with open(_auth_path(), encoding="utf-8") as f:
            data = json.load(f)
        return data if data.get("token") and data.get("login") else None
    except (FileNotFoundError, ValueError):
        return None


def _save_account(login, token):
    path = _auth_path()
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"login": login, "token": token}, f)


def sign_out():
    try:
        os.remove(_auth_path())
    except FileNotFoundError:
        pass
    return {"signed_in": False}


def _request(url, method="GET", data=None, token=None, form=False):
    headers = {"Accept": "application/vnd.github+json" if not form else "application/json", "User-Agent": "OwnStudio"}
    body = None
    if data is not None:
        if form:
            from urllib.parse import urlencode
            body = urlencode(data).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"token {token}"
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw) if raw else {}
        except ValueError:
            return e.code, {"message": raw}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise SetupError(f"GitHub could not be reached: {getattr(e, 'reason', e)}")


def api(method, path, data=None, need_account=True, ok=(200, 201, 202, 204)):
    """Calls GitHub's API as the person signed in; raises SetupError on a refusal. Returns (status, body)."""
    acct = account()
    if need_account and not acct:
        raise SetupError("sign in to GitHub first")
    status, body = _request(api_base() + path, method, data, token=acct and acct["token"])
    if status == 401:
        raise SetupError("GitHub refused the sign-in: sign in again")
    if status not in ok:
        raise SetupError(f"GitHub: {body.get('message', status)}")
    return status, body


def api_get(path, need_account=False):
    """A GET that may be refused (404 → None)."""
    acct = account()
    if need_account and not acct:
        raise SetupError("sign in to GitHub first")
    status, body = _request(api_base() + path, token=acct and acct["token"])
    if status == 404:
        return None
    if status == 401:
        raise SetupError("GitHub refused the sign-in: sign in again")
    if status != 200:
        raise SetupError(f"GitHub: {body.get('message', status)}")
    return body


# --- sign-in by device flow --------------------------------------------------------------------

def start_sign_in():
    """Asks GitHub for a device code: {user_code, verification_uri, device_code, interval, expires_in}."""
    cid = client_id()
    if not cid:
        raise SetupError("OwnStudio's GitHub app is not registered yet (owntech-foundation, #116): sign-in is not possible")
    status, body = _request(login_base() + "/login/device/code", "POST", {"client_id": cid, "scope": SCOPE}, form=True)
    if status != 200 or "device_code" not in body:
        raise SetupError(f"GitHub did not start the sign-in: {body.get('error_description') or body.get('message') or status}")
    return {k: body[k] for k in ("user_code", "verification_uri", "device_code", "interval", "expires_in") if k in body}


def poll_sign_in(device_code):
    """One poll: {"state": "pending"|"slow_down"} or {"state": "signed_in", "login"}; an expired or refused code raises."""
    status, body = _request(login_base() + "/login/oauth/access_token", "POST",
                            {"client_id": client_id(), "device_code": device_code,
                             "grant_type": "urn:ietf:params:oauth:grant-type:device_code"}, form=True)
    err = body.get("error")
    if err in ("authorization_pending", "slow_down"):
        return {"state": "pending" if err == "authorization_pending" else "slow_down"}
    if err == "expired_token":
        raise SetupError("the code expired: sign in again")
    if err == "access_denied":
        raise SetupError("the sign-in was refused on GitHub")
    if err or "access_token" not in body:
        raise SetupError(f"GitHub: {body.get('error_description') or err or status}")
    token = body["access_token"]
    st, user = _request(api_base() + "/user", token=token)
    if st != 200:
        raise SetupError("GitHub did not say who signed in")
    _save_account(user["login"], token)
    return {"state": "signed_in", "login": user["login"]}


def whoami():
    acct = account()
    return {"signed_in": bool(acct), "login": acct and acct["login"]}


# --- git with the token ---------------------------------------------------------------------------

def git_auth_args():
    """git -c arguments that send the token to github.com over HTTPS (as actions/checkout does)."""
    acct = account()
    if not acct:
        return []
    basic = base64.b64encode(f"x-access-token:{acct['token']}".encode()).decode()
    return ["-c", f"http.https://github.com/.extraheader=AUTHORIZATION: basic {basic}"]


def main(argv):
    """python -m ownstudio_lab.github <command> ; prints JSON.

    whoami | start | poll <device code> | sign-out
    """
    import json as _json
    if len(argv) < 2:
        print(main.__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    try:
        out = {"whoami": whoami, "start": start_sign_in, "poll": lambda: poll_sign_in(args[0]), "sign-out": sign_out}[cmd]()
    except KeyError:
        print(main.__doc__, file=sys.stderr)
        return 2
    except (SetupError, IndexError) as e:
        _json.dump({"error": str(e)}, sys.stdout)
        print()
        return 1
    _json.dump(out, sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
