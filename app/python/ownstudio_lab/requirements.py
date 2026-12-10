# SPDX-License-Identifier: LGPL-2.1
"""A setup's requirements and their verdicts (slice 3a W7, frame 30, Q144, Q294).

A setup may carry ``ownstudio/requirements.yaml`` (Core2's vocabulary, ADR 0020). Each requirement
belongs to a block of the board's inside view and names the record cases that verify it:

    requirements:
      - id: REQ-RIPPLE
        title: Ripple < 1 %
        block: power              # an inside block (power, measurement, feeder, driver, controller), or port: LOW1
        below: 1                  # or above: (a limit judged here); without one the case's own verdict counts
        unit: "%"
        verified_by: [capture/CAPTURE.ripple]    # <record>/<case>: the record's name without -board or -simulator

The verdict is that of the latest record holding the case (its colour on the badge); the other target's latest
is given beside it. A verdict is stale (grey) when the setup changed after its record was made: anything but the
records, the reports and requirements.yaml, a live-bar probe excepted (probes only choose what is watched).

    python -m ownstudio_lab.requirements <setup folder>      prints the JSON the app reads
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys

import yaml

from ownstudio_lab.testing import case_verdict

FILE = "ownstudio/requirements.yaml"
BLOCKS = ("power", "measurement", "feeder", "driver", "controller")
PORT_BLOCK = {"HIGH": "power", "LOW1": "power", "LOW2": "power"}
TARGETS = ("board", "simulator")
# What changing does not make a record stale.
NOT_A_CHANGE = ("ownstudio/records/", "ownstudio/reports/", FILE)
# Worst first: a badge takes its requirements' worst state.
STATE_ORDER = ("fail", "none", "measured", "pass")


def _git(folder: pathlib.Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True)


def _records(folder: pathlib.Path) -> list[dict]:
    """Every record.json under ownstudio/records, with its folder and its name without the target."""
    out = []
    root = folder / "ownstudio/records"
    for path in sorted(root.glob("*/*/record.json")) if root.is_dir() else []:
        try:
            record = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        name = path.parent.name
        target = record.get("target", "")
        if name.endswith(f"-{target}"):
            name = name[: -len(target) - 1]
        out.append({**record, "_name": name, "_path": str(path.parent.relative_to(folder))})
    return out


def _without_probes(text: str | None):
    try:
        data = yaml.safe_load(text or "") or {}
    except yaml.YAMLError:
        return text
    if isinstance(data.get("canvas"), dict):
        data["canvas"] = {k: v for k, v in data["canvas"].items() if k != "probes"}
    return data


class _Staleness:
    """Whether the setup changed after a commit, asked once per commit."""

    def __init__(self, folder: pathlib.Path):
        self.folder, self.known = folder, {}

    def changed_since(self, commit: str | None) -> bool:
        if not commit or commit == "unknown":
            return False        # nothing to compare with: not greyed on a guess
        if commit not in self.known:
            self.known[commit] = self._changed(commit)
        return self.known[commit]

    def _changed(self, commit: str) -> bool:
        diff = _git(self.folder, "diff", "--name-only", commit, "--", ".")
        if diff.returncode != 0:
            return False        # a commit this setup does not have (a copied record): cannot tell
        untracked = _git(self.folder, "ls-files", "--others", "--exclude-standard", "--", ".").stdout.split()
        files = [f for f in diff.stdout.split() + untracked if not f.startswith(NOT_A_CHANGE)]
        for name in files:
            if name != "ownstudio/setup.yaml":
                return True
            before = _git(self.folder, "show", f"{commit}:ownstudio/setup.yaml").stdout
            now = (self.folder / name).read_text() if (self.folder / name).is_file() else ""
            if _without_probes(before) != _without_probes(now):
                return True
        return False


def _judge(requirement: dict, case: dict) -> str:
    """pass, fail, or measured (a value and nothing to judge it by)."""
    measured = case.get("measured")
    limited = "below" in requirement or "above" in requirement
    if limited and isinstance(measured, (int, float)) and not isinstance(measured, bool):
        ok = ("below" not in requirement or measured < float(requirement["below"])) and \
             ("above" not in requirement or measured > float(requirement["above"]))
        return "pass" if ok else "fail"
    verdict = case_verdict(case)
    return {"PASS": "pass", "FAIL": "fail"}.get(verdict, "measured")


def _result(requirement: dict, record: dict, case: dict, stale: _Staleness) -> dict:
    return {"state": _judge(requirement, case), "record": record["_name"], "target": record.get("target", ""),
            "date": record.get("date", ""), "case": case.get("id", ""), "measured": case.get("measured"),
            "unit": case.get("unit", ""), "path": record["_path"],
            "stale": stale.changed_since((record.get("mission") or {}).get("commit"))}


def _verify(requirement: dict, records: list[dict], stale: _Staleness) -> dict:
    """The requirement's state, its latest result (any target) and the other target's latest."""
    latest: dict[str, dict] = {}            # target: the newest result over every ref
    worst = None
    for ref in requirement.get("verified_by") or []:
        name, _, case_id = str(ref).partition("/")
        found: dict[str, tuple[dict, dict]] = {}
        for record in records:
            if record["_name"] != name:
                continue
            case = next((c for c in record.get("cases") or [] if c.get("id") == case_id), None)
            target = record.get("target", "")
            if case and (target not in found or record.get("date", "") > found[target][0].get("date", "")):
                found[target] = (record, case)
        if not found:
            worst = "none" if worst is None else min(worst, "none", key=STATE_ORDER.index)
            continue
        record, case = max(found.values(), key=lambda rc: rc[0].get("date", ""))
        result = _result(requirement, record, case, stale)
        worst = result["state"] if worst is None else min(worst, result["state"], key=STATE_ORDER.index)
        for target, (r, c) in found.items():
            if target not in latest or r.get("date", "") > latest[target]["date"]:
                latest[target] = _result(requirement, r, c, stale)
    last = max(latest.values(), key=lambda r: r["date"]) if latest else None
    other = next((r for t, r in latest.items() if last and t != last["target"]), None)
    return {"state": worst or "none", "last": last, "other": other}


def _check_unit(requirement: dict, verified: dict) -> str | None:
    unit, last = requirement.get("unit"), verified["last"]
    if unit and last and last["unit"] and str(unit) != str(last["unit"]):
        return f"{requirement['id']} is in {unit} but {last['case']} is measured in {last['unit']}"
    return None


def setup_requirements(folder: pathlib.Path) -> dict:
    """{file, requirements, problems}: file is false (and the rest empty) for a setup without requirements."""
    folder = pathlib.Path(folder)
    path = folder / FILE
    if not path.is_file():
        return {"file": False, "requirements": [], "problems": []}
    try:
        raw = yaml.safe_load(path.read_text()) or {}
    except yaml.YAMLError as error:
        return {"file": True, "requirements": [], "problems": [f"{FILE} does not read: {error}".splitlines()[0]]}
    items = raw.get("requirements") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return {"file": True, "requirements": [], "problems": [f"{FILE} has no 'requirements' list"]}
    records, stale = _records(folder), _Staleness(folder)
    out, problems = [], []
    for index, item in enumerate(items):
        if not isinstance(item, dict) or not item.get("id"):
            problems.append(f"requirement {index + 1} has no id")
            continue
        block = item.get("block") or PORT_BLOCK.get(str(item.get("port", "")).upper())
        entry = {"id": str(item["id"]), "title": str(item.get("title") or item["id"]),
                 "statement": item.get("statement"), "block": block if block in BLOCKS else None,
                 "unit": item.get("unit"), "below": item.get("below"), "above": item.get("above"),
                 "verified_by": [str(r) for r in item.get("verified_by") or []]}
        if entry["block"] is None:
            problems.append(f"{entry['id']} names no block of the board ({', '.join(BLOCKS)}) or port")
        if not entry["verified_by"]:
            problems.append(f"{entry['id']} is verified by no record case")
        verified = _verify(item, records, stale)
        unit_problem = _check_unit(item, verified)
        if unit_problem:
            problems.append(unit_problem)
            verified = {**verified, "state": "none"}
        out.append({**entry, **verified})
    return {"file": True, "requirements": out, "problems": problems}


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(json.dumps({"error": "usage: python -m ownstudio_lab.requirements <setup folder>"}))
        return 2
    print(json.dumps(setup_requirements(pathlib.Path(argv[0]))))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
