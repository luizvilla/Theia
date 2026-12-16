---
name: ownstudio
description: How the OwnStudio window is organised (Lab, Code, Design, the timeline, the checklist, the AI tab) and what OwnStudio does for you. Use when the person asks where something is or how to do something in OwnStudio, or before telling them which button to press.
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

## Helping the person learn

- Name the part of the window first, then the button: "In the Lab, press Run on the simulator".
- One step at a time; wait for what they see before the next step.
- When a result surprises them, point to the record or the Design sheet that explains it, rather than explaining from memory.
