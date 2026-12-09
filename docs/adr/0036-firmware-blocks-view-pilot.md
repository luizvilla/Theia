---
status: accepted, pilot in slice 5; the editor in slice 6 (after the trial)
date: 2026-12-09
---

# Firmware in blocks: a read-only Blocks view of the critical task in slice 5, the editor in slice 6

W4 gave the Lab Blockly test sequences (ADR 0029). The same question for the firmware ([Blockly for the firmware](https://github.com/luizvilla/Theia/issues/97), decision log rounds 39–40): could a student build the board's control code from blocks? Slice 2's canvas already makes `setup_routine()` visual, so only the critical task is left. That is the part that runs every period, where blocks fit worst (no waits, no prints, a budget), and where a block set must follow Core's Power API. Luiz wants the PhD students to try it on the example they test, before generalising, and to use blocks to keep track of the timing budget.

## Decision

**A pilot in slice 5, read-only (unit T9).** A **Blocks view** draws the critical task of the trial example's `main.cpp` as blocks: Power API calls (PWM, sensor reads, PID, ThingSet) as named blocks, an `if`/`switch` on the state as a C-shaped block, any other line as a grey "C++" block showing its text. The view never refuses a file. Every change is still made in C++, by hand or by the agent; the students write C++ with the AI and check it against the blocks.

**Timing, measured only.** Each block shows its time from the newest Timing check (ADR 0034): `OWN_TIMING` sections and the automatic groups (safety, ADC, PWM writes) mapped to blocks. A budget bar across the top fills to the measured total against the 80 % budget; grey "no check yet" before the first check. No estimates.

**Where.** A "View as blocks" CodeLens above the critical task opens a side panel beside the code; clicking a block selects its C++ lines; the panel refreshes after every build and every Timing check. T9 comes after T2 and T4 and gates slice 5's acceptance. If it grows past one unit, the rest moves to slice 6 rather than delaying the trial.

**Slice 6, after the trial: the editor.** Blocks that generate readable C++ on the Power API, refusals of what breaks the real-time rules, a budget bar that fills as blocks are dropped in (estimates from a cost table), "Edit as C++" with W4's "back when it fits". Past this map's destination.

This narrows ADR 0004 (no visual programming in v1) for the Code view: the C++ text stays the source of truth; the blocks only draw it.

## Considered options

- **Out of scope until after the trial:** Claude's recommendation. Rejected: Luiz wants the students to meet the blocks on their example, and the pilot is small.
- **A block editor in slice 5:** C++ generation and real-time refusals are the expensive part; they would slip the trial.
- **Estimated times per block, live while editing:** an estimate can be wrong by the probe cost itself (about 2.5 µs per five reads in Core2) and would teach the wrong numbers; measured times already exist from T2.
- **A fourth view in the Timing tab:** further from the code the student and the agent change.

## Consequences

- The amount of grey in the view on the trial example measures how far slice 6 has to go.
- The pattern that reads the critical task is fixed for one example; other examples show more grey until slice 6.
- The trial protocol can watch whether students use the view to check a C++ change against the budget.
