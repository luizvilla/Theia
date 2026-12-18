#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1
"""Slice 1's acceptance, in one command (#68, Q238): decides what Luiz's retest would have decided, without him.

    tools/acceptance/slice1.py [--out DIR] [--only STAGE,...] [--no-board] [--keep]

On a fresh OwnStudio home it does the nine steps through the app's driver, checks each remark of the trial of
2026-12-01 (remarks.json), and runs the off-path pass. Never switches power on. With a Twist connected and chosen
(--board SERIAL) it uploads and reads the firmware back. Writes log, screenshots and report.md; exit status 0 means
accepted. A stage whose app does not start counts as failed, never as skipped.
"""
import argparse
import datetime
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOTS = ROOT / "tools" / "storyboard-shots"
HOME = pathlib.Path.home()
PY = os.environ.get("OWNSTUDIO_PYTHON", str(ROOT / "app/python/.venv/bin/python"))
TOOLS = {
    "OWNSTUDIO_PYTHON": PY, "OWNSTUDIO_EXAMPLES": os.environ.get("OWNSTUDIO_EXAMPLES", str(HOME / "code/examples")),
    "OWNSTUDIO_CORE_UPSTREAM": "/data/ownstudio/build/nav-home/.cache/core.git",
    "OWNSTUDIO_CONTROL_LIBRARY": "/data/ownstudio/build/cache/control_library-1ef8097",
    "OWNSTUDIO_MCUMGR": "/data/ownstudio/build/core-otf/owntech/third_party/mcumgr",
}
REAL_PIO = {"OWNSTUDIO_PIO": str(HOME / ".platformio/penv/bin/pio"), "OWNSTUDIO_BUILD_PYTHON": PY}


class Run:
    def __init__(self, out, board):
        self.out, self.board, self.port = out, board, int(os.environ.get("OWNSTUDIO_ACCEPTANCE_PORT", "9700"))  # two sessions: two bases
        self.home, self.shots, self.copies = out / "home", out / "shots", out / "copies"
        for folder in (self.home, self.shots, self.copies):
            folder.mkdir(parents=True, exist_ok=True)
        self.setup = self.home / "setups" / "f14-bench"
        self.stages = []      # (id, title, seconds, status, lines)

    def env(self, extra=None):
        # The storyboard's fake Twist for every stage: the app never links a real board on this PC (one Twist and two
        # Spins may be plugged in); the stages that capture say so again.
        env = {**os.environ, **TOOLS, "OWNSTUDIO_HOME": str(self.home), "OWNSTUDIO_SCRATCH": str(self.out / "scratch"),
               "F14_SHOTS": str(self.shots), "SHOTS": str(self.shots), "SHOT_DIR": str(self.shots),
               "OWNSTUDIO_STORYBOARD_BOARD": "1", **(extra or {})}
        env["PYTHONPATH"] = str(ROOT / "app/python")
        return env

    def copy(self, name, of=None, branch=None, trial=None, first_dot=False):
        target = self.copies / name
        shutil.rmtree(target, ignore_errors=True)
        source = trial or of or self.setup
        shutil.copytree(source, target, symlinks=True)
        # The compile database names the folder it was made in.
        database = target / "compile_commands.json"
        if database.exists():
            database.write_text(database.read_text().replace(str(source), str(target)))
        if branch:
            subprocess.run(["git", "-C", str(target), "checkout", "-qf", branch], check=True)
        if first_dot:         # the setup as it was created: the board alone
            commit = subprocess.run(["git", "-C", str(target), "log", "--format=%H", "--grep=^setup: ", "-1"],
                                    capture_output=True, text=True, check=True).stdout.strip()
            subprocess.run(["git", "-C", str(target), "checkout", "-qf", "-B", "blank", commit], check=True)
        return target

    def command(self, stage, title, argv, env=None, timeout=1200):
        started = time.time()
        try:
            done = subprocess.run(argv, cwd=ROOT, env=self.env(env), capture_output=True, text=True, timeout=timeout)
            status, text = done.returncode, done.stdout + done.stderr
        except subprocess.TimeoutExpired as late:
            status, text = 124, (late.stdout or b"").decode(errors="replace") + f"\nFAIL no end after {timeout} s"
        # unittest -v says "test_name (…) ... ok": the same words as every other check.
        text = re.sub(r"^(test_\w+) \([^)]*\)(?:\n[^\n]*?)? \.\.\. (ok|FAIL|ERROR)$",
                      lambda m: f"{'ok  ' if m[2] == 'ok' else 'FAIL'} {m[1]}", text, flags=re.M)
        lines = [l for l in text.splitlines() if l.strip() and l.strip() != "Terminated"]
        failed = [l for l in lines if l.startswith("FAIL")]
        ok = status == 0 and not failed
        (self.out / f"{stage}.log").write_text(text)
        self.stages.append((stage, title, time.time() - started, ok, lines))
        print(f"{'ok  ' if ok else 'FAIL'} {stage:14} {title} ({time.time() - started:.0f} s)", flush=True)
        for line in (failed or lines[-6:]) if not ok else []:
            print(f"         {line}", flush=True)
        return ok

    def app(self, stage, title, script, folder, *args, env=None, timeout=1200):
        self.port += 1
        return self.command(stage, title, [str(SHOTS / "run.sh"), str(self.port), str(folder), str(SHOTS / script), *map(str, args)], env, timeout)


def stages(run, trial):
    f14 = lambda step: (lambda: run.app(f"step-{step}", f"nine steps: {step}", "f14-steps.mjs", "-" if step == "new" else run.setup,
                                        step, run.setup if step != "new" else run.home, env=REAL_PIO if step in ("4", "4u") else None))
    throwaway = lambda stage, title, script, env=None, branch=None, of_trial=False, timeout=1200, first_dot=False: (
        lambda: (lambda folder: run.app(stage, title, script, folder, folder, env=env, timeout=timeout))(
            run.copy(stage, branch=branch, trial=trial if of_trial else None, first_dot=first_dot)))
    failing = {"OWNSTUDIO_PIO": str(SHOTS / "failing-pio.mjs")}
    def trial_copy(stage):
        # As the app tests use it: the fake Twist stands in, so no board binding and no build manifest.
        folder = run.copy(stage, trial=trial)
        for path in (folder / ".git/ownstudio-board", folder / ".pio/ownstudio/manifest.json"):
            path.unlink(missing_ok=True)
        return folder
    slice2 = lambda stage, title, script, env=None, timeout=1200: (
        lambda: (lambda folder: run.app(stage, title, script, folder, folder, run.shots, env=env, timeout=timeout))(trial_copy(stage)))
    plain = lambda stage, title, argv, env=None, timeout=1800: (lambda: run.command(stage, title, argv() if callable(argv) else argv, env, timeout))

    def drawio_stand_in():
        # Writes the arguments it was opened with beside itself, as v12-test.mjs reads them.
        stand_in = run.out / "drawio-stand-in"
        stand_in.write_text('#!/bin/sh\necho "$@" > "$0.args"\n')
        stand_in.chmod(0o755)
        return stand_in

    def today_plant(stage):
        # V8: the trial copy with the board's plant of today (two legs), as a setup made now has it.
        folder = trial_copy(stage)
        for name in ("twist_buck.pulsim", "control_block.cpp"):
            shutil.copy2(ROOT / "boards/twist/plant" / name, folder / "ownstudio/plant" / name)
        subprocess.run(["git", "-C", str(folder), "add", "-A", "ownstudio/plant"], check=True)
        subprocess.run(["git", "-C", str(folder), "-c", "user.name=acceptance", "-c", "user.email=acceptance@ownstudio",
                        "commit", "-qm", "the board's plant of today (two legs)"], check=True)
        return folder
    tests = ROOT / "app/python/tests"
    out = [
        # V5: the 38 OwnTech examples are read against the table checked by hand; here a missing clone fails, not skips.
        ("unit", plain("unit", "unit tests, app", ["npm", "--prefix", str(ROOT / "app/packages/ownstudio-core"), "test"],
                       env={"OWNSTUDIO_REQUIRE_EXAMPLES": "1"})),
        # V7: the two control_step shapes are compared on the examples; a missing clone fails, not skips.
        ("python", plain("python", "unit tests, Python", [PY, "-m", "unittest", "discover", "-v", "-s", str(tests), "-t", str(tests)],
                         env={"OWNSTUDIO_REQUIRE_EXAMPLES": "1"}, timeout=2400)),
        ("step-new", f14("new")), ("step-1", f14("1")), ("step-2", f14("2")), ("step-3", f14("3")), ("step-load", f14("load")), ("step-4", f14("4")),
    ]
    if run.board:
        out.append(("step-4u", lambda: ((run.setup / ".git" / "ownstudio-board").write_text(run.board), f14("4u")())[1]))
    # The background code index needs about a minute after the build; without step-4u nothing kept the app open.
    out.append(("index", lambda: run.app("index", "code index of the built setup", "../acceptance/code_index.mjs", run.setup, run.setup, env=REAL_PIO, timeout=600)))
    out += [
        ("step-6", f14("6")), ("step-7", f14("7")), ("step-w", f14("w")),
        ("design", throwaway("design", "8: sheets, sliders, Apply", "design-test.mjs")),
        ("timeline", throwaway("timeline", "9: preview, restore, 200 moves", "timeline-test.mjs", timeout=2400)),
        ("canvas-edit", throwaway("canvas-edit", "#57 canvas edits and undo", "canvas-edit-test.mjs", branch="buck-voltage-mode-3", of_trial=True)),
        ("builds", plain("builds", "#58 second build on the trial's setup, real PlatformIO", lambda: ["node", str(ROOT / "tools/acceptance/second_build.mjs"), str(run.copy("builds", trial=trial, branch="buck-voltage-mode-3"))], env=REAL_PIO)),
        ("examples", throwaway("examples", "#59 example with files open, twice", "example-editors-test.mjs", branch="f14-bench")),
        ("reports", throwaway("reports", "#60 reports as pages", "report-test.mjs", branch="buck-voltage-mode-3", of_trial=True)),
        ("words", throwaway("words", "#61 #63 #64 Lab, arrows, words, Cancel", "trial-words-test.mjs", branch="buck-voltage-mode-3", of_trial=True)),
        ("code", throwaway("code", "#62 Code workbench", "code-remarks-test.mjs", env=failing)),
        ("agents", throwaway("agents", "#65 AI tab", "agents-test.mjs", env={"OWNSTUDIO_HOME": str(run.out / "empty-home")})),
        ("look", throwaway("look", "#67 timeline look", "timeline-look-test.mjs", of_trial=True)),
        ("pulsimgui", plain("pulsimgui", "PulsimGui's Run uses control.cpp", lambda: [PY, str(ROOT / "tools/acceptance/pulsimgui_gain.py"), str(run.copy("pulsimgui"))])),
        ("menus", throwaway("menus", "the menus are the map's", "menus-test.mjs")),
        ("code-tools", throwaway("code-tools", "hover, definition, colours", "code-tools-test.mjs")),
        ("plant", throwaway("plant", "the plant follows the canvas", "plant-follows-canvas-test.mjs", first_dot=True)),
        ("offpath", throwaway("offpath", "off-path pass", "offpath-test.mjs")),
        # Slice 2: each ticket's app test, on a copy of Luiz's trial setup (shots go to the run's shots folder).
        ("v2", slice2("v2", "V2 small things: examples, Apply comment, logo, Source Control", "v2-test.mjs")),
        ("v3", slice2("v3", "V3 what-if L and C, sensor gains", "v3-test.mjs",
                      env={"OWNSTUDIO_STORYBOARD_BOARD": "1", "OWNSTUDIO_STORYBOARD_HIGH": "29.9"})),
        ("v4", slice2("v4", "V4 values typed in the Inspector and on the nodes, ratings, undo", "v4-test.mjs")),
        ("v5", slice2("v5", "V5 the canvas shows what setup_routine() sets", "v5-test.mjs")),
        ("v6", slice2("v6", "V6 board settings written into setup_routine()", "v6-test.mjs")),
        ("v8", lambda: (lambda folder: run.app("v8", "V8 the two-leg plant, the loads where the canvas wires them", "v8-test.mjs",
                                               folder, folder, run.shots, timeout=1200))(today_plant("v8"))),
        ("v9", lambda: (lambda folder: run.app("v9", "V9 the simulator obeys setup_routine(), refusals with their sentence", "v9-test.mjs",
                                               folder, folder, run.shots, timeout=1200))(today_plant("v9"))),
        ("v10", lambda: (lambda folder: run.app("v10", "V10 two checklists in the Lab, canvas tint and fidelity chips", "v10-test.mjs",
                                                folder, folder, run.shots, timeout=1200))(today_plant("v10"))),
        # V11: a capture on the storyboard's fake Twist (no board is touched), then simulated at its conditions.
        ("v11", lambda: (lambda folder: run.app("v11", "V11 predicted, simulated, measured: the table and its sentences", "v11-test.mjs",
                                                folder, folder, run.shots, env={"OWNSTUDIO_STORYBOARD_BOARD": "1", "OWNSTUDIO_STORYBOARD_HIGH": "29.9"},
                                                timeout=1800))(today_plant("v11"))),
        # V12: draw.io's desktop app is a stand-in that records what it is asked to open; then with no draw.io at all.
        ("v12", lambda: (lambda folder: run.app("v12", "V12 wiring diagram: labels follow the canvas, SVG, PDF, Edit in draw.io", "v12-test.mjs",
                                                folder, folder, run.shots, env={"OWNSTUDIO_DRAWIO": str(drawio_stand_in())}))(today_plant("v12"))),
        ("v12-none", lambda: (lambda folder: run.app("v12-none", "V12 wiring diagram with no draw.io installed", "v12-test.mjs",
                                                     folder, folder, run.out / "shots-v12-none", env={"OWNSTUDIO_DRAWIO": ""}))(today_plant("v12-none"))),
        # V13: lanes on the trial's own history (one fork); S7's 200 restores are the timeline stage's.
        ("v13", slice2("v13", "V13 branch lanes: preview, restore, rename, hide, switch", "v13-test.mjs")),
    ]
    return out


def remarks(run):
    """Each remark of the trial: the check that covers it (an "ok" line of a stage), or where it went."""
    table, missing = [], 0
    for remark in json.loads((ROOT / "tools/acceptance/remarks.json").read_text()):
        if "moved" in remark:
            table.append((remark, "moved", remark["moved"]))
            continue
        lines = next((lines for stage, _, _, _, lines in run.stages if stage == remark["stage"]), [])
        found = [l for l in lines if l.startswith("ok") and re.search(remark["check"], l)]
        if not found:
            missing += 1
        table.append((remark, "ok" if found else "MISSING", found[0][5:] if found else f"no passing check /{remark['check']}/ in {remark['stage']}"))
    return table, missing


def report(run, table, commit, accepted, load):
    lines = ["# Slice 1 acceptance, automated run", "",
             f"Commit `{commit}`, {datetime.datetime.now():%Y-%m-%d %H:%M}, in `{run.out}`. Load average at the end: {load[0]:.1f} on {os.cpu_count()} cores.",
             "", f"**{'Accepted' if accepted else 'Not accepted'}.** Power was never switched on." + ("" if run.board else " No board: nothing was uploaded."), "",
             "## Stages", "", "| Stage | What | Time | Result |", "|---|---|---|---|"]
    for stage, title, seconds, ok, stage_lines in run.stages:
        checks = sum(l.startswith("ok") for l in stage_lines)
        lines.append(f"| {stage} | {title} | {seconds:.0f} s | {'pass' if ok else '**fail**'}{f', {checks} checks' if checks else ''} |")
    lines += ["", "## Every remark of the trial", "", "| Step | Remark | Covered by |", "|---|---|---|"]
    for remark, state, text in table:
        lines.append(f"| {remark['step']} | {remark['remark']} | {'moved: ' if state == 'moved' else '**not covered**: ' if state == 'MISSING' else ''}{text.replace('|', '/')} |")
    lines += ["", "## Screenshots", ""] + [f"- `{p.name}`" for p in sorted(run.shots.glob("*.png"))]
    (run.out / "report.md").write_text("\n".join(lines) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out")
    parser.add_argument("--only", default="")
    parser.add_argument("--board", help="serial number of the Twist to upload to (power stays off)")
    parser.add_argument("--trial", default="/data/ownstudio/try/2026-12-01_130227/home/setups/twist-setup-1")
    args = parser.parse_args()
    out = pathlib.Path(args.out or f"/data/ownstudio/build/acceptance/{datetime.datetime.now():%Y-%m-%d_%H%M%S}")
    run = Run(out, args.board)
    only = set(filter(None, args.only.split(",")))
    for stage, action in stages(run, pathlib.Path(args.trial)):
        if only and stage not in only:
            continue
        try:
            action()
        except Exception as error:  # noqa: BLE001 - a stage that cannot start is a failed stage
            run.stages.append((stage, "could not start", 0.0, False, [f"FAIL {error}"]))
            print(f"FAIL {stage:14} could not start: {error}", flush=True)
    table, missing = remarks(run)
    accepted = all(ok for _, _, _, ok, _ in run.stages) and not missing and not only
    commit = subprocess.run(["git", "-C", str(ROOT), "describe", "--always", "--dirty"], capture_output=True, text=True).stdout.strip()
    report(run, table, commit, accepted, os.getloadavg())
    if not only:
        for remark, state, text in table:
            if state == "MISSING":
                print(f"FAIL remark not covered: {remark['remark']} ({text})")
    print(f"{'ACCEPTED' if accepted else 'not accepted'}: {out / 'report.md'}")
    return 0 if accepted else 1


if __name__ == "__main__":
    sys.exit(main())
