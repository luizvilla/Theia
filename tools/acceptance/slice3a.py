#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1
"""Slice 3a's acceptance, automated part, in one command (W10, #96): three clean runs in a row, then the report.

    tools/acceptance/slice3a.py [--runs 3] [--out DIR] [--only STAGE,...] [--report FILE]

Each run is slice 2's acceptance (every stage of slice2.py: slice 1's, slice 2's thread and off-path pass), then each
slice 3a unit's window test (W0, W2-W9, W11-W14, W16) on a copy of Luiz's trial setup with the storyboard's fake Twist,
then the navigation test. The runs stop at the first that is not accepted. Never switches power on and never links a
real board: the bench session (calibrate V_LOW1, the capture sequence, the live bar during both, with power) is done
with Luiz. Each run's copies are deleted once it is judged; logs, screenshots and report.md stay. Writes the summary
to --report (docs/step-5-slice-3a-acceptance.md); exit status 0 means accepted.
"""
import argparse
import datetime
import os
import pathlib
import shutil
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import slice1  # noqa: E402
import slice2  # noqa: E402

ROOT = slice1.ROOT
SHOTS = ROOT / "tools/storyboard-shots"
FAKE = {"OWNSTUDIO_STORYBOARD_BOARD": "1", "OWNSTUDIO_STORYBOARD_HIGH": "29.9"}


def slice3a_stages(run, trial):
    """Slice 2's stages, then one stage per slice 3a unit test, then navigation."""
    out = slice2.slice2_stages(run, trial)

    def trial_copy(stage):
        folder = run.copy(stage, trial=trial)
        for path in (folder / ".git/ownstudio-board", folder / ".pio/ownstudio/manifest.json"):
            path.unlink(missing_ok=True)
        return folder

    def prepare(script, *args):
        subprocess.run(["node", str(SHOTS / script), "prepare", *map(str, args)], cwd=ROOT, env=run.env(), check=True)

    def unit(stage, title, script, env=None, before=None, timeout=1200):
        """A unit's window test: a trial copy, its preparation (before(folder, shots) -> extra env), the app."""
        def action():
            folder = trial_copy(stage)
            shots = run.shots / stage
            shots.mkdir(parents=True, exist_ok=True)
            extra = {**FAKE, **(env or {})}
            if before:
                extra.update(before(folder, shots) or {})
            return run.app(stage, title, script, folder, folder, shots, env=extra, timeout=timeout)
        return action

    def sensors(script, with_setup):
        def before(folder, shots):
            memory = shots / "sensors.json"
            prepare(script, *((folder, memory) if with_setup else (memory,)))
            return {"OWNSTUDIO_STORYBOARD_SENSORS": str(memory)}
        return before

    def agent_home(folder, shots):
        """K1: a fresh OwnStudio home per run (no agent installed), the stand-in for the agents' login commands."""
        home = shots / "home"
        shutil.rmtree(home, ignore_errors=True)
        home.mkdir(parents=True)
        return {"OWNSTUDIO_HOME": str(home), "OWNSTUDIO_AGENT_CLI": str(SHOTS / "fake-agent-cli.mjs"),
                "OWNSTUDIO_STORYBOARD_AGENT_STATE": str(shots / "agent-state.json")}

    def skills_boards(folder, shots):
        """K2: the board's skills given to the trial copy, from a copy of the boards folder the test ships newer ones into."""
        boards = shots / "boards"
        prepare("k2-skills-test.mjs", folder, boards)
        return {"OWNSTUDIO_BOARDS": str(boards)}

    def skills_github(folder, shots):
        """K4: the board's skills in the trial copy (as K2), and a stand-in GitHub holding mattpocock/skills."""
        extra = skills_boards(folder, shots)
        github = shots / "github"
        prepare("k4-add-skill-test.mjs", github)
        return {**extra, "OWNSTUDIO_GITHUB_ROOT": str(github)}

    def safety_latch(folder, shots):
        """W16: the fake Twist's latch (Core's Safety group), a hardware trip of I1_LOW latched before the link."""
        latch = shots / "safety.json"
        prepare("safety-w16-test.mjs", latch)
        return {"OWNSTUDIO_STORYBOARD_SAFETY": str(latch)}
    def prepared(script, serial_log=False):
        def before(folder, shots):
            prepare(script, folder)
            return {"OWNSTUDIO_STORYBOARD_SERIAL_LOG": str(shots / "sent.txt")} if serial_log else None
        return before

    def unpublished_probe(folder, shots):
        """W2's caller: one Monitor probe the fake Twist does not publish (Measurements/rNope_V), committed."""
        script = ("const fs = require('fs'), yaml = require(process.argv[2]); const f = process.argv[1] + '/ownstudio/setup.yaml';"
                  "const d = yaml.load(fs.readFileSync(f, 'utf8')); d.canvas = d.canvas || {};"
                  "d.canvas.probes = [{ kind: 'monitor', label: 'NOPE_V', object: 'Measurements/rNope_V' }];"
                  "fs.writeFileSync(f, yaml.dump(d, { noRefs: true }));")
        subprocess.run(["node", "-e", script, str(folder), str(ROOT / "app/node_modules/js-yaml")], check=True)
        subprocess.run(["git", "-C", str(folder), "-c", "user.name=acceptance", "-c", "user.email=acceptance@ownstudio",
                        "commit", "-qam", "a probe the firmware does not publish"], check=True)

    def repair_107():
        """#107: a build on a fake module store with a half-installed module, then Repair (PlatformIO's own store untouched)."""
        folder = trial_copy("repair-107")
        shots = run.shots / "repair-107"
        shots.mkdir(parents=True, exist_ok=True)
        store = shots / "fake-store" / "_pio"
        prepare("repair-107-test.mjs", store)
        return run.app("repair-107", "#107 a damaged PlatformIO module: the sentence, Repair, the build again", "repair-107-test.mjs",
                       folder, folder, store, shots, env={**FAKE, "OWNSTUDIO_PIO": str(SHOTS / "damaged-store-pio.mjs"),
                                                          "OWNSTUDIO_TEST_PIO_STORE": str(store)})

    def nav_copy(stage):
        """The navigation test's own setup (tools/storyboard-shots/README.md): a buck setup made from Core."""
        return run.copy(stage, of=pathlib.Path(os.environ.get("OWNSTUDIO_NAV_SETUP", "/data/ownstudio/build/nav-home/setups/twist-buck")))

    out += [
        ("w0", unit("w0", "W0 Blockly: the Q289 look, a sequence in blocks", "sequence-w0-test.mjs")),
        ("w2", unit("w2", "W2 the live bar: probes, last 10 s, during a run", "live-bar-test.mjs",
                    env={"OWNSTUDIO_STORYBOARD_RUN_PACE": "300"}, before=unpublished_probe)),
        ("w3", unit("w3", "W3 serial data link, power characters", "serial-w3-test.mjs", before=prepared("serial-w3-test.mjs", True))),
        ("w4", unit("w4", "W4 sequences: the palette's blocks, chips typed in place, Edit as Python", "sequence-w4-test.mjs")),
        ("seq-120", unit("seq-120", "#120 a second sequence draws its blocks as the first", "sequence-second-test.mjs")),
        ("w17", unit("w17", "W17 the OwnTech logo while OwnStudio waits: start-up screen, status bar while flashing", "spinner-w17-test.mjs")),
        ("w4-back", unit("w4-back", "W4 sequences: back from Python, refusals", "sequence-w4-back-test.mjs")),
        ("w4-run", unit("w4-run", "W4 sequences: a run on the fake Twist, its record", "sequence-w4-run-test.mjs",
                        env={"OWNSTUDIO_STORYBOARD_RUN_PACE": "5"})),
        ("w5", unit("w5", "W5 instrument drivers, or the person is asked", "sequence-w5-test.mjs", before=prepared("sequence-w5-test.mjs"))),
        ("w6", unit("w6", "W6 calibrate sensors in five steps, the witness check", "calibration-w6-test.mjs",
                    before=sensors("calibration-w6-test.mjs", True), timeout=1800)),
        ("w7", unit("w7", "W7 requirement badges, requirements in a file", "requirements-w7-test.mjs")),
        ("w8", unit("w8", "W8 the run guard: nothing disturbs a running board", "sequence-w8-test.mjs",
                    # the board run must outlast a real simulation of the setup's plant
                    env={"OWNSTUDIO_STORYBOARD_RUN_PACE": "900"}, before=prepared("sequence-w8-test.mjs"), timeout=1800)),
        ("w9", unit("w9", "W9 each sensor's calibration as the board publishes it", "calibration-w9-test.mjs",
                    before=sensors("calibration-w9-test.mjs", False))),
        ("w11", unit("w11", "W11 the code reading", "code-reading-w11-test.mjs")),
        ("w16", unit("w16", "W16 Core's latched safety fault: seen before Run, Clear, a run the board stops", "safety-w16-test.mjs",
                     before=safety_latch)),
        ("w12", unit("w12", "W12 serial commands both ways", "serial-w12-test.mjs", before=prepared("serial-w3-test.mjs", True))),
        ("w13", unit("w13", "W13 a serial capture and its tile", "serial-capture-w13-test.mjs",
                     before=prepared("serial-capture-w13-test.mjs", True))),
        ("w14", unit("w14", "W14 names across panels", "names-w14-test.mjs", before=prepared("names-w14-test.mjs"))),
        ("k1", unit("k1", "K1 signing in to the agents without a terminal", "k1-signin-test.mjs", before=agent_home)),
        ("k2", unit("k2", "K2 the setup's skills: the AI tab's buttons, edited, Settings › Updates", "k2-skills-test.mjs",
                    before=skills_boards)),
        ("k3", unit("k3", "K3 OwnStudio's tools for agents: point, build, record; flash and run refused", "k3-tools-test.mjs")),
        ("k5", unit("k5", "K5 AI takeover with the stand-in agent: grilling, the dialog, the AI dots, the milestone, Stop, a bench change",
                    "k5-takeover-test.mjs", env={"OWNSTUDIO_STORYBOARD_AGENT": "1", "OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD": "1"}, before=prepared("k5-takeover-test.mjs"), timeout=1800)),
        ("k4", unit("k4", "K4 Add skill… from GitHub (the stand-in): a choice, one dot, its source and licence", "k4-add-skill-test.mjs",
                    before=skills_github)),
        # slice 5 (T2–T9): the timing units, on the fake Twist and its fake TIMING firmware
        ("t3", unit("t3", "T3 the load gauge: green, a change makes it red, the hover, the Controller's badge", "t3-load-gauge-test.mjs")),
        ("t4", unit("t4", "T4 the Timing check: the dialog's steps, the Timing tab's bars, Detailed, Table, the Inspector",
                    "t4-timing-tab-test.mjs", env={"OWNSTUDIO_STORYBOARD_TIMING_PACE": "1.2", "OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD": "1"})),
        ("t5", unit("t5", "T5 the CodeLens above OWN_TIMING lines: the newest record's values, a click opens the section, the step after a fix",
                    "t5-codelens-test.mjs", env={"OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD": "1"})),
        ("t6", unit("t6", "T6 timing dots: a red then a green stopwatch, the runs paired with the step, Compare with…, a restored dot's record",
                    "t6-timing-dots-test.mjs", env={"OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD": "1"})),
        ("t7", unit("t7", "T7 the TIMING image left on the board: Stop puts the firmware back, amber match, Lab refuses, Put my firmware back",
                    "t7-timing-image-test.mjs", env={"OWNSTUDIO_STORYBOARD_TIMING_PACE": "1.5"})),
        ("t8", unit("t8", "T8 the agent's ownstudio-timing: the recipe, the verdict lines, the report, the step after a change",
                    "t8-agent-timing-test.mjs", env={"OWNSTUDIO_STORYBOARD_TIMING_PACE": "0.5"})),
        ("t9", unit("t9", "T9 the Blocks view (pilot): View as blocks, every line in a block, the times adding up, a click selects, it follows the code",
                    "t9-blocks-view-test.mjs", env={"OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD": "1"})),
        ("repair-107", repair_107),
        ("navigation", lambda: run.app("navigation", "navigation: every workbench, tab and level, then 500 clicks", "navigation-test.mjs",
                                       nav_copy("navigation"), "src/main.cpp", "500", timeout=1800)),
    ]
    return out


def one_run(out, trial, only):
    run = slice1.Run(out, None)
    for stage, action in slice3a_stages(run, trial):
        if only and stage not in only:
            continue
        try:
            action()
        except Exception as error:  # noqa: BLE001 - a stage that cannot start is a failed stage
            run.stages.append((stage, "could not start", 0.0, False, [f"FAIL {error}"]))
            print(f"FAIL {stage:14} could not start: {error}", flush=True)
    table, missing = slice1.remarks(run)
    accepted = bool(run.stages) and all(ok for _, _, _, ok, _ in run.stages) and (bool(only) or not missing)
    commit = subprocess.run(["git", "-C", str(ROOT), "describe", "--always", "--dirty"], capture_output=True, text=True).stdout.strip()
    slice1.report(run, table, commit, accepted, os.getloadavg())
    # the app's own log of a failed run, kept beside the stage logs (the scratch folder goes)
    if not accepted:
        for log in (out / "scratch").glob("shots-*/app.log"):
            shutil.copy(log, out / f"app-{log.parent.name}.log")
    for folder in (out / "copies", out / "scratch", out / "home"):
        shutil.rmtree(folder, ignore_errors=True)
    return run, accepted, missing, commit


def summary(path, runs, wanted, started):
    clean = sum(1 for _, accepted, _, _ in runs if accepted)
    accepted = clean == wanted and len(runs) == wanted
    lines = ["# Slice 3a acceptance, automated part", "",
             f"`tools/acceptance/slice3a.py --runs {wanted}`, started {started:%Y-%m-%d %H:%M}. Power was never switched on and no "
             "real board was linked: every stage that needs a board uses the storyboard's fake Twist. The bench session (calibrate "
             "V_LOW1, the capture sequence, the live bar during both, with power) is done with Luiz.", "",
             f"**{'Accepted' if accepted else 'Not accepted'}: {clean} clean run{'s' if clean != 1 else ''} in a row of {wanted}.**", ""]
    for n, (run, ok, missing, commit) in enumerate(runs, 1):
        total = sum(s for _, _, s, _, _ in run.stages)
        checks = sum(sum(l.startswith("ok") for l in lines_) for *_, lines_ in run.stages)
        lines += [f"## Run {n}: {'accepted' if ok else 'not accepted'}", "",
                  f"Commit `{commit}`, {len(run.stages)} stages, {checks} passing checks, {total / 60:.0f} min, in `{run.out}`."
                  + (f" {missing} remark(s) of the trial not covered." if missing else ""), ""]
        failed = [(stage, title, lines_) for stage, title, _, ok_, lines_ in run.stages if not ok_]
        for stage, title, lines_ in failed:
            lines.append(f"- **{stage}** ({title}): " + " · ".join(l[5:] for l in lines_ if l.startswith("FAIL"))[:600])
        if failed:
            lines.append("")
    last = runs[-1][0] if runs else None
    if last:
        lines += ["## Stages of the last run", "", "| Stage | What | Time | Result |", "|---|---|---|---|"]
        for stage, title, seconds, ok, stage_lines in last.stages:
            checks = sum(l.startswith("ok") for l in stage_lines)
            lines.append(f"| {stage} | {title} | {seconds:.0f} s | {'pass' if ok else '**fail**'}{f', {checks} checks' if checks else ''} |")
    path.write_text("\n".join(lines) + "\n")
    return accepted


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--out")
    parser.add_argument("--only", default="")
    parser.add_argument("--trial", default="/data/ownstudio/try/2026-12-01_130227/home/setups/twist-setup-1")
    parser.add_argument("--report", default=str(ROOT / "docs/step-5-slice-3a-acceptance.md"))
    args = parser.parse_args()
    started = datetime.datetime.now()
    base = pathlib.Path(args.out or f"/data/ownstudio/build/acceptance/slice3a-{started:%Y-%m-%d_%H%M%S}")
    only = set(filter(None, args.only.split(",")))
    runs = []
    for n in range(1, args.runs + 1):
        print(f"=== run {n} of {args.runs} ({datetime.datetime.now():%H:%M})", flush=True)
        t = time.time()
        run, accepted, missing, commit = one_run(base / f"run-{n}", pathlib.Path(args.trial), only)
        runs.append((run, accepted, missing, commit))
        print(f"=== run {n}: {'accepted' if accepted else 'not accepted'} ({(time.time() - t) / 60:.0f} min)", flush=True)
        if not accepted:
            break
    report = pathlib.Path(args.report) if not only else base / "summary.md"
    accepted = summary(report, runs, args.runs, started)
    print(f"{('ACCEPTED' if not only else f'passed, {args.runs} runs of {args.only} only') if accepted else 'not accepted'}: {report}")
    return 0 if accepted else 1


if __name__ == "__main__":
    sys.exit(main())
