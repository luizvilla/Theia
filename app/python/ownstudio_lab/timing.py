# SPDX-License-Identifier: LGPL-2.1
"""The Timing check (slice 5, T2, ADR 0034): how long the setup's critical task takes on the Spin.

    python -m ownstudio_lab.timing run SETUP [--board SERIAL] [--json]
    python -m ownstudio_lab.timing latest SETUP          # the newest record, as JSON
    python -m ownstudio_lab.timing list SETUP            # every record, newest first

A check, in five steps (frame T-3):
1. build the setup's firmware as a TIMING image (PlatformIO env ``TIMING``: probes on, nothing else changed);
2. flash it over USB (PWM outputs inhibited by the image: no power is needed, none is asked for);
3. walk the firmware's states by ThingSet writes (``ownstudio/timing.yaml``, or IDLE and RUN by
   ``Converter/Mode``), measuring each with ``Timing/xMeasure``;
4. read the report over ThingSet once it is complete, check it (criteria .a–.d) and file the record in
   ``ownstudio/reports/timing/<date>_<commit>/`` (record.md, timing.json, report.html) with a timeline dot;
5. put the user's firmware back (the setup's last build, ``.pio/ownstudio/manifest.json``).

The firmware's side is T1 (luizvilla/Core timing/t1, zephyr/modules/owntech_timing): group ``Timing`` with rLayout, rStatus, wStateName,
wPeriods, xMeasure, wReportOffset, rReportChunk, rReportLength; the report is JSON (layout 1).

With OWNSTUDIO_STORYBOARD_BOARD set, the build, the flash and the board are fakes (``FakeTimingFirmware``):
numbers computed from the OWN_TIMING blocks in the setup's src/, so a code change moves them.

With --json, events on stdout, one per line:
    {"event": "step", "step": "build"|"flash"|"walk"|"read"|"restore", "state": "running"|"done"|"failed", "text"}
    {"event": "walk", "state": "<name>", "index", "count"} | {"event": "log", "text"}
    {"event": "record", "path", "verdict"} | {"event": "done", "status", "error"?}
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import html
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

LAYOUT = 1
BUDGET_SHARE = 0.8              # ADR 0034: 80 % of the control period
DEFAULT_PERIODS = 10000
CPU_MHZ = 170.0
CRITERION_D = (0.10, 50)        # .d: no section above the previous run by more than 10 % + 50 cycles
# Bar order and colours (ADR 0034's table): task API aqua, sensor reads violet, the user's code magenta,
# PWM writes green, not probed grey. Named sections take shades of magenta, darkest first in code order.
GROUPS = ("task_api", "sensors", "user", "pwm", "rest")
COLOURS = {"task_api": ("#147a57", "#199e70"), "sensors": ("#9085e9",), "user": ("#a8345f", "#d55181", "#e58aae"),
           "pwm": ("#008300",), "rest": ("#5d6e69",)}
CRITICAL = "critical task"      # the probe around the whole of the user's critical task
REST_OF_TASK = "rest of task"
NOT_PROBED = "not probed"
STORYBOARD_FIRMWARE = ".pio/ownstudio/storyboard-board.json"   # what the fake board holds (T7)


MEASURE_REFUSED = {        # T1's xMeasure answers
    -1: "the board is still measuring the last state",
    -2: "the firmware runs no critical task: nothing to time (task.createCritical in setup_routine)",
    -3: "a Timing check measures at most 6 states: list fewer in ownstudio/timing.yaml",
}


class TimingError(Exception):
    pass


# --- the setup ---------------------------------------------------------------------------------------

def control_period_us(setup) -> float | None:
    """The critical task's period, from ``task.createCritical(<fn>, <µs>)`` in the setup's src/. None if no
    source states it (then a check gives numbers but no budget verdict)."""
    sources = [_code(path.read_text(errors="replace")) for path in sorted(pathlib.Path(setup, "src").rglob("*.cpp"))]
    for code in sources:
        match = re.search(r"createCritical\s*\(\s*\w+\s*,\s*(\d+(?:\.\d+)?|[A-Za-z_]\w*)", code)
        if not match:
            continue
        if match.group(1)[0].isdigit():
            return float(match.group(1))
        # The examples name it: task.createCritical(loop_critical_task, control_task_period), the constant
        # defined in the same sources (`static const uint32_t control_task_period = 100;`).
        name = re.escape(match.group(1))
        for other in sources:
            value = re.search(rf"\b{name}\s*(?:=\s*|\{{\s*)(\d+(?:\.\d+)?)", other)
            if value:
                return float(value.group(1))
    return None


def budget_us(setup) -> float | None:
    """80 % of the control period, unless ``ownstudio/timing.yaml`` says ``budget_us``."""
    config = _config(setup)
    if config.get("budget_us"):
        return float(config["budget_us"])
    period = control_period_us(setup)
    return round(period * BUDGET_SHARE, 3) if period else None


def states_of(setup) -> list[dict]:
    """The states a check walks: ``ownstudio/timing.yaml``'s ``states`` ([{name, writes: {group: {name: value}}}]),
    or the Twist examples' two: IDLE (Converter/Mode 0) and RUN (Mode 1, the outputs inhibited by the image)."""
    states = _config(setup).get("states")
    if states:
        return [{"name": str(s["name"]), "writes": dict(s.get("writes") or {})} for s in states]
    return [{"name": "IDLE", "writes": {"Converter": {"Mode": 0}}}, {"name": "RUN", "writes": {"Converter": {"Mode": 1}}}]


def _config(setup) -> dict:
    path = pathlib.Path(setup, "ownstudio", "timing.yaml")
    if not path.is_file():
        return {}
    import yaml
    return yaml.safe_load(path.read_text()) or {}


def _code(text: str) -> str:
    """C++ without its comments (strings kept)."""
    return re.sub(r"//[^\n]*|/\*.*?\*/", lambda m: " " * len(m.group(0)) if "\n" not in m.group(0) else "\n" * m.group(0).count("\n"),
                  text, flags=re.S)


def own_timing_sections(setup) -> list[dict]:
    """Every ``OWN_TIMING("name")`` in the setup's src/, in code order: name, file, line (1-based) and its block's
    lines (from that line to the end of its block)."""
    found = []
    src = pathlib.Path(setup, "src")
    for path in sorted(src.rglob("*.c*")) + sorted(src.rglob("*.h*")):
        text = _code(path.read_text(errors="replace"))
        for match in re.finditer(r'\bOWN_TIMING\s*\(\s*"([^"]+)"\s*\)', text):
            start = match.start()
            depth, end = 0, len(text)
            for i in range(start, len(text)):
                if text[i] == "{":
                    depth += 1
                elif text[i] == "}":
                    if depth == 0:
                        end = i
                        break
                    depth -= 1
            found.append({"name": match.group(1), "file": str(path.relative_to(setup)),
                          "line": text.count("\n", 0, start) + 1, "body": text[match.end():end]})
    return found


# --- the firmware's report -----------------------------------------------------------------------------

def read_report(link, chunk_limit=10000) -> dict:
    """The report, read in chunks after it is complete (``rStatus`` "done")."""
    length = int(link.get("Timing/rReportLength"))
    text, offset = "", 0
    for _ in range(chunk_limit):
        if offset >= length:
            break
        link.update("Timing", {"wReportOffset": offset})
        chunk = link.get("Timing/rReportChunk")
        if not chunk:
            break
        text += chunk
        offset += len(chunk)
    try:
        report = json.loads(text)
    except ValueError as err:
        raise TimingError(f"the board's timing report is not readable ({err}); {len(text)} of {length} characters") from err
    if report.get("layout") != LAYOUT:
        raise TimingError(f"the board's timing report has layout {report.get('layout')}, this OwnStudio reads layout {LAYOUT}: "
                          "update OwnStudio or the setup's Core")
    return report


def walk(link, states, periods=DEFAULT_PERIODS, sleep=time.sleep, timeout_s=30.0, on_state=None, on_read=None) -> dict:
    """Clear the report, then for each state: write its objects, measure ``periods`` periods, wait for "done";
    then read the report (``on_read`` is called before)."""
    layout = link.get("Timing/rLayout")
    if layout != LAYOUT:
        raise TimingError(f"the board answers Timing layout {layout}, not {LAYOUT}")
    link.update("Timing", {"wStateName": ""})
    link.execute("Timing/xMeasure")             # an empty name clears every state
    for index, state in enumerate(states):
        if on_state:
            on_state(state["name"], index, len(states))
        for group, values in state["writes"].items():
            link.update(group, values)
        link.update("Timing", {"wStateName": state["name"], "wPeriods": int(periods)})
        answer = link.execute("Timing/xMeasure")
        if isinstance(answer, int) and answer < 0:
            raise TimingError(MEASURE_REFUSED.get(answer, f"the board refused to measure {state['name']} ({answer})"))
        waited = 0.0
        while link.get("Timing/rStatus") != "done":
            if waited >= timeout_s:
                raise TimingError(f"the board did not finish measuring {state['name']} in {timeout_s:.0f} s")
            sleep(0.1)
            waited += 0.1
    for group in {g for state in states for g in state["writes"]}:
        if group == "Converter":
            link.update("Converter", {"Mode": 0})       # leave the firmware idle, as it started
    if on_read:
        on_read()
    return read_report(link)


# --- what a report says ------------------------------------------------------------------------------------

def segments(state: dict) -> list[dict]:
    """One state's bar, in ADR 0034's order: task API, sensor reads, the user's named sections, "rest of task"
    (T1's "critical task": the task outside every other section), PWM writes, then "not probed". T1's sections never
    overlap, so their means plus "not probed" (what no probe covers) add up to the state's measured mean.
    Each has name, group, mean_us, worst_us, colour."""
    sections = list(state.get("sections") or [])
    shades = {g: 0 for g in GROUPS}
    out = []
    for group in GROUPS[:-1]:
        mine = [s for s in sections if s.get("group") == group]
        if group == "user":
            mine = [s for s in mine if s.get("name") != CRITICAL] + [s for s in mine if s.get("name") == CRITICAL]
        for section in mine:
            name = REST_OF_TASK if section.get("name") == CRITICAL else section["name"]
            out.append(_segment(name, group, section.get("mean_us", 0.0), section.get("worst_us"), shades))
    total = float((state.get("total") or {}).get("mean_us", 0.0))
    out.append(_segment(NOT_PROBED, "rest", max(0.0, total - sum(s["mean_us"] for s in out)), None, shades))
    return out


def _segment(name, group, mean, worst, shades):
    colours = COLOURS[group]
    colour = colours[min(shades[group], len(colours) - 1)]
    shades[group] += 1
    return {"name": name, "group": group, "mean_us": round(float(mean), 3),
            "worst_us": None if worst is None else round(float(worst), 3), "colour": colour}


def criteria(report: dict, states: list[str], budget: float | None, previous: dict | None = None) -> list[dict]:
    """ADR 0034's criteria, Core2's form: .a every state reached, .b-<state> worst tick within the budget, .c no lost
    period, .d no section above the previous run by more than 10 % + 50 cycles; INFO the mean tick time."""
    measured = report.get("states") or {}
    out = []
    missing = [s for s in states if not (measured.get(s) or {}).get("periods")]
    out.append({"id": ".a", "verdict": "FAIL" if missing else "PASS",
                "text": f"not reached: {', '.join(missing)}" if missing else f"every state reached ({', '.join(states)})"})
    for name in states:
        worst = ((measured.get(name) or {}).get("total") or {}).get("worst_us")
        if worst is None:
            continue
        if budget is None:
            out.append({"id": f".b-{name}", "verdict": "INFO", "text": f"worst tick {worst:.1f} µs; no budget: the code states no control period"})
        else:
            ok = worst <= budget
            out.append({"id": f".b-{name}", "verdict": "PASS" if ok else "FAIL",
                        "text": f"worst tick {worst:.1f} µs {'≤' if ok else '>'} {budget:.0f} µs budget"
                                + ("" if ok else f", {worst - budget:.1f} µs over")})
    lost = sum(int((measured.get(s) or {}).get("lost", 0)) for s in measured)
    out.append({"id": ".c", "verdict": "PASS" if lost == 0 else "FAIL",
                "text": "no lost period" if lost == 0 else f"{lost} lost period{'s' if lost != 1 else ''}"})
    if previous:
        share, cycles = CRITERION_D
        mhz = float(report.get("cpu_mhz") or CPU_MHZ)
        slower = []
        for name in states:
            before = {s["name"]: s for s in (((previous.get("states") or {}).get(name) or {}).get("sections") or [])}
            for section in ((measured.get(name) or {}).get("sections") or []):
                old = before.get(section["name"])
                if old and section.get("mean_us", 0) > old.get("mean_us", 0) * (1 + share) + cycles / mhz:
                    slower.append(f"{section['name']} ({name}) {old['mean_us']:.1f} → {section['mean_us']:.1f} µs")
        out.append({"id": ".d", "verdict": "FAIL" if slower else "PASS",
                    "text": ("slower than the last run: " + "; ".join(slower)) if slower
                    else f"no section above the last run by more than 10 % + {cycles / mhz:.1f} µs"})     # verdicts in µs, never cycles (T8)
    means = [((measured.get(s) or {}).get("total") or {}).get("mean_us") for s in states]
    means = [m for m in means if m is not None]
    if means:
        out.append({"id": "INFO", "verdict": "INFO", "text": f"mean tick {sum(means) / len(means):.1f} µs over {len(means)} states"})
    return out


def verdict_of(results: list[dict]) -> str:
    return "FAIL" if any(r["verdict"] == "FAIL" for r in results) else "PASS"


def headline(report: dict, budget: float | None) -> str:
    """The verdict in words, first (frame T-4): the worst state, against the budget."""
    states = report.get("states") or {}
    if not states:
        return "No state was measured."
    name, state = max(states.items(), key=lambda kv: (kv[1].get("total") or {}).get("worst_us", 0))
    worst = (state.get("total") or {}).get("worst_us", 0.0)
    if budget is None:
        return f"{name}: worst tick {worst:.1f} µs. No budget: the code states no control period."
    if worst > budget:
        return f"{name}: worst tick {worst:.1f} µs, {worst - budget:.1f} µs over the {budget:.0f} µs budget."
    return f"Worst tick {worst:.1f} µs ({name}), {budget - worst:.1f} µs under the budget."


# --- records --------------------------------------------------------------------------------------------------

def records_root(setup) -> pathlib.Path:
    return pathlib.Path(setup, "ownstudio", "reports", "timing")


def list_records(setup) -> list[pathlib.Path]:
    root = records_root(setup)
    if not root.is_dir():
        return []
    return sorted((p for p in root.iterdir() if (p / "timing.json").is_file()), key=lambda p: p.name, reverse=True)


def load_record(folder) -> dict:
    return json.loads(pathlib.Path(folder, "timing.json").read_text())


def latest(setup) -> dict | None:
    records = list_records(setup)
    return {**load_record(records[0]), "path": str(records[0])} if records else None


def write_record(setup, report, states, budget, period, previous, identity, board, started, duration_s) -> pathlib.Path:
    setup = pathlib.Path(setup)
    results = criteria(report, states, budget, previous and previous.get("report"))
    verdict = verdict_of(results)
    stamp = started.strftime("%Y-%m-%d_%H%M%S")
    folder = records_root(setup) / f"{stamp}_{(identity.get('commit') or 'nocommit')[:7]}"
    folder.mkdir(parents=True, exist_ok=True)
    sections = {name: segments(state) for name, state in (report.get("states") or {}).items()}
    record = {
        "kind": "timing", "layout": LAYOUT, "verdict": verdict, "headline": headline(report, budget),
        "date": started.isoformat(timespec="seconds"), "duration_s": round(duration_s, 1),
        "period_us": period, "budget_us": budget, "states": states, "criteria": results,
        "segments": sections, "report": report, "identity": identity, "board": board,
        "previous": previous.get("path") if previous else None,
        "sections_in_code": [{k: v for k, v in s.items() if k != "body"} for s in own_timing_sections(setup)],
    }
    (folder / "timing.json").write_text(json.dumps(record, indent=2) + "\n")
    (folder / "record.md").write_text(record_markdown(record))
    (folder / "report.html").write_text(report_html(record, previous))
    return folder


def record_markdown(record: dict) -> str:
    lines = [f"# Timing check: {record['verdict']}", "", record["headline"], "",
             f"- Date: {record['date']}, {record['duration_s']} s",
             f"- Code: {record['identity'].get('commit', '')} (sources {record['identity'].get('source_hash', '')})",
             f"- Board: {record['board'].get('serial_number', '')}",
             f"- Control period: {record['period_us']} µs, budget {record['budget_us']} µs", "", "## Verdicts", ""]
    lines += [f"- `{c['id']}` {c['verdict']}: {c['text']}" for c in record["criteria"]]
    lines += ["", "## Sections (mean / worst, µs)", "", "| State | Section | Mean | Worst |", "|---|---|---|---|"]
    for state, segs in record["segments"].items():
        for s in segs:
            worst = "" if s["worst_us"] is None else f"{s['worst_us']:.1f}"
            lines.append(f"| {state} | {s['name']} | {s['mean_us']:.1f} | {worst} |")
    return "\n".join(lines) + "\n"


def bars_svg(record: dict, previous: dict | None = None, px_per_us=6.2) -> str:
    """The figure: one stacked bar per state on one time axis, budget and period dashed, the worst tick white;
    the previous run's bar faded above, the step at the right (frames T-4, T-7)."""
    period = record.get("period_us") or 100.0
    budget = record.get("budget_us")
    axis = max(period * 1.1, max((sum(s["mean_us"] for s in segs) for segs in record["segments"].values()), default=0) * 1.1)
    x0, states = 70, list(record["segments"])
    pair = previous and previous.get("segments")
    gap, bh = (36, 13) if pair else (30, 20)
    width, height = x0 + axis * px_per_us + 70, 24 + len(states) * gap + 18
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height}" width="100%" font-family="monospace">']
    for mark, label in ((budget, f"budget {budget:.0f} µs" if budget else ""), (period, f"period {period:.0f} µs")):
        if mark:
            x = x0 + mark * px_per_us
            out.append(f'<line x1="{x:.1f}" y1="10" x2="{x:.1f}" y2="{height - 14}" stroke="#e2ebe8" stroke-dasharray="4 3"/>'
                       f'<text x="{x - 4:.1f}" y="9" text-anchor="end" fill="#e2ebe8" font-size="9">{label}</text>')

    def bar(segs, worst, y, h, faded):
        x, parts = x0, []
        for s in segs:
            w = s["mean_us"] * px_per_us
            if w <= 0:
                continue
            parts.append(f'<rect x="{x:.1f}" y="{y}" width="{max(w - 2, 1):.1f}" height="{h}" rx="2" fill="{s["colour"]}" '
                         f'opacity="{0.55 if faded else 1}"><title>{html.escape(s["name"])}: {s["mean_us"]:.1f} µs</title></rect>')
            x += w
        if worst is not None:
            wx = x0 + worst * px_per_us
            parts.append(f'<rect x="{wx - 1.5:.1f}" y="{y - 3}" width="3" height="{h + 6}" fill="#fff"/>')
        return "".join(parts)

    for i, state in enumerate(states):
        y = 22 + i * gap
        worst = ((record["report"]["states"].get(state) or {}).get("total") or {}).get("worst_us")
        out.append(f'<text x="{x0 - 8}" y="{y + 14}" text-anchor="end" fill="#e2ebe8" font-size="10.5">{html.escape(state)}</text>')
        if pair and state in pair:
            before = pair[state]
            out.append(bar(before, None, y, bh, True))
            out.append(bar(record["segments"][state], worst, y + bh + 3, bh, False))
            step = sum(s["mean_us"] for s in record["segments"][state]) - sum(s["mean_us"] for s in before)
            out.append(f'<text x="{width - 12:.0f}" y="{y + bh + 14}" text-anchor="end" fill="{"#5cc489" if step < 0 else "#ef6b5b"}" '
                       f'font-size="10">{"−" if step < 0 else "+"}{abs(step):.1f} µs</text>')
        else:
            out.append(bar(record["segments"][state], worst, y, bh, False))
    out.append("</svg>")
    return "".join(out)


def _num(value) -> str:
    return "" if value is None else f"{value:.1f}"


def report_html(record: dict, previous: dict | None) -> str:
    """The report page leads with the figure; verdicts, conditions, the target and the table are folded below it."""
    ok = record["verdict"] == "PASS"
    rows = "".join(f"<tr><td>{html.escape(st)}</td><td>{html.escape(s['name'])}</td><td>{s['mean_us']:.1f}</td>"
                   f"<td>{_num(s['worst_us'])}</td></tr>"
                   for st, segs in record["segments"].items() for s in segs)
    crit = "".join(f"<li><code>{c['id']}</code> {c['verdict']}: {html.escape(c['text'])}</li>" for c in record["criteria"])
    return (f"<!doctype html><meta charset=utf-8><title>Timing check {html.escape(record['identity'].get('commit', '')[:7])}</title>"
            "<body style='background:#16211f;color:#e2ebe8;font-family:sans-serif;margin:16px'>"
            f"<h1 style='font-size:18px'>{'✓ fits' if ok else '✕ over budget' if any(c['id'].startswith('.b') and c['verdict'] == 'FAIL' for c in record['criteria']) else '✕ check failed'}"
            f" · {html.escape(record['headline'])}</h1>{bars_svg(record, previous)}"
            f"<details><summary>Verdicts</summary><ul>{crit}</ul></details>"
            f"<details><summary>Conditions</summary><p>Board {html.escape(str(record['board'].get('serial_number', '')))}, period "
            f"{record['period_us']} µs, budget {record['budget_us']} µs, states {', '.join(record['states'])}</p></details>"
            f"<details><summary>Target snapshot</summary><p>Code {html.escape(record['identity'].get('commit', ''))}, sources "
            f"{html.escape(record['identity'].get('source_hash', ''))}, clock {record['report'].get('cpu_mhz', CPU_MHZ)} MHz, "
            f"probe cost {record['report'].get('probe_cost_us', '?')} µs</p></details>"
            f"<details><summary>Table</summary><table><tr><th>State</th><th>Section</th><th>Mean µs</th><th>Worst µs</th></tr>{rows}</table></details>")


def timeline_dot(setup, record_folder, record) -> str | None:
    """Every check is a timeline dot: a "timing" event, its record named in a trailer (T6)."""
    setup = pathlib.Path(setup)
    if not (setup / "ownstudio" / "setup.yaml").is_file() or not (setup / ".git").exists():
        return None
    from . import setups
    worst = max(((s.get("total") or {}).get("worst_us", 0.0) for s in (record["report"].get("states") or {}).values()), default=0.0)
    summary = f"timing check: {'✓ fits' if record['verdict'] == 'PASS' else '✕ ' + record['headline']}"
    if record["verdict"] == "PASS":
        summary += f" (worst {worst:.1f} µs)"
    dot = setups.commit_event(setup, "timing", summary, {"OwnStudio-Record": str(pathlib.Path(record_folder).relative_to(setup)),
                                                          "OwnStudio-Verdict": record["verdict"]})
    return dot.commit


# --- the fake board (storyboard) ------------------------------------------------------------------------------

class FakeTimingFirmware:
    """A TIMING image's ThingSet answers, deterministic, from the setup's code: a named section costs
    3.2 µs + 4.0 µs per line of its block, 4.68 times more when the block uses ``double`` (emulated on the M4F)."""
    BASE = {"safety check": ("task_api", 1.2), "ADC dispatch": ("task_api", 6.9), "sensor reads": ("sensors", 7.4),
            "PWM writes": ("pwm", 2.0)}

    def __init__(self, setup, lost=0, extra_us=0.0):
        self.setup = pathlib.Path(setup)
        self.lost, self.extra = lost, extra_us
        self.values = {"rLayout": LAYOUT, "rStatus": "idle", "wStateName": "", "wPeriods": DEFAULT_PERIODS,
                      "wReportOffset": 0}
        self.measured = {}
        self.groups = {"Converter": {"Mode": 0}}
        self.writes = []

    def _section_cost(self, body):
        lines = max(1, len([l for l in body.split("\n") if l.strip()]))
        return round((3.2 + 4.0 * lines) * (4.68 if re.search(r"\bdouble\b", body) else 1.0), 2)

    def _state(self, name, periods):
        idle = self.groups["Converter"].get("Mode", 0) == 0
        named = [(s["name"], self._section_cost(s["body"]) * (0.5 if idle else 1.0)) for s in own_timing_sections(self.setup)]
        base = lambda n: {"name": n, "group": self.BASE[n][0], "mean_us": self.BASE[n][1],
                          "worst_us": round(self.BASE[n][1] * 1.04 + 0.1, 2), "count": periods}
        critical = round(2.6 + self.extra, 2)      # T1: the task outside every other section
        # T1's order: safety check, ADC dispatch, sensor reads, critical task, OWN_TIMING sections, PWM writes
        sections = [base("safety check"), base("ADC dispatch"), base("sensor reads"),
                    {"name": CRITICAL, "group": "user", "mean_us": critical, "worst_us": round(critical * 1.05 + 0.3, 2), "count": periods}]
        sections += [{"name": n, "group": "user", "mean_us": v, "worst_us": round(v * 1.05 + 0.2, 2), "count": periods} for n, v in named]
        sections.append(base("PWM writes"))
        mean = round(sum(x["mean_us"] for x in sections) + 3.1, 2)
        return {"periods": periods, "lost": self.lost, "gap_max_us": 100.4,
                "total": {"mean_us": mean, "worst_us": round(mean * 1.05 + 0.4, 2)}, "sections": sections}

    def _report(self):
        return json.dumps({"layout": LAYOUT, "period_us": control_period_us(self.setup), "cpu_mhz": CPU_MHZ,
                           "probe_cost_us": 0.5, "states": self.measured})

    def get(self, path, timeout=None):
        group, _, name = path.partition("/")
        if group == "Timing":
            if name == "rReportLength":
                return len(self._report())
            if name == "rReportChunk":
                offset = int(self.values["wReportOffset"])
                return self._report()[offset:offset + 200]
            return self.values[name]
        if group == "Build":
            return _fake_board_state(self.setup).get("build", {})
        return self.groups[group][name] if name else dict(self.groups[group])

    def update(self, group, values):
        self.writes.append((group, dict(values)))
        if group == "Timing":
            self.values.update(values)
        else:
            self.groups.setdefault(group, {}).update(values)

    def execute(self, path, args=None):
        self.writes.append((path, None))
        if path != "Timing/xMeasure":
            raise TimingError(f"Not Found: {path}")
        name = self.values["wStateName"]
        if not name:
            self.measured, self.values["rStatus"] = {}, "idle"
            return 0
        if name not in self.measured and len(self.measured) >= 6:
            return -3
        self.measured[name] = self._state(name, int(self.values["wPeriods"]))
        self.values["rStatus"] = "done"
        return 0

    def close(self):
        pass


def _fake_board_state(setup) -> dict:
    path = pathlib.Path(setup, STORYBOARD_FIRMWARE)
    return json.loads(path.read_text()) if path.is_file() else {}


def fake_flash(setup, manifest) -> None:
    """The fake board now holds this image (the bridge's fake reads it for the firmware match, T7)."""
    path = pathlib.Path(setup, STORYBOARD_FIRMWARE)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.loads(pathlib.Path(manifest).read_text())
    build = data.get("build", {})
    path.write_text(json.dumps({"timing": bool(data.get("timing")), "build": {
        "rCommit": build.get("commit", ""), "rDirty": bool(build.get("dirty")),
        "rSourceHash": build.get("source_hash", "") if not data.get("timing") else timing_hash(build.get("source_hash", ""))}}) + "\n")


# --- the five steps --------------------------------------------------------------------------------------------

def timing_manifest(setup) -> pathlib.Path:
    return pathlib.Path(setup, ".pio", "ownstudio", "timing", "manifest.json")


def user_manifest(setup) -> pathlib.Path:
    return pathlib.Path(setup, ".pio", "ownstudio", "manifest.json")


TIMING_PREFIX = "timing:"


def timing_hash(source_hash: str) -> str:
    """What a TIMING image reports as rSourceHash (T7): never the user's sources' hash, so the firmware match
    can say "TIMING image". 16 characters, as the examples' build_source_hash[17] holds."""
    return TIMING_PREFIX + source_hash[:16 - len(TIMING_PREFIX)]


def _timing_identity(setup, identity) -> pathlib.Path | None:
    """The Build button's identity script and header, for the TIMING image: the same, with timing_hash()."""
    own = pathlib.Path(setup) / ".pio" / "ownstudio"
    script = own / "build_identity.py"
    if not script.is_file():
        return None
    folder = own / "timing"
    folder.mkdir(parents=True, exist_ok=True)
    ident = {**identity, "source_hash": timing_hash(identity.get("source_hash", ""))}
    value = json.dumps(ident, separators=(",", ":")).replace("\\", "\\\\").replace('"', '\\"')
    (folder / "build_identity.h").write_text(
        "// Generated by OwnStudio for the TIMING image (T7).\n#pragma once\n"
        f"#define BUILD_COMMIT {json.dumps(ident.get('commit', ''))}\n#define BUILD_DIRTY {'true' if ident.get('dirty') else 'false'}\n"
        f"#define BUILD_SOURCE_HASH {json.dumps(ident['source_hash'])}\n"
        "#if defined(__GNUC__) && !defined(__ASSEMBLER__)\n#ifdef __cplusplus\nextern \"C\"\n#endif\n"
        f'__attribute__((used, weak, section(".ownstudio_identity"))) const char ownstudio_build_identity[] = "{value}";\n#endif\n')
    text = script.read_text().replace('".pio", "ownstudio", "build_identity.h"', '".pio", "ownstudio", "timing", "build_identity.h"')
    (folder / "build_identity.py").write_text(text)
    return folder / "build_identity.py"


def _pio_command() -> list:
    """Windows rush: PlatformIO as the Build button runs it (bundled-tools.ts pioCommand): OWNSTUDIO_PIO; on Windows
    this Python's own PlatformIO (`-m platformio`) first, since pip's pio.exe holds the Python's install-time path;
    else pio on the PATH, else PlatformIO's usual place."""
    import importlib.util
    if os.environ.get("OWNSTUDIO_PIO"):
        return [os.environ["OWNSTUDIO_PIO"]]
    if os.name == "nt" and importlib.util.find_spec("platformio") is not None:
        return [sys.executable, "-m", "platformio"]
    if shutil.which("pio"):
        return [shutil.which("pio")]
    if os.name == "nt":
        return [sys.executable, "-m", "platformio"]
    return [str(pathlib.Path.home() / ".platformio/penv/bin/pio")]


def _build_dir(setup, env) -> pathlib.Path:
    """Windows rush: PlatformIO's build folder, short and outside the setup on Windows (build-service.ts shortBuildDir:
    the same folder for the same setup), else the setup's .pio/build. Sets PLATFORMIO_BUILD_DIR in ``env`` on Windows."""
    if env.get("PLATFORMIO_BUILD_DIR"):
        return pathlib.Path(env["PLATFORMIO_BUILD_DIR"])
    if os.name != "nt":
        return pathlib.Path(setup) / ".pio" / "build"
    digest = hashlib.sha256(str(pathlib.Path(setup).resolve()).lower().encode()).hexdigest()[:10]
    base = env.get("LOCALAPPDATA") or str(pathlib.Path.home() / "AppData" / "Local")
    env["PLATFORMIO_BUILD_DIR"] = str(pathlib.Path(base, "OwnStudio", "b", digest))
    return pathlib.Path(env["PLATFORMIO_BUILD_DIR"])


def build_timing(setup, log, run=subprocess.run) -> pathlib.Path:
    """Build the TIMING image with the build identity the Build button uses (its header and script, written by
    the last build), and write its manifest beside the user's, marked ``timing``."""
    setup = pathlib.Path(setup)
    script = _timing_identity(setup, _identity(setup))
    env = dict(os.environ)
    if script:
        env["PLATFORMIO_EXTRA_SCRIPTS"] = "\n".join(filter(None, [env.get("PLATFORMIO_EXTRA_SCRIPTS"), f"pre:{script}"]))
        env["PLATFORMIO_BUILD_FLAGS"] = " ".join(filter(None, [env.get("PLATFORMIO_BUILD_FLAGS"), "-Wl,--undefined=ownstudio_build_identity"]))
    pio = _pio_command()
    build_dir = _build_dir(setup, env)
    log("> pio run -e TIMING")
    # Windows rush: stdin NUL, as the Build button's (a child on the app's pipe can stall on Windows, stdio.py)
    result = run([*pio, "run", "-e", "TIMING"], cwd=setup, env=env, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if result.returncode != 0:
        tail = "\n".join((result.stdout + result.stderr).splitlines()[-30:])
        if "Unknown environment names 'TIMING'" in tail or "UnknownEnvNames" in tail:
            raise TimingError("this setup's Core has no TIMING image: update Core (Settings › Updates) to run a Timing check")
        raise TimingError("the TIMING image did not build:\n" + tail)
    images = sorted((build_dir / "TIMING").rglob("*.mcuboot.bin")) or sorted((build_dir / "TIMING").rglob("*.signed.bin"))
    if not images:
        raise TimingError("the TIMING build made no MCUboot image")
    return _write_manifest(setup, images[0].read_bytes(), _identity(setup))


def _write_manifest(setup, data, identity) -> pathlib.Path:
    folder = timing_manifest(setup).parent
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "firmware.mcuboot.bin").write_bytes(data)
    manifest = {"image": "firmware.mcuboot.bin", "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                "build": identity, "timing": True}
    timing_manifest(setup).write_text(json.dumps(manifest, indent=2) + "\n")
    return timing_manifest(setup)


def _identity(setup) -> dict:
    """The sources' identity as the Build button computes it (bridge.storyboard_source_hash mirrors it)."""
    from .bridge import storyboard_source_hash

    def git(*args):
        r = subprocess.run(["git", "-C", str(setup), *args], capture_output=True, text=True)
        return r.stdout.strip() if r.returncode == 0 else ""
    return {"commit": git("rev-parse", "--short=7", "HEAD"), "dirty": bool(git("status", "--porcelain", "--", "src")),
            "source_hash": storyboard_source_hash(pathlib.Path(setup)) or ""}


class Steps:
    """The check's side effects, so tests and the storyboard replace them: build, flash, open the link, restore."""
    def __init__(self, setup, serial=None, log=print):
        self.setup, self.serial, self.log = pathlib.Path(setup), serial, log

    def build(self):
        return build_timing(self.setup, self.log)

    def walking(self, state):
        """Called at each state of the walk and before the read (None)."""

    def flash(self, manifest):
        from . import flash
        flash.flash(manifest, self.serial, os.environ.get("OWNSTUDIO_MCUMGR"), log=self.log)

    def link(self):
        from .boards import find_boards
        from .thingset import find_thingset_port
        board = next((b for b in find_boards() if not self.serial or b.serial_number == self.serial), None)
        if board is None:
            raise TimingError("no board is connected" if not self.serial else f"board {self.serial} is not connected")
        for _ in range(20):
            _, link = find_thingset_port(board)
            if link is not None:
                return link, {"serial_number": board.serial_number, "product": board.product}
            time.sleep(0.5)
        raise TimingError("the TIMING image does not answer ThingSet")

    def restore(self):
        manifest = user_manifest(self.setup)
        if not manifest.is_file():
            raise TimingError("there is no build of your firmware to put back: build the setup, then upload it")
        self.flash(manifest)


class FakeSteps(Steps):
    """OWNSTUDIO_STORYBOARD_BOARD: no PlatformIO, no USB. OWNSTUDIO_STORYBOARD_TIMING_FAIL=<step> fails that step
    (the window tests' interrupted check, T7); OWNSTUDIO_STORYBOARD_TIMING_PACE=<s> waits that long per step."""
    def __init__(self, setup, serial=None, log=print):
        super().__init__(setup, serial, log)
        self.pace = float(os.environ.get("OWNSTUDIO_STORYBOARD_TIMING_PACE", "0"))
        self.fail = os.environ.get("OWNSTUDIO_STORYBOARD_TIMING_FAIL", "")

    def walking(self, state):
        """Each state of the walk, then None for the read: the storyboard's pace shows them one by one."""
        if self.pace:
            time.sleep(self.pace)

    def _step(self, name):
        if self.pace:
            time.sleep(self.pace)
        if self.fail == name:
            raise TimingError(f"the {name} step failed (storyboard)")

    def build(self):
        self._step("build")
        identity = _identity(self.setup)
        return _write_manifest(self.setup, f"TIMING image of {identity['source_hash']}".encode(), identity)

    def flash(self, manifest):
        self._step("flash" if json.loads(pathlib.Path(manifest).read_text()).get("timing") else "restore")
        fake_flash(self.setup, manifest)

    def link(self):
        self._step("walk")
        return FakeTimingFirmware(self.setup), {"serial_number": os.environ.get("OWNSTUDIO_STORYBOARD_BOARDS", "STORYBOARD").split(",")[0],
                                                "product": "TWIST_V1_4_2"}

    def restore(self):
        manifest = user_manifest(self.setup)
        if not manifest.is_file():         # the storyboard's fake board ran the setup's sources: say so again
            identity = _identity(self.setup)
            manifest.parent.mkdir(parents=True, exist_ok=True)
            manifest.write_text(json.dumps({"image": "firmware.mcuboot.bin", "sha256": "", "bytes": 0, "build": identity}) + "\n")
        self.flash(manifest)


def stop_file(setup) -> pathlib.Path:
    """Windows rush: Stop on Windows. Node's kill('SIGINT') ends a Windows process at once (no KeyboardInterrupt, so
    no firmware put back); the app writes this file instead, and the check turns it into the same interrupt."""
    return pathlib.Path(setup, ".pio", "ownstudio", "timing", "stop")


def _interrupt_main():
    """A real SIGINT for the main thread, so a sleep or a wait wakes up (``_thread.interrupt_main`` only sets a flag
    the main thread reads once its sleep is over). Windows: raise() runs Python's handler, which also wakes sleeps."""
    import signal
    import threading
    if os.name == "nt":
        signal.raise_signal(signal.SIGINT)
    else:
        signal.pthread_kill(threading.main_thread().ident, signal.SIGINT)


def _watch_stop(setup, every=0.2):
    import signal
    import threading
    flag = stop_file(setup)
    flag.unlink(missing_ok=True)
    finished = threading.Event()
    if threading.current_thread() is not threading.main_thread():
        return finished                     # only the main thread gets the interrupt
    if signal.getsignal(signal.SIGINT) in (signal.SIG_IGN, signal.SIG_DFL, None):
        signal.signal(signal.SIGINT, signal.default_int_handler)

    def watch():
        while not finished.wait(every):
            if flag.exists():
                flag.unlink(missing_ok=True)
                if not finished.is_set():
                    _interrupt_main()
                return
    threading.Thread(target=watch, daemon=True).start()
    return finished


def run_check(setup, emit, steps: Steps | None = None, periods=DEFAULT_PERIODS, clock=time.monotonic,
              now=datetime.datetime.now) -> tuple[int, pathlib.Path | None]:
    """The whole check. ``emit`` gets the events of the module docstring. Returns (status, record folder)."""
    setup = pathlib.Path(setup).resolve()
    log = lambda text: emit({"event": "log", "text": text})
    steps = steps or (FakeSteps(setup, log=log) if os.environ.get("OWNSTUDIO_STORYBOARD_BOARD") else Steps(setup, log=log))
    started, t0 = now(), clock()
    states = states_of(setup)
    period, budget = control_period_us(setup), budget_us(setup)
    flashed, report, board, link = False, None, {}, None
    step = "build"
    finished = _watch_stop(setup)
    try:
        return _run_check(setup, emit, steps, periods, clock, now, log, started, t0, states, period, budget, finished)
    finally:
        finished.set()


def _run_check(setup, emit, steps, periods, clock, now, log, started, t0, states, period, budget, finished):
    flashed, report, board, link = False, None, {}, None
    step = "build"
    try:
        emit({"event": "step", "step": "build", "state": "running", "text": "Building the TIMING image (probes on, nothing else changed)"})
        manifest = steps.build()
        emit({"event": "step", "step": "build", "state": "done", "text": f"TIMING image built ({clock() - t0:.0f} s)"})
        step = "flash"
        emit({"event": "step", "step": "flash", "state": "running", "text": "Flashing it over USB · PWM outputs inhibited · no power needed"})
        flashed = True
        steps.flash(manifest)
        emit({"event": "step", "step": "flash", "state": "done", "text": "TIMING image on the board"})
        step = "walk"
        emit({"event": "step", "step": "walk", "state": "running", "text": "Walking the states " + " · ".join(s["name"] for s in states)})
        link, board = steps.link()
        def on_state(name, i, n):
            emit({"event": "walk", "state": name, "index": i, "count": n})
            steps.walking(name)

        def on_read():
            nonlocal step
            emit({"event": "step", "step": "walk", "state": "done", "text": f"{len(states)} states, {periods} periods each"})
            step = "read"
            emit({"event": "step", "step": "read", "state": "running", "text": "Reading the report over ThingSet"})
            steps.walking(None)

        report = walk(link, states, periods, on_state=on_state, on_read=on_read)
        emit({"event": "step", "step": "read", "state": "done", "text": "Report read over ThingSet"})
    except (Exception, KeyboardInterrupt) as err:  # noqa: BLE001 - every failure, and Stop, still put the firmware back
        err = err if str(err) else TimingError("stopped")
        emit({"event": "step", "step": step, "state": "failed", "text": str(err)})
        if link is not None:
            link.close()
        if flashed:
            _restore(steps, emit)
        emit({"event": "done", "status": 1, "error": str(err)})
        return 1, None
    if link is not None:
        link.close()
    restored = _restore(steps, emit)
    previous = latest(setup)
    folder = write_record(setup, report, [s["name"] for s in states], budget, period,
                          previous and {"report": previous["report"], "path": previous["path"]},
                          _identity(setup), board, started, clock() - t0)
    record = load_record(folder)
    dot = timeline_dot(setup, folder, record)
    emit({"event": "record", "path": str(folder), "verdict": record["verdict"], "headline": record["headline"], "dot": dot})
    status = 0 if restored else 1
    emit({"event": "done", "status": status, **({} if restored else {"error": "your firmware is not back on the board"})})
    return status, folder


def _restore(steps, emit) -> bool:
    emit({"event": "step", "step": "restore", "state": "running", "text": "Putting your firmware back"})
    try:
        steps.restore()
    except Exception as err:  # noqa: BLE001
        emit({"event": "step", "step": "restore", "state": "failed", "text": f"Your firmware is not back: {err}"})
        return False
    emit({"event": "step", "step": "restore", "state": "done", "text": "Your firmware is back"})
    return True


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="The Timing check (ADR 0034)")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("setup", type=pathlib.Path)
    run.add_argument("--board")
    run.add_argument("--periods", type=int, default=DEFAULT_PERIODS)
    run.add_argument("--json", action="store_true")
    back = sub.add_parser("restore", help="put the user's firmware back after a stopped check (T7)")
    back.add_argument("setup", type=pathlib.Path)
    back.add_argument("--board")
    back.add_argument("--json", action="store_true")
    for name in ("latest", "list"):
        sub.add_parser(name).add_argument("setup", type=pathlib.Path)
    args = parser.parse_args(argv)
    if args.command == "latest":
        print(json.dumps(latest(args.setup)))
        return 0
    if args.command == "list":
        print(json.dumps([{**{k: v for k, v in load_record(p).items() if k in ("verdict", "headline", "date", "identity")},
                           "path": str(p)} for p in list_records(args.setup)]))
        return 0

    def emit(event):
        if args.json:
            print(json.dumps(event), flush=True)
        elif event["event"] in ("step", "log"):
            print(event.get("text", ""), flush=True)
        elif event["event"] == "record":
            print(f"{event['verdict']}: {event['headline']}\nrecord: {event['path']}/record.md", flush=True)
        elif event["event"] == "done" and event.get("error"):
            print(f"error: {event['error']}", file=sys.stderr, flush=True)
    steps = None
    if args.board and not os.environ.get("OWNSTUDIO_STORYBOARD_BOARD"):
        steps = Steps(args.setup, args.board, log=lambda t: emit({"event": "log", "text": t}))
    if args.command == "restore":
        return restore_firmware(args.setup, emit, steps)
    status, _ = run_check(args.setup, emit, steps, args.periods)
    return status


def restore_firmware(setup, emit, steps: Steps | None = None) -> int:
    """T7: the board still holds a TIMING image (a check was stopped, or the cable pulled): flash the user's firmware."""
    setup = pathlib.Path(setup).resolve()
    log = lambda text: emit({"event": "log", "text": text})
    steps = steps or (FakeSteps(setup, log=log) if os.environ.get("OWNSTUDIO_STORYBOARD_BOARD") else Steps(setup, log=log))
    restored = _restore(steps, emit)
    emit({"event": "done", "status": 0 if restored else 1, **({} if restored else {"error": "your firmware is not back on the board"})})
    return 0 if restored else 1


if __name__ == "__main__":
    sys.exit(main())
