# Slice 3a acceptance, automated part

`tools/acceptance/slice3a.py --runs 3`, started 2026-12-16 19:07. Power was never switched on and no real board was linked: every stage that needs a board uses the storyboard's fake Twist. The bench session (calibrate V_LOW1, the capture sequence, the live bar during both, with power) is done with Luiz.

**Accepted: 3 clean runs in a row of 3.**

## Run 1: accepted

Commit `b7f0a18-dirty`, 67 stages, 1679 passing checks, 80 min, in `/data/ownstudio/build/acceptance/slice3a-w16b/run-1`.

## Run 2: accepted

Commit `b7f0a18-dirty`, 67 stages, 1679 passing checks, 80 min, in `/data/ownstudio/build/acceptance/slice3a-w16b/run-2`.

## Run 3: accepted

Commit `b7f0a18-dirty`, 67 stages, 1679 passing checks, 79 min, in `/data/ownstudio/build/acceptance/slice3a-w16b/run-3`.

## Stages of the last run

| Stage | What | Time | Result |
|---|---|---|---|
| unit | unit tests, app | 14 s | pass, 357 checks |
| python | unit tests, Python | 334 s | pass, 415 checks |
| step-new | nine steps: new | 29 s | pass, 4 checks |
| step-1 | nine steps: 1 | 47 s | pass, 11 checks |
| step-2 | nine steps: 2 | 23 s | pass, 4 checks |
| step-3 | nine steps: 3 | 27 s | pass, 6 checks |
| step-load | nine steps: load | 40 s | pass, 9 checks |
| step-4 | nine steps: 4 | 114 s | pass, 5 checks |
| index | code index of the built setup | 18 s | pass, 1 checks |
| step-6 | nine steps: 6 | 43 s | pass, 6 checks |
| step-7 | nine steps: 7 | 64 s | pass, 3 checks |
| step-w | nine steps: w | 21 s | pass, 1 checks |
| design | 8: sheets, sliders, Apply | 22 s | pass |
| timeline | 9: preview, restore, 200 moves | 208 s | pass |
| canvas-edit | #57 canvas edits and undo | 104 s | pass, 54 checks |
| builds | #58 second build on the trial's setup, real PlatformIO | 73 s | pass, 4 checks |
| examples | #59 example with files open, twice | 71 s | pass, 18 checks |
| reports | #60 reports as pages | 31 s | pass, 27 checks |
| words | #61 #63 #64 Lab, arrows, words, Cancel | 41 s | pass, 9 checks |
| code | #62 Code workbench | 137 s | pass, 17 checks |
| agents | #65 AI tab | 26 s | pass |
| look | #67 timeline look | 50 s | pass, 9 checks |
| pulsimgui | PulsimGui's Run uses control.cpp | 8 s | pass, 1 checks |
| menus | the menus are the map's | 24 s | pass |
| code-tools | hover, definition, colours | 54 s | pass, 8 checks |
| plant | the plant follows the canvas | 39 s | pass, 5 checks |
| offpath | off-path pass | 265 s | pass, 10 checks |
| v2 | V2 small things: examples, Apply comment, logo, Source Control | 38 s | pass, 26 checks |
| v3 | V3 what-if L and C, sensor gains | 77 s | pass, 35 checks |
| v4 | V4 values typed in the Inspector and on the nodes, ratings, undo | 68 s | pass, 44 checks |
| v5 | V5 the canvas shows what setup_routine() sets | 31 s | pass, 29 checks |
| v6 | V6 board settings written into setup_routine() | 56 s | pass, 47 checks |
| v8 | V8 the two-leg plant, the loads where the canvas wires them | 42 s | pass, 19 checks |
| v9 | V9 the simulator obeys setup_routine(), refusals with their sentence | 42 s | pass, 21 checks |
| v10 | V10 two checklists in the Lab, canvas tint and fidelity chips | 35 s | pass, 25 checks |
| v11 | V11 predicted, simulated, measured: the table and its sentences | 83 s | pass, 19 checks |
| v12 | V12 wiring diagram: labels follow the canvas, SVG, PDF, Edit in draw.io | 44 s | pass, 20 checks |
| v12-none | V12 wiring diagram with no draw.io installed | 43 s | pass, 18 checks |
| v13 | V13 branch lanes: preview, restore, rename, hide, switch | 39 s | pass, 22 checks |
| thread2 | slice 2's thread: canvas to code, code to canvas, predict, simulate, every refusal, lanes | 145 s | pass, 43 checks |
| offpath2 | slice 2 off the happy path: wrong values, runs cancelled, files gone, wiring, lanes | 155 s | pass, 37 checks |
| extensions | #48 Extensions view on Open VSX: the limits, an install that runs, a plugin host crash | 50 s | pass, 18 checks |
| file-watching | #56 a warning at start when there is no room to watch files, none with room | 62 s | pass, 3 checks |
| w0 | W0 Blockly: the Q289 look, a sequence in blocks | 58 s | pass |
| w2 | W2 the live bar: probes, last 10 s, during a run | 162 s | pass |
| w3 | W3 serial data link, power characters | 94 s | pass |
| w4 | W4 sequences: the palette's blocks, chips typed in place, Edit as Python | 50 s | pass |
| seq-120 | #120 a second sequence draws its blocks as the first | 33 s | pass |
| w17 | W17 the OwnTech logo while OwnStudio waits: start-up screen, status bar while flashing | 36 s | pass, 20 checks |
| w4-back | W4 sequences: back from Python, refusals | 40 s | pass |
| w4-run | W4 sequences: a run on the fake Twist, its record | 167 s | pass |
| w5 | W5 instrument drivers, or the person is asked | 69 s | pass |
| w6 | W6 calibrate sensors in five steps, the witness check | 50 s | pass |
| w7 | W7 requirement badges, requirements in a file | 28 s | pass, 27 checks |
| w8 | W8 the run guard: nothing disturbs a running board | 467 s | pass |
| w9 | W9 each sensor's calibration as the board publishes it | 35 s | pass, 19 checks |
| w11 | W11 the code reading | 33 s | pass, 24 checks |
| w16 | W16 Core's latched safety fault: seen before Run, Clear, a run the board stops | 94 s | pass, 23 checks |
| w12 | W12 serial commands both ways | 67 s | pass, 25 checks |
| w13 | W13 a serial capture and its tile | 40 s | pass, 27 checks |
| w14 | W14 names across panels | 39 s | pass, 27 checks |
| k1 | K1 signing in to the agents without a terminal | 27 s | pass, 12 checks |
| k2 | K2 the setup's skills: the AI tab's buttons, edited, Settings › Updates | 24 s | pass, 20 checks |
| k3 | K3 OwnStudio's tools for agents: point, build, record; flash and run refused | 24 s | pass, 20 checks |
| k4 | K4 Add skill… from GitHub (the stand-in): a choice, one dot, its source and licence | 21 s | pass, 14 checks |
| repair-107 | #107 a damaged PlatformIO module: the sentence, Repair, the build again | 27 s | pass, 11 checks |
| navigation | navigation: every workbench, tab and level, then 500 clicks | 106 s | pass |
