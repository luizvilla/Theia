#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1
"""Slice 3b's acceptance, automated part, in one command (L7, #115): three clean runs in a row, then the report.

    tools/acceptance/slice3b.py [--runs 3] [--out DIR] [--only STAGE,...] [--report FILE]

Each run is slice 3a's acceptance (slice 1's and slice 2's stages, slice 3a's units; the regression), then each
slice 3b unit's window test on the stand-in GitHub (bare repositories on disk and the fake of GitHub's API, Q347:
L1 libraries, L2 updates, L3 sign-in and Sharing, L4 People and the gallery, L5 Get them, L6 Edit a library and
Propose), then the navigation test. The runs stop at the first that is not accepted. Never switches power on, never
links a real board, never touches the real GitHub: the session on the real GitHub (sign in, Share private, Invite a
second account, open it from that account's gallery, Get them, Q353) is done with Luiz. Writes the summary to
--report (docs/step-5-slice-3b-acceptance.md); exit status 0 means accepted.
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
import slice3a  # noqa: E402

ROOT = slice1.ROOT
SHOTS = ROOT / "tools/storyboard-shots"
UNITS = [("l1", "L1 libraries pinned, Settings › Libraries"), ("l2", "L2 Settings › Updates: Core and the libraries"),
         ("l3", "L3 sign-in by device flow, Settings › Sharing"), ("l4", "L4 Settings › People, Open from GitHub…"),
         ("l5", "L5 Get them: a colleague's new dots"), ("l6", "L6 Edit a library, Propose to OwnTech…")]


def slice3b_stages(run, trial):
    """Slice 3a's stages (navigation kept last), with slice 3b's units before it."""
    out = slice3a.slice3a_stages(run, trial)
    navigation = [s for s in out if s[0] == "navigation"]
    out = [s for s in out if s[0] != "navigation"]

    def unit(name, title):
        def action():
            run.port += 1
            return run.command(f"3b-{name}", title, [str(SHOTS / "settings-3b-test.sh"), name, str(run.port)],
                               env={"OWNSTUDIO_SCRATCH": str(run.out / "scratch"), "SHOT_DIR": str(run.shots)}, timeout=900)
        return action

    return out + [(f"3b-{name}", unit(name, title)) for name, title in UNITS] + navigation


def one_run(out, trial, only):
    run = slice1.Run(out, None)
    for stage, action in slice3b_stages(run, trial):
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
    for folder in (out / "copies", out / "scratch", out / "home"):
        shutil.rmtree(folder, ignore_errors=True)
    return run, accepted, missing, commit


def summary(path, runs, wanted, started):
    clean = sum(1 for _, accepted, _, _ in runs if accepted)
    accepted = clean == wanted and len(runs) == wanted
    lines = ["# Slice 3b acceptance, automated part", "",
             f"`tools/acceptance/slice3b.py --runs {wanted}`, started {started:%Y-%m-%d %H:%M}. Power was never switched on, no real "
             "board was linked and the real GitHub was never used: slice 3b's units ran on the stand-in GitHub (bare repositories "
             "on disk, a fake of GitHub's API). The session on the real GitHub (sign in, Share private, Invite a second account, "
             "open it from that account's gallery, Get them) is done with Luiz.", "",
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
    parser.add_argument("--report", default=str(ROOT / "docs/step-5-slice-3b-acceptance.md"))
    args = parser.parse_args()
    started = datetime.datetime.now()
    base = pathlib.Path(args.out or f"/data/ownstudio/build/acceptance/slice3b-{started:%Y-%m-%d_%H%M%S}")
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
