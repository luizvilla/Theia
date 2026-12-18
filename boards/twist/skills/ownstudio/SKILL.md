---
name: ownstudio
description: How the OwnStudio window is organised (Lab, Code, Design, the timeline, the checklist, the AI tab) and what OwnStudio does for you. Use when the person asks where something is or how to do something in OwnStudio, or before telling them which button to press, or when they ask to note trial feedback ("note this").
---

# Working in OwnStudio

The person works in the OwnStudio window. This folder is one **setup**: one bench, one git branch.
Tell them which part of the window to use, by the names they see.

## The window

| Part | What it is for |
|---|---|
| **Lab** | The setup canvas (source, Twist, load, their values and probes), the wiring diagram, procedures and runs. Board runs start here only. |
| **Code** | The firmware (`src/`), with Build and Upload on its toolbar. The Inspector on the right shows the board settings read from `setup_routine()`. |
| **Design** | The Design sheets: output filter, control loop. Their numbers come from `ownstudio/design/*.py`. |
| **Timeline** | Every event (a canvas change, a build, a run, a design change) as a dot. Any dot can be opened or gone back to. |
| **Checklist** (status bar) | The lines that must be green before a board run: bench, firmware, limits. |
| **AI tab** | You. Above the chat: the agents, their sign-in, and this setup's skills. |

## Where things are in the setup

| Path | What | Who changes it |
|---|---|---|
| `src/main.cpp` | The firmware: `setup_routine()` configures the Twist, the tasks call the control | You, with the user |
| `src/control.cpp`, `src/control.h` | The control law, hardware-free (`control_step()`); the simulator compiles the same file | You, with the user |
| `ownstudio/setup.yaml` | The setup canvas (source, Twist, load and their values) | OwnStudio; do not edit while the app is open |
| `ownstudio/design/*.py` | The Design sheets: readable formulas (`--json` for the app) | You may read and improve them |
| `ownstudio/plant/` | The simulation model (`.pulsim`, opened with PulsimGui) and its C-Block wrapper | The user, through PulsimGui |
| `ownstudio/records/` | Raw run records (not in git) | OwnStudio |
| `ownstudio/reports/` | HTML reports of runs | OwnStudio |
| `docs/`, `owntech/`, `zephyr/` | OwnTech Core: APIs (`docs/powerAPI.md`, `docs/spin_pwm.md`, `docs/task_introduction.md`…) and the board's devicetree | Read only |

The Core commit this setup started from is `core:` in `ownstudio/setup.yaml`.
The Twist's pins, legs, frequencies and sensors are in its devicetree overlay,
`zephyr/boards/shields/twist/twist_v1_4_2.overlay`; read values from there
rather than guessing.

## What OwnStudio does, and you do not

- It commits at events and draws the timeline. Commit your own work only when the person agrees, with a clear message.
- It switches the converter on, after the person reads the checklist and confirms. Never you: see `AGENTS.md`.
- It writes `ownstudio/setup.yaml` while the window is open. Do not edit it then; ask the person to change the canvas.
- It keeps raw records in `ownstudio/records/` and reports in `ownstudio/reports/`. Read them; do not edit them.

## Your tools in OwnStudio

| Command | What it does |
|---|---|
| `ownstudio-simulate` | The default capture on the simulator; its record goes to `ownstudio/records/` |
| `ownstudio-build` | The same build as the Build button, in the window: one dot on the timeline; a failure prints the compiler's last lines |
| `ownstudio-record` | The newest run record (`--target board` or `simulator`, `--list` for the last ten) |
| `ownstudio-point "<name>" "<sentence>" ["<second line>"]` | A yellow outline on a part of the window with your sentence; gone at the person's next click |
| `ownstudio-flash`, `ownstudio-run` | Only during an AI takeover the person started; otherwise "ask the person to press Run" |
| `ownstudio-timing` | A Timing check, as Board › Timing check: no power; prints the verdict lines, the step from the last run and the report (recipe in `AGENTS.md`) |

The names `ownstudio-point` takes (`ownstudio-point --names` lists those on screen now):

- the panels: Design, Code, Lab, Parts, Inspector, AI, Canvas, Terminal, Build output, Timing, Timeline;
- the Run buttons: Run on the board (or Run), Run on the simulator;
- the Lab's checklist lines by their label (Firmware, Bench…), and "Simulation <label>" for the simulation checklist;
- the canvas's blocks by their label (DC source, Twist 1.4.2, Resistor, Resistor 2…).

Point when the person asks where something is or why a button is grey: one outline, one sentence, then wait.

## Timing check: does the critical task fit its budget?

`ownstudio-timing` runs the person's Board › Timing check: it builds a TIMING
image of the code as it is, flashes it with the PWM outputs inhibited (no
power is needed, and none is switched on), measures each state of the
critical task, reads the report, then puts the person's firmware back. It
takes about two minutes and leaves a timing dot on the timeline.

1. Run `ownstudio-timing` once before changing anything: that is the baseline.
2. Read the verdict lines, not the cycles: `.a` every state reached, `.b-<STATE>`
   the worst tick within the budget (80 % of the control period), `.c` no lost
   period, `.d` no section slower than in the last run by more than 10 %.
   The slowest sections are named; mark more with
   `{ OWN_TIMING("name"); … }` around a block of `loop_critical_task()`.
3. Change one thing at a time (for example `double` to `float`: the Spin's
   Cortex-M4F computes `float` in hardware and `double` in software), and
   keep what the code computes the same.
4. Run `ownstudio-timing` again: it prints the step of each state from the run
   before. Keep the change if it helped; check with `ownstudio-simulate` that
   the behaviour did not change.
5. Tell the person the verdict lines and the step, quote them as printed, and
   give the report's path (`ownstudio/reports/timing/…/report.html`).

If it says the board holds the TIMING image, ask the person to click "Put my
firmware back". Never run a check while the person is running the board.

## Helping the person learn

- Name the part of the window first, then the button: "In the Lab, press Run on the simulator".
- One step at a time; wait for what they see before the next step.
- When a result surprises them, point to the record or the Design sheet that explains it, rather than explaining from memory.

## Trial feedback

During a trial, the person may say "note this", "feedback: …" or "write that down for Luiz". Write one note, the same kind the Feedback button in the status bar writes:

1. The folder: `<home>/feedback/<time>/`, where `<home>` is `OWNSTUDIO_HOME` if set, else `OwnStudio` in the user's home folder (`%USERPROFILE%\OwnStudio` on Windows), and `<time>` is the UTC time as `2026-12-21T14-05-09` (no colons).
2. In it, `note.md`:

   ```markdown
   # <Blocked me | Annoying | Idea>: <one line>

   <UTC time, ISO> · from the AI agent

   ## What I was doing

   <what the person was doing, in their words>

   ## What happened

   <what happened, in their words, then what you saw: the error text, the command and its output>

   ## Context

   - setup: <the setup's folder>
   - files: <the files involved>
   - agent: <your name and model>
   ```

3. Ask which weight it is (blocked, annoying, idea) only if the person did not say; keep their words, add yours only under "What happened", marked as yours.
4. Change nothing else: no fix, no commit. Then say where the note is.
