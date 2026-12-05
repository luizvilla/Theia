#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1
"""Slice 2's acceptance, in one command (V14, #82): three clean runs in a row, then the report.

    tools/acceptance/slice2.py [--runs 3] [--out DIR] [--only STAGE,...] [--report FILE]

Each run is slice 1's acceptance (every stage of slice1.py: the nine steps, the trial's remarks, slice 2's ticket
tests V2-V13), then slice 2's thread in one window (thread2-test.mjs: edit on the canvas, the code follows; edit in
the code, the canvas follows; predict, simulate; every refusal; lanes) and slice 2's off-path pass (offpath2-test.mjs).
The runs stop at the first that is not accepted. Never switches power on: the powered capture and the 20 minutes at
the bench are done with Luiz. Each run's copies are deleted once it is judged (5 GB each); logs, screenshots and
report.md stay. Writes the summary to --report (docs/step-5-slice-2-acceptance.md); exit status 0 means accepted.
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

ROOT = slice1.ROOT


def slice2_stages(run, trial):
    """Slice 1's stages, then slice 2's thread and its off-path pass, each on a copy of the trial with today's plant."""
    out = slice1.stages(run, trial)

    def today(stage):
        folder = run.copy(stage, trial=trial)
        for path in (folder / ".git/ownstudio-board", folder / ".pio/ownstudio/manifest.json"):
            path.unlink(missing_ok=True)
        for name in ("twist_buck.pulsim", "control_block.cpp"):
            shutil.copy2(ROOT / "boards/twist/plant" / name, folder / "ownstudio/plant" / name)
        subprocess.run(["git", "-C", str(folder), "add", "-A", "ownstudio/plant"], check=True)
        subprocess.run(["git", "-C", str(folder), "-c", "user.name=acceptance", "-c", "user.email=acceptance@ownstudio",
                        "commit", "-qm", "the board's plant of today (two legs)"], check=True)
        return folder
    for stage, title, script, timeout in (
            ("thread2", "slice 2's thread: canvas to code, code to canvas, predict, simulate, every refusal, lanes", "thread2-test.mjs", 1800),
            ("offpath2", "slice 2 off the happy path: wrong values, runs cancelled, files gone, wiring, lanes", "offpath2-test.mjs", 2400),
            ("extensions", "#48 Extensions view on Open VSX: the limits, an install that runs, a plugin host crash", "extensions-test.mjs", 900)):
        out.append((stage, (lambda stage, title, script, timeout: lambda: (lambda folder: run.app(
            stage, title, script, folder, folder, run.shots, timeout=timeout))(today(stage)))(stage, title, script, timeout)))
    # #56: the start-up warning with no room to watch files, and none with room (each in a user namespace of its own:
    # the user's other programs lose no inotify instance).
    out.append(("file-watching", lambda: run.command(
        "file-watching", "#56 a warning at start when there is no room to watch files, none with room",
        [str(ROOT / "tools/storyboard-shots/file-watching-test.sh"), str(run.port + 50), str(today("file-watching")), str(run.shots)], None, 900)))
    return out


def one_run(out, trial, only):
    run = slice1.Run(out, None)
    for stage, action in slice2_stages(run, trial):
        if only and stage not in only:
            continue
        try:
            action()
        except Exception as error:  # noqa: BLE001 - a stage that cannot start is a failed stage
            run.stages.append((stage, "could not start", 0.0, False, [f"FAIL {error}"]))
            print(f"FAIL {stage:14} could not start: {error}", flush=True)
    table, missing = slice1.remarks(run)
    # With --only, a run passes on its stages alone (the trial's remarks need every stage); it is never "accepted".
    accepted = bool(run.stages) and all(ok for _, _, _, ok, _ in run.stages) and (bool(only) or not missing)
    commit = subprocess.run(["git", "-C", str(ROOT), "describe", "--always", "--dirty"], capture_output=True, text=True).stdout.strip()
    slice1.report(run, table, commit, accepted, os.getloadavg())
    for folder in (out / "copies", out / "scratch", out / "home"):
        shutil.rmtree(folder, ignore_errors=True)
    return run, accepted, missing, commit


def summary(path, runs, wanted, started):
    clean = sum(1 for _, accepted, _, _ in runs if accepted)
    accepted = clean == wanted and len(runs) == wanted
    lines = ["# Slice 2 acceptance, automated part", "",
             f"`tools/acceptance/slice2.py --runs {wanted}`, started {started:%Y-%m-%d %H:%M}. Power was never switched on: "
             "the board in the capture stages is the storyboard's fake Twist. The powered capture and the 20 minutes at the bench "
             "(Q249) are done with Luiz.", "",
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
        lines += ["", "## Slice 2's thread and off-path pass, as the last run saw them", ""]
        for stage in ("thread2", "offpath2"):
            found = next((l for s, _, _, _, l in last.stages if s == stage), None)
            if found:
                lines += [f"### {stage}", "", "```", *[l for l in found if l.startswith(("ok", "FAIL"))], "```", ""]
    path.write_text("\n".join(lines) + "\n")
    return accepted


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--out")
    parser.add_argument("--only", default="")
    parser.add_argument("--trial", default="/data/ownstudio/try/2026-12-01_130227/home/setups/twist-setup-1")
    parser.add_argument("--report", default=str(ROOT / "docs/step-5-slice-2-acceptance.md"))
    args = parser.parse_args()
    started = datetime.datetime.now()
    base = pathlib.Path(args.out or f"/data/ownstudio/build/acceptance/slice2-{started:%Y-%m-%d_%H%M%S}")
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
