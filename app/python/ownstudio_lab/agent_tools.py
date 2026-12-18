# SPDX-License-Identifier: LGPL-2.1
"""OwnStudio's tools for the person's coding agents (plan K3, Q363, Q366, ADR 0031 amended 2026-12-16).

The agents run these as shell commands in the setup folder (OwnStudio writes them on the PATH it gives the
agents: ``ownstudio-build``, ``ownstudio-record``, ``ownstudio-point``, ``ownstudio-flash``, ``ownstudio-run``,
``ownstudio-timing``).
A tool that needs the window asks it through a **request file** in the setup, ``ownstudio/.requests/<id>.json``:
the open OwnStudio window takes it (deletes it), acts, and writes ``<id>.answer.json``. Files, because every
agent sandbox lets an agent write in its working folder and none lets it reach a local port.

Flash and run are answered by the window: refused unless an AI takeover is active there (K5). The power token
never leaves OwnStudio; nothing here can switch the converter on. The Timing check (T8) needs no power: the window
runs it as the person's Board › Timing check, and answers with its verdict lines, the step and the report.

    python -m ownstudio_lab.agent_tools build
    python -m ownstudio_lab.agent_tools record [--target board|simulator] [--list]
    python -m ownstudio_lab.agent_tools point <name> <sentence> [<second line>]
    python -m ownstudio_lab.agent_tools names
    python -m ownstudio_lab.agent_tools build | flash | run [--reason "<why>"]
    python -m ownstudio_lab.agent_tools timing
    python -m ownstudio_lab.agent_tools takeover "<objective>" | --end "<result>"

K5 (#137): during an AI takeover each build, flash and run takes the agent's reason, shown on its timeline dot.
``takeover`` proposes the objective agreed in takeover grilling (the window shows the person its dialog), or ends it.
"""
from __future__ import annotations

import json
import os
import pathlib
import secrets
import sys
import time

REQUESTS = "ownstudio/.requests"
TAKEN_WITHIN_S = 6.0                 # the window takes a request at once; otherwise it is not open on this setup
ANSWER_WITHIN_S = {"build": 15 * 60, "flash": 15 * 60, "run": 30 * 60, "timing": 15 * 60, "takeover": 10 * 60}
DEFAULT_ANSWER_S = 30.0
NOT_OPEN = "OwnStudio is not open on this setup: ask the person to open it, then try again."


class ToolError(Exception):
    def __init__(self, text, code=1):
        super().__init__(text)
        self.code = code


def setup_root(start=None):
    """The setup folder holding ``start`` (the current folder by default): where ownstudio/setup.yaml is."""
    here = pathlib.Path(start or os.getcwd()).resolve()
    for folder in (here, *here.parents):
        if (folder / "ownstudio" / "setup.yaml").is_file():
            return folder
    raise ToolError("Not in an OwnStudio setup: run this in the setup's folder.", 2)


def ask(root, tool, args=(), taken_within=TAKEN_WITHIN_S, answer_within=None, poll=0.1):
    """Ask the window; returns its answer {ok, text, ...}. Raises ToolError when nobody takes the request."""
    folder = pathlib.Path(root) / REQUESTS
    folder.mkdir(parents=True, exist_ok=True)
    rid = f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}"
    request, answer = folder / f"{rid}.json", folder / f"{rid}.answer.json"
    part = folder / f"{rid}.json.part"
    part.write_text(json.dumps({"id": rid, "tool": tool, "args": list(args), "pid": os.getpid()}), encoding="utf-8")
    os.replace(part, request)            # the window never sees half a request
    deadline = time.monotonic() + taken_within
    while request.exists():
        if time.monotonic() > deadline:
            try:
                request.unlink()
            except FileNotFoundError:
                break                    # taken at the last moment
            raise ToolError(NOT_OPEN, 3)
        time.sleep(poll)
    deadline = time.monotonic() + (answer_within or ANSWER_WITHIN_S.get(tool, DEFAULT_ANSWER_S))
    while not answer.exists():
        if time.monotonic() > deadline:
            raise ToolError(f"OwnStudio took the request but did not answer in time ({tool}).", 3)
        time.sleep(poll)
    for attempt in range(20):           # an answer written in place by an older window may still be half there
        try:
            out = json.loads(answer.read_text(encoding="utf-8"))
            break
        except ValueError:
            if attempt == 19:
                raise ToolError(f"OwnStudio's answer could not be read ({tool}).", 3)
            time.sleep(poll)
    answer.unlink(missing_ok=True)
    return out


def records(root, target=None):
    """Every run record of the setup, newest first: (date, folder, record.json)."""
    out = []
    base = pathlib.Path(root) / "ownstudio" / "records"
    for path in base.glob("*/*/record.json") if base.is_dir() else []:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if target and data.get("target") != target:
            continue
        out.append((str(data.get("date", "")), path.parent, data))
    return sorted(out, key=lambda r: r[0], reverse=True)


def last_record(root, target=None, listing=False):
    found = records(root, target)
    if not found:
        raise ToolError("No run record yet" + (f" on the {target}" if target else "")
                        + ": ownstudio-simulate makes one; the board's are made when the person presses Run.", 1)
    rel = lambda p: os.path.relpath(p, root)
    if listing:
        return "\n".join(f"{d}  {data.get('target', '?'):9}  {data.get('verdict', '?'):5}  {rel(folder)}"
                         for d, folder, data in found[:10])
    date, folder, data = found[0]
    md = folder / "record.md"
    body = md.read_text(encoding="utf-8") if md.is_file() else json.dumps(data, indent=1)
    return f"{rel(folder)} ({data.get('target', '?')}, {date})\n\n{body.rstrip()}"


def main(argv):
    if len(argv) < 2 or argv[1] in ("-h", "--help"):
        print(__doc__, file=sys.stderr)
        return 2
    tool, args = argv[1], argv[2:]
    try:
        root = setup_root()
        if tool == "record":
            target = None
            if "--target" in args:
                i = args.index("--target")
                target = args[i + 1] if i + 1 < len(args) else None
                if target not in ("board", "simulator"):
                    raise ToolError("--target is board or simulator.", 2)
            print(last_record(root, target, "--list" in args))
            return 0
        if tool == "names" or (tool == "point" and args[:1] == ["--names"]):
            tool, args = "names", []
        elif tool == "point":
            if len(args) < 2 or len(args) > 3:
                raise ToolError('ownstudio-point <name> "<one sentence>" ["<second line>"]; ownstudio-point --names lists the names.', 2)
        elif tool == "takeover":
            if not (len(args) == 1 and args[0].strip() and args[0] != "--end") and not (len(args) == 2 and args[0] == "--end" and args[1].strip()):
                raise ToolError('ownstudio-takeover "<objective>" proposes the takeover; ownstudio-takeover --end "<result>" ends it.', 2)
        elif tool not in ("build", "flash", "run", "timing"):
            raise ToolError(f"No OwnStudio tool {tool!r}: build, record, point, flash, run, timing, takeover.", 2)
        elif tool == "timing" and args:
            raise ToolError("ownstudio-timing takes no arguments.", 2)
        elif args and not (len(args) == 2 and args[0] == "--reason" and args[1].strip()):
            raise ToolError(f'ownstudio-{tool} takes only --reason "<why>" (shown on its timeline dot during an AI takeover).', 2)
        answer = ask(root, tool, args)
        text = answer.get("text", "")
        print(text, file=sys.stdout if answer.get("ok") else sys.stderr)
        return 0 if answer.get("ok") else int(answer.get("code", 1))
    except ToolError as e:
        print(str(e), file=sys.stderr)
        return e.code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
