# Slice 3a, the Lab: draft for the spec session

> **Specified on 2026-12-08** (rounds 37–38). The units as decided are in [plan.md, "Slice 3a: the Lab"](../plan.md) and on the map as #86–#96. This draft keeps the notes, the measurements and the calibration detail.

Draft of 2026-12-05, updated 2026-12-08 with round 37's answers. Specified on [#29](https://github.com/luizvilla/Theia/issues/29). Pictures: [slice-3-storyboards.html](slice-3-storyboards.html), frames 26–39. Block look: [prototype-blockly-levels.html](prototype-blockly-levels.html).

**Decided** (decision log, round 37): the split (Q287), the live bar (Q288), the capture as the first sequence and "Edit as Python" one-way (Q289, with the block look), the serial power characters (Q290), calibration with three points and a witness check (Q291). **Still a proposal:** the units, their order and their "done when" lines, until round 38.

## What slice 3 became

| Part | Where now | Frames |
|---|---|---|
| Live values while the board runs (Monitor), as a **live bar** over every procedure | 3a | 32–34 (26 is replaced) |
| Blockly test sequences, in the look chosen for Q289 | 3a | 27, 34, prototype |
| Instrument-driver hook: a block calls a driver, or asks the person | 3a | 27 |
| Serial data link for the classic examples, with power characters | 3a | 28 |
| Calibrate sensors, stored on the board, with a witness check | 3a | 35–39 (29 is replaced) |
| Requirement badges | 3a | 30 |
| Libraries, submodules, remotes, forks, pull requests | **3b, [#85](https://github.com/luizvilla/Theia/issues/85)** | 31 |

## Units (3a, proposal)

| Unit | What | Done when (proposal) | Frames | After |
|---|---|---|---|---|
| W0 | **Blockly spike.** Blockly inside the Lab with a renderer of our own that draws the Q289 look: levels as columns with a shadow, the sequence as the outer level, 5 px family edges, signals as probe chips, indent 20 px, right edge by level with loops, no notches; a power block refused inside another. | The prototype's sequence, drawn by Blockly in OwnStudio, matches the prototype side by side. The same drags as the prototype's automated test give the same tree. It survives a reload. | prototype | |
| W1 | **Reading loop**: data objects read periodically over ThingSet, and lines of text parsed over serial, into one stream of values | The live bar reads a whole group in one request, 10 times a second. On the fake board: 10 min with no gap longer than 2 periods; a failed read is skipped and counted, never shown as a value. Fake and real boards give the same names. | 32 | |
| W2 | **The live bar**: values from the blue Monitor probes, six before it scrolls; a number with its last 10 s, or a gauge, a state, a larger plot; fold to one line; record to a CSV in the setup's records | A probe dropped on the bar adds its value, and removing either removes both. The bar stays while every procedure opens and closes. A value the firmware does not publish shows why. Monitor and Capture never share a plot. The bar survives a reload. | 32, 33 | W1 |
| W3 | **The serial data link**: text parsed into columns, the example's commands as buttons, power characters through the checklist and the dialog | The 24 examples that use `p` refuse it until confirmed; an unlisted example treats every character as possible power until confirmed once per session. No agent sends a character. The columns of every example's lines are recognised. | 28 | W1 |
| W4 | **Blockly sequences**: the editor (on W0), the first block set, generated Python, run on board and simulator; "Edit as Python" one-way | The capture procedure, redrawn in blocks, gives the same record as today on both targets. Each block refuses a bad value with its sentence. A sequence's Monitor block outlines its value in the live bar. | 27, 34 | W0, W2 |
| W5 | **Instrument-driver hook**: a source, load or meter node carries a Python driver; without one, the person is asked | A fake SCPI load is driven by a sequence. Without a driver, the same sequence asks the person and waits. | 27 | W4 |
| W6 | **Calibrate sensors**, a sequence the board offers, in five steps: choose, wire the meter, three points, store, witness check | See "Calibration in detail" below. On the fake board the whole procedure runs, including a failed witness check that puts the old values back. On the bench, V_LOW1 is calibrated on Twist …0046 and passes its witness check. | 35–39 | W4, W2, W5 |
| W7 | **Requirement badges** | A setup with requirements shows its badges and its list; one without shows none. A badge whose record is older than the last setup change turns grey. | 30 | |
| W8 | **Slice 3a acceptance** | The automated run (fake board, never power), then one bench session with Luiz | all | all |

### Calibration in detail (Q291, frames 35–39)

1. **Choose.** One meter: one sensor at a time; two meters: a voltage and a current at the same points. The points come from the canvas: with 33 Ω on LOW1 rated 4.4 W, LOW1 goes to 3, 6 and 9 V (2.5 W at most). V_HIGH is calibrated with the converter off: the person sets the source to three values, or its driver does.
2. **Wire the meter.** The meter is drawn on the canvas (violet: a reading the person makes). The checklist gets a line the person confirms. The usual power dialog.
3. **Three points.** The control loop is off: the duty is set directly, so the board cannot regulate to its own wrong reading. At each point the board waits until the live bar shows the value steady (2 s within 0.01 V), then reads itself and asks for the meter's value. A meter value more than 20 % from the board's is questioned.
4. **Store.** The power goes off after the third point. Gain and offset come from the three points; if one point falls more than 0.05 V off the line, nothing is stored. Storing (Core's `storeParametersInMemory`) is refused while the converter is on. The old values stay in the record.
5. **Witness check.** Three checks: the stored values read back; they survive a restart of the board; a new point (7.5 V) agrees with the meter within 0.05 V. The power dialog asks again for that point. A failed check puts the old values back. A timeline dot "calibration: V_LOW1" records it.

## Order

W0 and W1 first, in parallel: they hold the two unknowns (Blockly can draw the look; the reading rate). W2 and W7 next. W4 after W0. W3 after W1. W5 after W4. W6 last, as it uses everything. W8 at the end.

## Round 38 (proposal, five questions)

| # | Question | Recommended |
|---|---|---|
| Q293 | The first block set: setup check, power, set a value, wait, loop, instrument, capture, monitor, ask, report, and a **check** (a value within a tolerance, as Simulink's `verify`)? | These eleven |
| Q294 | Where requirements are written: a file (`requirements.yaml`), a Design sheet, or both? | A file the Design sheet edits |
| Q295 | Does the live bar also show in Design and Code while the board runs? | Folded to one line, yes |
| Q296 | When is a calibration too old? | Never by date; after a firmware with other sensor code, the badge turns grey |
| Q297 | What the bench session for 3a covers | Calibrate V_LOW1, run the capture sequence, the live bar during both |

## Benchmark

Checked on 2026-12-08: [benchmark.md](../benchmark.md), section "Slice 3a". In short: everyone binds live values to named variables, as we do; nobody shows them over every procedure (Typhoon even forbids its panels during a test); Python underneath tests is the norm; Simulink's Test Sequence is the closest to drawn blocks and has a `verify` with a tolerance, which our block set lacked; no tool documents a user calibration of the controller's sensors, and OwnTech Core already stores calibration in NVS.

## Risks

- **Blockly inside Theia:** a renderer of our own is the largest unknown: W0 comes first.
- **ThingSet reading rate over USB:** measured on 2026-12-08 on Twist …0046 (converter idle, supply off, reading only), with OwnStudio's own client (`ownstudio_lab.thingset`), 60 s each:

  | Read | Rate | Per read (median / p95 / max) | Errors |
  |---|---|---|---|
  | the whole Measurements group (9 values) in one request | 70 per s | 14 / 16 / 20 ms | 19 of 4195; 0 of 4147 when run again |
  | four values, one request each | 27 sets per s | 37 / 39 / 53 ms | 7 of 1617 |
  | one value | 106 per s | 9.4 / 9.9 / 17 ms | 0 |

  So 10 Hz on six values is easy if the bar reads a group in one request (7 times the margin), and tight if it reads value by value. The cause of the first run's errors is not known (they did not come back); W1 must survive a failed read. Not measured: with the converter switching, the firmware is busier. Measure again during the 3a bench session, with power.
- **Free-text parsing:** the examples print in formats that differ; W3 needs a table of all 24 examples.
- **Flash writes:** `storeParametersInMemory` must not run while the converter switches, and a power cut during the write must not leave the board unusable. Check both in Core before W6.
- **Slice 2 leftovers that land here:** the LOW2 load missing from a record's conditions; 1e99 Ω accepted as a load value; the status-bar branch name lagging behind. Each becomes a ticket if Luiz agrees.
