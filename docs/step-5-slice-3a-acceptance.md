# Slice 3a acceptance, automated part

`tools/acceptance/slice3a.py --runs 3`, started 2026-12-15 04:04. Power was never switched on and no real board was linked: every stage that needs a board uses the storyboard's fake Twist. The bench session (calibrate V_LOW1, the capture sequence, the live bar during both, with power) is done with Luiz.

**Not accepted: 2 clean runs in a row of 3.**

Notes on the night of 2026-12-15:
- Examples: as on 2026-12-13, `OWNSTUDIO_EXAMPLES=/data/ownstudio/build/examples-pre-w9`. Today's buck example needs Core-staging's calibration metadata, which the released Core lacks.
- Fixed in earlier attempts the same night: offpath2 read the checklist rows from before W15 (`d23a05d`); a failed witness check could not put the old values back while the board link was returning (`deeec37`).
- Run 3's v3 failure: the typed 83.1 µH never reached setup.yaml, and every later check of the stage followed from it (561 s instead of 74). v3 then passed 5 runs of 5 alone (`/data/ownstudio/build/acceptance/v3-retry`). Not explained yet.

## Run 1: accepted

Commit `deeec37-dirty`, 62 stages, 1522 passing checks, 74 min, in `/data/ownstudio/build/acceptance/night-3a-2026-12-15c/run-1`.

## Run 2: accepted

Commit `deeec37-dirty`, 62 stages, 1522 passing checks, 74 min, in `/data/ownstudio/build/acceptance/night-3a-2026-12-15c/run-2`.

## Run 3: not accepted

Commit `deeec37-dirty`, 62 stages, 1507 passing checks, 82 min, in `/data/ownstudio/build/acceptance/night-3a-2026-12-15c/run-3`.

- **v3** (V3 what-if L and C, sensor gains): typing 83.1 µH writes it on the Twist (setup.yaml L = 0.000032999999999999996) · the sheet says it is a what-if: "undefined" · the Twist on the canvas marks it: "undefined" ·   in violet · the Inspector names the board's value: "" ·   and offers to go back to it · the record files the what-if: {"v_high_V":29.9,"source_limit_A":1,"load_ohm":10,"kp":0.000215,"ti_s":0.0000182,"inductance_H":0.000032999999999999996,"capacitance_F":0.0000141,"reference_from_V":10,"reference_to_V":12,"sample_period_s":0.0001} · the result says it first (child undefined, conditions at undefined) ·   "undefined" · con

## Stages of the last run

| Stage | What | Time | Result |
|---|---|---|---|
| unit | unit tests, app | 13 s | pass, 337 checks |
| python | unit tests, Python | 315 s | pass, 374 checks |
| step-new | nine steps: new | 28 s | pass, 4 checks |
| step-1 | nine steps: 1 | 46 s | pass, 11 checks |
| step-2 | nine steps: 2 | 22 s | pass, 4 checks |
| step-3 | nine steps: 3 | 26 s | pass, 6 checks |
| step-load | nine steps: load | 39 s | pass, 9 checks |
| step-4 | nine steps: 4 | 113 s | pass, 5 checks |
| index | code index of the built setup | 17 s | pass, 1 checks |
| step-6 | nine steps: 6 | 42 s | pass, 6 checks |
| step-7 | nine steps: 7 | 62 s | pass, 3 checks |
| step-w | nine steps: w | 20 s | pass, 1 checks |
| design | 8: sheets, sliders, Apply | 21 s | pass |
| timeline | 9: preview, restore, 200 moves | 197 s | pass |
| canvas-edit | #57 canvas edits and undo | 103 s | pass, 54 checks |
| builds | #58 second build on the trial's setup, real PlatformIO | 69 s | pass, 4 checks |
| examples | #59 example with files open, twice | 70 s | pass, 18 checks |
| reports | #60 reports as pages | 30 s | pass, 27 checks |
| words | #61 #63 #64 Lab, arrows, words, Cancel | 41 s | pass, 9 checks |
| code | #62 Code workbench | 136 s | pass, 17 checks |
| agents | #65 AI tab | 26 s | pass |
| look | #67 timeline look | 50 s | pass, 9 checks |
| pulsimgui | PulsimGui's Run uses control.cpp | 8 s | pass, 1 checks |
| menus | the menus are the map's | 23 s | pass |
| code-tools | hover, definition, colours | 54 s | pass, 8 checks |
| plant | the plant follows the canvas | 38 s | pass, 5 checks |
| offpath | off-path pass | 264 s | pass, 10 checks |
| v2 | V2 small things: examples, Apply comment, logo, Source Control | 38 s | pass, 26 checks |
| v3 | V3 what-if L and C, sensor gains | 561 s | **fail**, 20 checks |
| v4 | V4 values typed in the Inspector and on the nodes, ratings, undo | 68 s | pass, 44 checks |
| v5 | V5 the canvas shows what setup_routine() sets | 30 s | pass, 29 checks |
| v6 | V6 board settings written into setup_routine() | 54 s | pass, 47 checks |
| v8 | V8 the two-leg plant, the loads where the canvas wires them | 41 s | pass, 19 checks |
| v9 | V9 the simulator obeys setup_routine(), refusals with their sentence | 40 s | pass, 21 checks |
| v10 | V10 two checklists in the Lab, canvas tint and fidelity chips | 35 s | pass, 25 checks |
| v11 | V11 predicted, simulated, measured: the table and its sentences | 79 s | pass, 19 checks |
| v12 | V12 wiring diagram: labels follow the canvas, SVG, PDF, Edit in draw.io | 43 s | pass, 20 checks |
| v12-none | V12 wiring diagram with no draw.io installed | 42 s | pass, 18 checks |
| v13 | V13 branch lanes: preview, restore, rename, hide, switch | 38 s | pass, 22 checks |
| thread2 | slice 2's thread: canvas to code, code to canvas, predict, simulate, every refusal, lanes | 140 s | pass, 43 checks |
| offpath2 | slice 2 off the happy path: wrong values, runs cancelled, files gone, wiring, lanes | 152 s | pass, 37 checks |
| extensions | #48 Extensions view on Open VSX: the limits, an install that runs, a plugin host crash | 52 s | pass, 18 checks |
| file-watching | #56 a warning at start when there is no room to watch files, none with room | 61 s | pass, 3 checks |
| w0 | W0 Blockly: the Q289 look, a sequence in blocks | 56 s | pass |
| w2 | W2 the live bar: probes, last 10 s, during a run | 160 s | pass |
| w3 | W3 serial data link, power characters | 93 s | pass |
| w4 | W4 sequences: the palette's blocks, chips typed in place, Edit as Python | 48 s | pass |
| seq-120 | #120 a second sequence draws its blocks as the first | 32 s | pass |
| w17 | W17 the OwnTech logo while OwnStudio waits: start-up screen, status bar while flashing | 35 s | pass, 20 checks |
| w4-back | W4 sequences: back from Python, refusals | 38 s | pass |
| w4-run | W4 sequences: a run on the fake Twist, its record | 165 s | pass |
| w5 | W5 instrument drivers, or the person is asked | 68 s | pass |
| w6 | W6 calibrate sensors in five steps, the witness check | 46 s | pass |
| w7 | W7 requirement badges, requirements in a file | 27 s | pass, 27 checks |
| w8 | W8 the run guard: nothing disturbs a running board | 466 s | pass |
| w9 | W9 each sensor's calibration as the board publishes it | 30 s | pass, 12 checks |
| w11 | W11 the code reading | 31 s | pass, 24 checks |
| w12 | W12 serial commands both ways | 65 s | pass, 25 checks |
| w13 | W13 a serial capture and its tile | 38 s | pass, 27 checks |
| w14 | W14 names across panels | 37 s | pass, 27 checks |
| repair-107 | #107 a damaged PlatformIO module: the sentence, Repair, the build again | 26 s | pass, 11 checks |
| navigation | navigation: every workbench, tab and level, then 500 clicks | 102 s | pass |
