# Slice 3: draft for the spec session

Draft of 2026-12-05, prepared overnight for Luiz's spec session on [#29](https://github.com/luizvilla/Theia/issues/29). **Nothing here is decided.** The units, the "done when" lines and the recommendations are proposals to argue with. Pictures: [slice-3-storyboards.html](slice-3-storyboards.html), frames 26–31.

## What the plan puts in slice 3

From the plan's slice table, SPEC §9, §12 and §13, and #29's comments:

| Part | Source | Frame |
|---|---|---|
| Monitor mode and its widgets, which bring back the gauges hidden in slice 1 | Q90, Q99, Q242, ADR 0024; slice 5 T1 depends on it | 26 |
| Blockly test sequences | ADR 0029, [mock-up](test-sequence-blockly.html) | 27 |
| Instrument-driver hook: the sequence calls a driver, or asks the person | Q98 | 27 |
| A serial data link for the classic examples, with power characters | Q267, Q273, Q280 | 28 |
| A Calibrate sensors procedure that stores the result on the board | Q266, #14 | 29 |
| Requirement badges | Q144, Q282 | 30 |
| A libraries dialog and submodules; remotes and forks; the GitHub pull-request extension | SPEC §12–13, S8, U1 | 31 |

## My view before the session

1. **The slice is too big.** It holds two subjects: the Lab (Monitor, sequences, the serial link, calibration, badges) and git (libraries, remotes, forks, pull requests). They share no code and no tests. I propose **3a, the Lab** and **3b, libraries and remotes**. 3a goes first: slice 5 T1 needs Monitor, and students will use the Lab every week. Most of them will never touch 3b.
2. **Monitor is the foundation.** The serial link, the calibration procedure and slice 5's load gauge all read values while the board runs. Build Monitor's reading loop once, for two links (ThingSet and serial text), and put the widgets on it.
3. **The capture becomes the first sequence.** Today the capture procedure is hand-written. If it becomes a Blockly sequence, sequences get tested on day one by the path every acceptance run already takes. Nobody starts from a blank page.
4. **Calibration needs a witness check.** After the board stores new values, the board should read one point again and compare it with the meter. Without that check, nothing shows that the flash write worked. V14's current sensor read about 0.07 A high, a second case for this procedure.

## Draft units (3a)

| Unit | What | Done when (draft) | Frame | After |
|---|---|---|---|---|
| W1 | Monitor's reading loop over ThingSet: data objects read periodically, recorded to CSV | 10 Hz on four objects for 10 min on the fake board, no gap over 2 periods. The fake board and the real board give the same names. | 26 | |
| W2 | Widgets: gauge, number, state, rolling plot. Drag a blue probe to add one | Each widget follows the fake board's values. Monitor and Capture never share a plot. Widgets survive a reload. | 26 | W1 |
| W3 | The serial data link: the text is parsed into columns, commands become buttons, and power characters go through the checklist | The 24 examples that use `p` refuse it until it is confirmed. No agent sends a character. The columns of the examples' lines are recognised. | 28 | W1 |
| W4 | Blockly sequences: the editor, the first blocks, generated Python, run on board and simulator | The capture procedure, redrawn in blocks, gives the same record as today on both targets. Each block refuses a bad value with its sentence. | 27 | |
| W5 | The instrument-driver hook: a source or load node carries a Python driver. Without one, the person is asked | A fake SCPI load is driven by a sequence. Without a driver, the same sequence asks the person and waits. | 27 | W4 |
| W6 | The Calibrate sensors procedure, stored on the board | On the fake board, the gains are stored, read back and shown with the date. On the bench, one sensor is calibrated and passes the witness check. | 29 | W4, W2 |
| W7 | Requirement badges | A setup with requirements shows its badges and its list. A setup without requirements shows no badges. A badge whose record is older than the last setup change turns grey. | 30 | |
| W8 | Slice 3a acceptance | The automated run, then a bench session with Luiz | all | all |

3b (libraries, remotes, forks, the pull-request extension) gets its own table once the split is decided.

## Round 37 (draft, five questions)

| # | Question | Recommended |
|---|---|---|
| Q287 | Split slice 3 into 3a, the Lab (frames 26–30), and 3b, libraries and remotes (frame 31), with 3a first? | Yes |
| Q288 | Monitor widgets: a procedure of their own (frame 26), or a panel that stays open over every procedure? | A procedure of its own: one place per task, and a sequence can open it |
| Q289 | Is the capture procedure redrawn as the first Blockly sequence, and is "Edit as Python" one-way? | Yes, and yes, one-way, as ADR 0029 says |
| Q290 | Who marks the serial power characters: OwnStudio's list for the 24 examples, a field upstream in the examples, or the user? | OwnStudio's list now, then a pull request upstream through Luiz's fork, as with the `board` field |
| Q291 | Calibration: how many points per sensor, and is there a witness check after storing? | Three points, and yes |

## Benchmark to check before the session

From memory. Each product needs to be checked against its current documentation before it goes into docs/benchmark.md.

| | Monitor | Test sequences | Calibration |
|---|---|---|---|
| Typhoon HIL | SCADA panels with widgets | TyphoonTest: Python and pytest | |
| imperix | Cockpit: widgets, a scope, a logger | Scripts | |
| PLECS RT Box | Web interface, External Mode | Scripts | |
| MATLAB | Dashboard blocks, External Mode | **Simulink Test's Test Sequence block**: the closest to drawn sequences | |
| TI | GUI Composer | | |
| **OwnStudio (proposed)** | Widgets on ThingSet or serial, blue | Drawn blocks that generate Python, on board and simulator | A procedure that stores the result on the board |

## Risks found while drafting

- **Blockly inside Theia:** Blockly is large. It must be themed dark like the rest of the app and survive a reload. The mock-up is plain HTML, so this needs a spike before W4.
- **ThingSet polling rate over USB:** 10 Hz on four objects has not been measured. Slice 5's load gauge reads through the same channel, so it should be measured before W1 is accepted.
- **Free-text parsing:** the examples print in formats that differ from one example to the next. W3 needs a table of all 24 examples, as V5 had for `setup_routine()`.
- **Flash writes:** `storeParametersInMemory` must not run while the converter is switched on. A power cut during the write must not leave the board unusable. Check both in Core before W6.
- **Slice 2 leftovers that land here:** the LOW2 load is missing from a record's conditions. 1e99 Ω is accepted as a load value. The status-bar branch name lags behind. Each becomes a ticket if Luiz agrees.
