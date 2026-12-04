# Slice 2 acceptance, automated part

`tools/acceptance/slice2.py --runs 3`, started 2026-12-04 19:06. Power was never switched on: the board in the capture stages is the storyboard's fake Twist. The powered capture and the 20 minutes at the bench (Q249) are done with Luiz.

**Accepted: 3 clean runs in a row of 3.**

## Run 1: accepted

Commit `abe5a14-dirty`, 41 stages, 1020 passing checks, 43 min, in `/data/ownstudio/build/slice2/v14/run-1`.

## Run 2: accepted

Commit `abe5a14-dirty`, 41 stages, 1020 passing checks, 43 min, in `/data/ownstudio/build/slice2/v14/run-2`.

## Run 3: accepted

Commit `abe5a14-dirty`, 41 stages, 1020 passing checks, 43 min, in `/data/ownstudio/build/slice2/v14/run-3`.

## Stages of the last run

| Stage | What | Time | Result |
|---|---|---|---|
| unit | unit tests, app | 10 s | pass, 216 checks |
| python | unit tests, Python | 226 s | pass, 191 checks |
| step-new | nine steps: new | 28 s | pass, 4 checks |
| step-1 | nine steps: 1 | 46 s | pass, 11 checks |
| step-2 | nine steps: 2 | 22 s | pass, 4 checks |
| step-3 | nine steps: 3 | 25 s | pass, 6 checks |
| step-load | nine steps: load | 38 s | pass, 9 checks |
| step-4 | nine steps: 4 | 102 s | pass, 5 checks |
| index | code index of the built setup | 35 s | pass, 1 checks |
| step-6 | nine steps: 6 | 41 s | pass, 6 checks |
| step-7 | nine steps: 7 | 61 s | pass, 3 checks |
| step-w | nine steps: w | 20 s | pass, 1 checks |
| design | 8: sheets, sliders, Apply | 20 s | pass |
| timeline | 9: preview, restore, 200 moves | 184 s | pass |
| canvas-edit | #57 canvas edits and undo | 103 s | pass, 54 checks |
| builds | #58 second build on the trial's setup, real PlatformIO | 69 s | pass, 4 checks |
| examples | #59 example with files open, twice | 70 s | pass, 18 checks |
| reports | #60 reports as pages | 30 s | pass, 27 checks |
| words | #61 #63 #64 Lab, arrows, words, Cancel | 40 s | pass, 9 checks |
| code | #62 Code workbench | 136 s | pass, 17 checks |
| agents | #65 AI tab | 25 s | pass |
| look | #67 timeline look | 49 s | pass, 9 checks |
| pulsimgui | PulsimGui's Run uses control.cpp | 7 s | pass, 1 checks |
| menus | the menus are the map's | 23 s | pass |
| code-tools | hover, definition, colours | 53 s | pass, 8 checks |
| plant | the plant follows the canvas | 38 s | pass, 5 checks |
| offpath | off-path pass | 255 s | pass, 11 checks |
| v2 | V2 small things: examples, Apply comment, logo, Source Control | 37 s | pass, 26 checks |
| v3 | V3 what-if L and C, sensor gains | 75 s | pass, 35 checks |
| v4 | V4 values typed in the Inspector and on the nodes, ratings, undo | 68 s | pass, 44 checks |
| v5 | V5 the canvas shows what setup_routine() sets | 31 s | pass, 29 checks |
| v6 | V6 board settings written into setup_routine() | 48 s | pass, 45 checks |
| v8 | V8 the two-leg plant, the loads where the canvas wires them | 40 s | pass, 19 checks |
| v9 | V9 the simulator obeys setup_routine(), refusals with their sentence | 40 s | pass, 21 checks |
| v10 | V10 two checklists in the Lab, canvas tint and fidelity chips | 34 s | pass, 25 checks |
| v11 | V11 predicted, simulated, measured: the table and its sentences | 76 s | pass, 17 checks |
| v12 | V12 wiring diagram: labels follow the canvas, SVG, PDF, Edit in draw.io | 42 s | pass, 20 checks |
| v12-none | V12 wiring diagram with no draw.io installed | 41 s | pass, 18 checks |
| v13 | V13 branch lanes: preview, restore, rename, hide, switch | 36 s | pass, 22 checks |
| thread2 | slice 2's thread: canvas to code, code to canvas, predict, simulate, every refusal, lanes | 139 s | pass, 42 checks |
| offpath2 | slice 2 off the happy path: wrong values, runs cancelled, files gone, wiring, lanes | 136 s | pass, 37 checks |

## Slice 2's thread and off-path pass, as the last run saw them

### thread2

```
ok   the Lab: both checklists, Experiment selected, the Simulation list all green (Circuit · 30 V on HIGH, 10 Ω on LOW1, 33 Ω on LOW2 / Control code · control.cpp compiles / Settings · 200 kHz, 100 ns, 100 µs / Coverage · all the code uses is simulated / Procedure · Capture: reference step · ready)
ok   "Wiring diagram" under the Experiment checklist
ok     the trial's: buck, a load on each leg, Supply 30 V · limit 1 A | Load 10 Ω on LOW1 | Load 33 Ω on LOW2
ok   inside the Twist, the Driver's dead time: the board's 100 ns (100 ns)
ok   typed 200: setup_routine() has the line, saved
ok     the Simulation checklist takes it: Settings · 200 kHz, 200 ns, 100 µs
ok     and the simulator ({"period_us":100.0,"khz":200.0,"dead_ns":[200,200]})
ok   the line's link opens main.cpp on line 116
ok     typed 150, not saved: the file still has 200
ok     Ctrl+S saves it
ok     the Inspector follows: 150 ns, main.cpp:116
ok     and the checklist: Settings · 200 kHz, 150 ns, 100 µs
ok     and the simulator ({"period_us":100.0,"khz":200.0,"dead_ns":[150,150]})
ok   the source set to 24 V: Circuit · 24 V on HIGH, 10 Ω on LOW1, 33 Ω on LOW2
ok     the wiring diagram follows: Supply 24 V · limit 1 A | Load 10 Ω on LOW1 | Load 33 Ω on LOW2
ok   Design: L 45.8 µH is a what-if: "What-if: L 45.8 µH. The Twist on the bench has 33 µH, so only predictions and simulations follow it."
ok     the Twist on the canvas marks it: "L per leg45.8 µH ≠ 33 µH"
ok   Simulate: the result has ["predicted","simulated"] (51 s)
ok     it says it used the what-if: Simulated with a what-if: L 45.8 µH (the board has 33 µH).
ok     it ran at the canvas's 24 V and the what-if L (24 V, 0.000045799999999999995 H)
ok   refused, boost: "main.cpp:115 sets boost: not simulated yet. Buck, one leg or both, is."; the simulator says the same
ok     put back, Simulate is ready
ok   refused, current mode: "main.cpp:115 sets current mode: not simulated yet. Buck, one leg or both, is."; the simulator says the same
ok     put back, Simulate is ready
ok   refused, a calculated period: "main.cpp:128 calculates the control period (2 * 100): not simulated yet; write it as a number to simulate."; the simulator says the same
ok     put back, Simulate is ready
ok   refused, LEG1 only, a load on LOW2: "The load on LOW2 is on LEG2, which setup_routine() does not set up in buck: set it up in the Driver, or move the load."; the simulator says the same
ok     put back, Simulate is ready
ok   refused, control.cpp broken: Control code · src/control.cpp:38: ‘retrun’ was not declared in this scope
ok     put back, all green
ok   refused, a frequency below the board's: the file untouched
ok   refused, a word for a value: the file untouched
ok   refused, a half-written setup_routine(): the file untouched
ok   refused, no source: "No wiring diagram yet: wire a DC source to HIGH."
ok     Ctrl+Z: the source is back, and the diagram
ok   an older dot restored (053d310)
ok     edited: a new branch, buck-voltage-mode-3-from-053d310
ok     the line left is a lane (buck-voltage-mode-3-from-9bef8b9, buck-voltage-mode-3)
ok   switched back to buck-voltage-mode-3-from-9bef8b9: at its last dot
ok     its work is all there: the 150 ns, control.cpp
ok   no commit is lost (407 before, 413 now)
ok   no browser exception
```

### offpath2

```
ok   every field typed wrong (48 entries)
ok   setup.yaml put back on disk: the canvas follows (Circuit · 30 V on HIGH, 10 Ω on LOW1, 33 Ω on LOW2)
ok     the next canvas edit keeps the trial's loads on disk ([10,33,33,33])
ok   Simulate pressed twice: one run, and its Cancel
ok     cancelled: Simulate is ready again (Simulate)
ok   Simulate twice, then Cancel
ok     boost written while it runs: the run ends
ok     Simulate says why: main.cpp:115 sets boost: not simulated yet. Buck, one leg or both, is.
ok     put back, Simulate is ready
ok   boost written during a simulation
ok   main.cpp deleted: the Simulation list says why (Settings · main.cpp has no setup_routine(): its settings cannot be read. / Coverage · main.cpp has no setup_routine(): a custom setup is not simulated yet. Buck, one leg or both, is.)
ok   main.cpp deleted
ok   control.cpp emptied: Control code · control.cpp has no control_init() and control_step(): the simulator calls them
ok   control.cpp emptied
ok     put back: all green
ok   Delete on the board: "The board cannot be deleted: a setup has one board.", the diagram stays
ok   both loads deleted: "No wiring diagram yet: wire a load to LOW1 or LOW2.", the exports off
ok   the loads deleted, Export pressed anyway
ok     Ctrl+Z twice: both loads and the diagram are back (Supply 30 V · limit 1 A | Load 10 Ω on LOW1 | Load 33 Ω on LOW2)
ok   twelve quick voltage edits: the diagram ends on the last (Supply 24 V · limit 1 A)
ok   twelve quick edits with the diagram open
ok   a lane to mistreat: buck-voltage-mode-3
ok   renamed to "": refused in the dialog, "A branch needs a name."
ok   rename to ""
ok   renamed to "   ": refused in the dialog, "A branch needs a name."
ok   rename to "   "
ok   renamed to "buck-voltage-mode-3-from-9bef8b9": refused in the dialog, "A branch named buck-voltage-mode-3-from-9bef8b9 exists already."
ok   rename to "buck-voltage-mode-3-from-9bef8b9"
ok   renamed to "../x": the branch is "x", nothing else
ok     and back to buck-voltage-mode-3 through the dialog
ok   rename to "../x" and back
ok   every lane hidden: "1 more lane ▾"
ok     each brought back from the list
ok   lanes hidden and shown
ok   twenty quick workbench switches, main.cpp changed on disk among them
ok   no commit and no branch lost (406 commits before, 408 now)
ok   nothing thrown, no error, no broken text, setup.yaml whole
```

## Notes

- Restores (200 moves on the trial): median 737, 730, 736 ms; p95 914, 835, 873 ms; slowest 1134, 1106, 1154 ms (limit 2000 ms).
- The control check's cache test (test_setup_code, V14) was made to fail once on purpose after the runs: with the cache lookup switched off it fails with "compiled again", and passes with it back.
- An earlier attempt was stopped when the PC suspended at 18:40 during its run 2 (design and timeline could not reach the window); the runs above were made with sleep inhibited.
- "abe5a14-dirty" is a Python bytecode file under boards/twist/design that the runs rewrite; no source was changed.

## Powered capture (2026-12-04 22:20)

Run by Claude with Luiz's permission, through the app (`f14-steps.mjs 4u` then `57`, `OWNSTUDIO_BENCH_BOARD=5843500300320046`): Twist …0046 flashed with the setup's build (f7e7fbaf, "firmware matches"), the Lab's experiment checklist 6/6, the power dialog naming board 5843500300320046, confirmed; the converter was back at Mode 0 after the run. The supply read 15 V (not the 30 V planned), so the canvas was set to 15 V before the capture: 14.7 V under load, 1 A limit, 33 Ω on LOW1, the board's own L (33 µH). Reference step 10 → 12 V.

| | Predicted | Simulated | Measured |
|---|---|---|---|
| Level before | 10.00 V | 9.99 | 10.00 |
| Final error | 0 mV | −8 | 5 |
| Rise 10–90 % | 12.7 ms | 12.7 | 11.4 |
| Overshoot | 0.0 % | 0.0 | 0.0 (±23.6) |
| Settling 2 % | 22.5 ms | 22.6 | 9.0 |
| Peak current | 0.36 A | 0.36 | 0.57 |
| Ripple | – | 15 mV | not resolved |

The Lab's sentences: "Measured settles 13.6 ms sooner than simulated (noise ±3.6 ms)." and "Measured peaks 0.21 A higher than simulated (noise ±0.16 A)."

![Predicted, simulated and measured](images/step-5-slice-2-bench-curves.png)

Read from the curves: the three voltages lie on one another. The measured current sits about 0.07 A above 12 V / 33 Ω both before and after the step, an offset of the uncalibrated current sensor rather than the converter (calibration is the board's accuracy, Q250), and its noise is ±0.1 A; the peak sentence follows from that offset plus noise. The settling sentence is doubtful: the measured voltage's noise (±0.2 V) is as wide as the 2 % band (0.24 V), so its "settled" time is set by the smoothing, not the converter. In the app the plot shrinks to a thumbnail once the table has three columns (the picture above is drawn from the two records and the Control loop sheet).
