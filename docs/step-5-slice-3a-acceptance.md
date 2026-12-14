# Slice 3a acceptance, automated part

`tools/acceptance/slice3a.py --runs 3`, started 2026-12-13 01:55. Power was never switched on and no real board was linked: every stage that needs a board uses the storyboard's fake Twist. The bench session (calibrate V_LOW1, the capture sequence, the live bar during both, with power) is done with Luiz.

**Accepted: 3 clean runs in a row of 3.**

"-dirty" below is only `boards/twist/design/__pycache__/control_loop.cpython-312.pyc`, which the Python unit tests write again on each run; the source is commit `090589d`. The runs (01:55–05:28) started after 5 quiet minutes: no other heavy work on the computer (the Core-staging bench campaign ended before), load under 4, no PlatformIO or ARM compiler running.

## Run 1: accepted

Commit `090589d-dirty`, 60 stages, 1383 passing checks, 70 min, in `/data/ownstudio/build/acceptance/slice3a-w10/run-1`.

## Run 2: accepted

Commit `090589d-dirty`, 60 stages, 1383 passing checks, 70 min, in `/data/ownstudio/build/acceptance/slice3a-w10/run-2`.

## Run 3: accepted

Commit `090589d-dirty`, 60 stages, 1383 passing checks, 70 min, in `/data/ownstudio/build/acceptance/slice3a-w10/run-3`.

## Stages of the last run

| Stage | What | Time | Result |
|---|---|---|---|
| unit | unit tests, app | 12 s | pass, 303 checks |
| python | unit tests, Python | 248 s | pass, 289 checks |
| step-new | nine steps: new | 28 s | pass, 4 checks |
| step-1 | nine steps: 1 | 46 s | pass, 11 checks |
| step-2 | nine steps: 2 | 22 s | pass, 4 checks |
| step-3 | nine steps: 3 | 26 s | pass, 6 checks |
| step-load | nine steps: load | 38 s | pass, 9 checks |
| step-4 | nine steps: 4 | 104 s | pass, 5 checks |
| index | code index of the built setup | 17 s | pass, 1 checks |
| step-6 | nine steps: 6 | 41 s | pass, 6 checks |
| step-7 | nine steps: 7 | 61 s | pass, 3 checks |
| step-w | nine steps: w | 20 s | pass, 1 checks |
| design | 8: sheets, sliders, Apply | 20 s | pass |
| timeline | 9: preview, restore, 200 moves | 191 s | pass |
| canvas-edit | #57 canvas edits and undo | 103 s | pass, 54 checks |
| builds | #58 second build on the trial's setup, real PlatformIO | 67 s | pass, 4 checks |
| examples | #59 example with files open, twice | 70 s | pass, 18 checks |
| reports | #60 reports as pages | 30 s | pass, 27 checks |
| words | #61 #63 #64 Lab, arrows, words, Cancel | 40 s | pass, 9 checks |
| code | #62 Code workbench | 136 s | pass, 17 checks |
| agents | #65 AI tab | 25 s | pass |
| look | #67 timeline look | 49 s | pass, 9 checks |
| pulsimgui | PulsimGui's Run uses control.cpp | 7 s | pass, 1 checks |
| menus | the menus are the map's | 23 s | pass |
| code-tools | hover, definition, colours | 54 s | pass, 8 checks |
| plant | the plant follows the canvas | 38 s | pass, 5 checks |
| offpath | off-path pass | 254 s | pass, 11 checks |
| v2 | V2 small things: examples, Apply comment, logo, Source Control | 37 s | pass, 26 checks |
| v3 | V3 what-if L and C, sensor gains | 75 s | pass, 35 checks |
| v4 | V4 values typed in the Inspector and on the nodes, ratings, undo | 68 s | pass, 44 checks |
| v5 | V5 the canvas shows what setup_routine() sets | 30 s | pass, 29 checks |
| v6 | V6 board settings written into setup_routine() | 54 s | pass, 47 checks |
| v8 | V8 the two-leg plant, the loads where the canvas wires them | 40 s | pass, 19 checks |
| v9 | V9 the simulator obeys setup_routine(), refusals with their sentence | 40 s | pass, 21 checks |
| v10 | V10 two checklists in the Lab, canvas tint and fidelity chips | 34 s | pass, 25 checks |
| v11 | V11 predicted, simulated, measured: the table and its sentences | 77 s | pass, 19 checks |
| v12 | V12 wiring diagram: labels follow the canvas, SVG, PDF, Edit in draw.io | 42 s | pass, 20 checks |
| v12-none | V12 wiring diagram with no draw.io installed | 41 s | pass, 18 checks |
| v13 | V13 branch lanes: preview, restore, rename, hide, switch | 38 s | pass, 22 checks |
| thread2 | slice 2's thread: canvas to code, code to canvas, predict, simulate, every refusal, lanes | 138 s | pass, 42 checks |
| offpath2 | slice 2 off the happy path: wrong values, runs cancelled, files gone, wiring, lanes | 136 s | pass, 37 checks |
| extensions | #48 Extensions view on Open VSX: the limits, an install that runs, a plugin host crash | 48 s | pass, 18 checks |
| file-watching | #56 a warning at start when there is no room to watch files, none with room | 60 s | pass, 3 checks |
| w0 | W0 Blockly: the Q289 look, a sequence in blocks | 55 s | pass |
| w2 | W2 the live bar: probes, last 10 s, during a run | 158 s | pass |
| w3 | W3 serial data link, power characters | 92 s | pass |
| w4 | W4 sequences: the palette's blocks, chips typed in place, Edit as Python | 47 s | pass |
| w4-back | W4 sequences: back from Python, refusals | 37 s | pass |
| w4-run | W4 sequences: a run on the fake Twist, its record | 163 s | pass |
| w5 | W5 instrument drivers, or the person is asked | 67 s | pass |
| w6 | W6 calibrate sensors in five steps, the witness check | 39 s | pass |
| w7 | W7 requirement badges, requirements in a file | 26 s | pass, 27 checks |
| w8 | W8 the run guard: nothing disturbs a running board | 465 s | pass |
| w9 | W9 each sensor's calibration as the board publishes it | 29 s | pass, 12 checks |
| w11 | W11 the code reading | 30 s | pass, 24 checks |
| w12 | W12 serial commands both ways | 64 s | pass, 25 checks |
| w13 | W13 a serial capture and its tile | 37 s | pass, 27 checks |
| w14 | W14 names across panels | 36 s | pass, 27 checks |
| repair-107 | #107 a damaged PlatformIO module: the sentence, Repair, the build again | 26 s | pass, 11 checks |
| navigation | navigation: every workbench, tab and level, then 500 clicks | 100 s | pass |

## The bench session with Luiz (2026-12-14)

Twist …002E (584350030047002E), supply 24 V with a 3 A limit, 10 Ω (80 W) on LOW1, multimeter on LOW1. Firmware: the buck example of `ownstudio/buck-extras` on Core-staging `feat/calibration-metadata` (f459d51), built and uploaded from the app. Luiz switched the power on at each dialog.

| Step | Result |
|---|---|
| Calibrate V_LOW1 | Done, witness check passed: at 4 V the meter read 3.369 V and the board 3.366 V. The factory calibration read 2.52 V where the meter read 2.01 V (0.5 V off). **Not accurate enough yet**: the three points spanned about 50 ADC counts (0.045 V per count), so the gain moved between runs (0.04445, 0.04467, 0.04702); at 12 V the meter read 11.68 V where the board read 11.98 V. Follow-up in W6 (#92): the resistor's rating on the canvas (points up to about 14 V), a minimum span, the tolerance in counts. |
| Capture: reference step | Done, twice in a row after the firmware fix: 10 V to 11.98 V, rise 29 ms, no overshoot, I_LOW1 up to 1.33 A. |
| The live bar during both | Shown during the calibration points and the captures ("from the run"). |
| Reading rate with the converter switching | 101 reads of the Measurements group per second while switching at 10 V (112 with the converter off), none failed; read time median 9.9 ms, slowest 11.1 ms. The live bar reads at 10 Hz. |

**Found and fixed in the session** (each with a test that failed first):

- Calibrate sensors offered no sensor: a real board answers `?Sensors` with each sub-group as null (ac467c3).
- The points never settled with "2 s within 0.01 V": steady now means the 1 s average moves under 0.02 V, and the board's value is the 2 s average (dc55305).
- The restart before the witness check failed twice: the board left USB mid-answer (98ef02c), then the new link read answers queued from earlier attempts (e09fec5).
- "Start calibration"; every dialog's message one sentence per line, at most a third of the window wide (dc55305).
- The example's PI kept its state between power-ons: the second capture started at the last run's duty on an empty output capacitor, Core's I1_LOW comparator tripped and latched, and every later run was refused (the board's console said so; the Lab did not). The PI now starts from zero at each power-on and its duty is capped at 0.9 (examples 10bdea5).

**Opened from the session**: W15 shorter Lab and calibration screens (#117), W16 Core's safety faults in the Lab (#118), a run that says passed when it only recorded (#119), a new sequence's blocks drawn as rows (#120); a Core-staging issue to read and clear a latched fault over ThingSet (drafted).
