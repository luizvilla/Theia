# Slice 1 acceptance (2026-12-02)

Luiz's trial of 2026-12-01 ([notes](design/trial-2026-12-01-notes.md)) ended "much better, but still a little far from the goal". Round 31 turned its remarks into eleven tickets and replaced a second retest by Luiz with an automated run (Q238). This is that run's report.

**Result: slice 1 accepted by the automated run** — four complete runs in a row on 2026-12-02 (3, 4, 5 and 6), the upload to a Twist included. Power was never switched on.

Command, from the repository (needs the app built, PlatformIO, the examples on `ownstudio/buck-extras`, and Xvfb; the app never shows on screen):

```sh
OWNSTUDIO_PYTHON=$PWD/app/python/.venv/bin/python tools/acceptance/slice1.py --board <Twist serial>
```

It makes a fresh OwnStudio home, does the nine steps through the app (`f14-steps.mjs`), runs one check per remark of the trial ([remarks.json](../tools/acceptance/remarks.json)), the off-path pass, and the unit tests, then writes `report.md` with a line per stage and per remark. Exit status 0 means accepted. A remark with no passing check fails the run.

## Runs

| Run | Commit | Result | Restores: median / p95 / slowest |
|---|---|---|---|
| 1 | 9d1819c and before | 23 of 26 stages; three fixed (below) | — |
| 2 | 9d1819c | one check: one restore of 200 took 2.7 s (limit 2 s) at load 5 | 767 / 2135 / 2705 ms |
| 3 | 9d1819c | **accepted** | 702 / 831 / 970 ms |
| 4 | 9d1819c | **accepted** | 708 / 840 / 967 ms |
| 5 | 9d1819c | **accepted** | 713 / 871 / 1035 ms |
| 6 | 9af806b, merged with slice 2's documents | **accepted** | 714 / 954 / 1075 ms |

Runs 3–5 used the build check on a fresh setup; it moved onto a copy of the trial's setup after, because only there did the old build recompile everything (below). Run 6 includes it.

Restore speed, old and new builds back to back on the same setup (50 restores and returns each, run in turn): new 739–791 ms median, slowest under 1 s; old 776–779 ms median. The slowest restore varies with whatever else the computer is doing; S7's 2 s holds on a quiet machine.

## What was fixed

| Ticket | What changed |
|---|---|
| [#57](https://github.com/luizvilla/Theia/issues/57) Canvas edits | Delete key and right-click Delete for parts and wires; a wire moves by dragging the part's port or the wire's end; Ctrl+Z / Ctrl+Y act on the surface that has the focus (canvas, Design sheet, editor); Apply and loading an example offer Undo in their notification, a restore offers it too and keeps Back to latest; LOW2's port fills when wired |
| [#58](https://github.com/luizvilla/Theia/issues/58) Builds | The app put Core's `CMakeLists.txt` back after each build; PlatformIO rewrote it, CMake reconfigured and all 347 files were compiled again. PlatformIO's version is now kept with its time. The build identity goes only into the files that carry it, as a dependency, so a fast build cannot keep an old identity. On the trial's setup: 61 s from zero, then 10 s and 0 files without a change, 12 s and 3 files after a one-line change |
| [#59](https://github.com/luizvilla/Theia/issues/59) Examples | Loading an example saves the editors first, then every open editor reloads and editors of files that are gone close; the old build also lost unsaved edits. The picker shows each example's description |
| [#60](https://github.com/luizvilla/Theia/issues/60) Reports | Open as pages in the centre, with Open in browser. A record with only information lines says Recorded, not PASS |
| [#61](https://github.com/luizvilla/Theia/issues/61) Lab | Panels, data objects and tests show only where the setup has them. With HIGH absent, Outputs is not green |
| [#62](https://github.com/luizvilla/Theia/issues/62) Code | Show fewer files where Show all files was; colours for every file type (Markdown, shell, make, HTML, XML, JavaScript bundled; devicetree, CMake, Kconfig grammars); Ctrl+click on a compiler error opens the line; definitions in their own tab; completion shows the hover's sections; no inlay hints; Ctrl+Alt+B / U / L; no "clangd: idle". Also: after Clean, main.cpp no longer turns red until a build |
| [#63](https://github.com/luizvilla/Theia/issues/63) Inside view | Arrow heads drawn (they were declared, but a style rule hid them); energy from the power block to the feeder, then to the three others |
| [#64](https://github.com/luizvilla/Theia/issues/64) Words | No slice names on screen; "not available yet" items greyed out; a cancelled simulation is not an error; the Design sheets' Python documented function by function |
| [#65](https://github.com/luizvilla/Theia/issues/65) AI | The power token is explained before its limit; `ownstudio-simulate` and `ownstudio-python` exist in the agents' shells (they run in both sandboxes and file a record); AGENTS.md names them |
| [#67](https://github.com/luizvilla/Theia/issues/67) Timeline | A2 of round 36: icons in rings, solid yellow where you are, dashed yellow where a branch leaves, bursts of moves as one event with their count; notifications now stay above the strip (they covered Back to latest) |

Found by the off-path pass and fixed: opening a Design sheet's Python showed "Activating plugin 'BasedPyright' failed"; a cancelled editor request was thrown as an error. Found while building: a branch switch made right before a canvas change was filed as a PulsimGui save.

## Every check can fail

The checks, run on the build Luiz tested (`b6a54af`, the same setups):

| Check | Old build |
|---|---|
| canvas-edit | the test cannot even start (no way to delete) |
| example-editors | 8 of 14 fail; unsaved text lost |
| report | 14 fail: HTML source in an editor |
| trial-words | 6 fail: data objects button, red Cancel, no arrow heads, slice names |
| code-remarks | 13 fail |
| timeline-look | 6 fail |
| offpath | fails (the two problems above) |
| second build on the trial's setup | 347 files and 61 s every time |

## PulsimGui's Run uses control.cpp

Luiz could not tell (step 6). OwnStudio's PulsimGui backend, run as its Run button does: the same Kp twice gives the same trace; ten times Kp moves V_LOW1 by up to 8.7 V. (`tools/acceptance/pulsimgui_gain.py`)

## Not covered

- **How it looks.** The screenshots of each run are in its folder (`/data/ownstudio/build/acceptance/run-*/shots`); the checks only say that things are there and work.
- **Power.** The powered capture was Luiz's on 2026-12-01. The capture's control and power handling did not change; its record now says Recorded instead of PASS, and its report opens as a page, both checked on the fake board. One capture at the next bench session confirms it.
- **The upload on the bench Twist …002E.** The upload ran on the Twist …0046 connected to the development computer, supply off, with Luiz's yes: built, flashed, "firmware matches".
- Moved to slice 2 and later, as decided in round 31: value editing (V4), simulation checklist (V10), predicted step (V1), useful metrics (V11), L and C in the power block (V3), the source control view (V2), a sheet per block (later), gauges and widgets (slice 3).
