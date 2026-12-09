---
status: accepted, built in slice 3a (W11–W14)
date: 2026-12-09
---

# The code reading: every panel follows what the firmware declares, and writes back only stubs

modular showed the classic failure: a firmware change broke what the dashboard showed, silently, one panel at a time. OwnStudio met the same problem in W3, where a classic example's commands are the cases of its communication task and the Lab shows them as buttons, and it already had one panel that went both ways: the canvas reads `setup_routine()` (V5) and writes one line back (V6). [The interface following the code](https://github.com/luizvilla/Theia/issues/99) asked for one answer for every panel (decision log, round 41).

## Decision

**One code reading.** The backend reads what the setup's firmware declares from `src/main.cpp` and `ownstudio/data_objects.yaml`, with the C++ parser V5 uses, on every save: board settings, data objects, the columns the code prints, the serial commands and their menu lines, and a ScopeMimicry scope (its channels in `connectChannel` order, its size, `set_delay`, the trigger function's name). The canvas's V5/V6 move onto it. Other source files are not read yet, and panels say "read from main.cpp".

**The code is the source.** OwnStudio's own files (`serial.yaml` marks, sequences, probes, capture colours) keep only what the code cannot say, keyed by name. A name that leaves the code reading is shown struck through, "no longer in the code", with Rename to… and Remove; it is never dropped. When one save removes names and adds others, one notice lists them and asks whether they were renamed; a yes renames in every OwnStudio file at once, and nothing renames itself. Panels word three states apart: no longer in the code; not on the board yet, build and flash (the build identity is older than the code); not published.

**Lists follow, choices stay.** A new `case` is a button and a new printed column is a column without asking; a new data object is offered in the live bar's menu, and probes and sequences are never added by themselves.

**When the code does not read.** Every panel keeps the last reading that read, greyed, with "the code has an error at line N", and refuses to write until it reads again.

**What the interface writes.** Only stubs it can recognise later: a command's `case` and its menu line, a call added in `setup_routine()`, a data object. A stub is OwnStudio's to remove while it is untouched; once the person edits it, it is theirs and the interface only points to it. A write is refused while `main.cpp` has unsaved changes ("Save main.cpp first"); it changes only its own lines, is read back before it is kept, leaves a `code` dot on the timeline, and is undone by restoring the dot before it. The scope's trigger is read only.

## Considered options

- **Each panel fixed on its own:** how modular broke; every new panel would repeat the work and the failure.
- **The interface as the source, generating the firmware (Simulink, imperix ACG):** OwnStudio's students write C++ with the agent; a generated file they may not touch is the opposite of the trial.
- **Read only, never writing code (Arduino's serial plotter):** loses W3's command buttons and the canvas's V6, which already work.
- **Automatic renames:** a wrong guess would move a power command's mark onto another case.
- **Clearing the panels while the code does not read:** every typo would empty the Lab.

## Consequences

- Slice 3a gains W11 (the code reading), W12 (serial commands, from the try parked on `step-5/serial-commands`), W13 (a serial ScopeMimicry dump as a capture, with a capture tile on the live bar; frames 40–44) and W14 (names across panels), all inside W10's acceptance.
- Each panel that reads the code later (widgets, the Blocks view of ADR 0036) uses the code reading rather than its own parser.
- A ThingSet or serial name renamed in the code costs one confirmation, not a broken panel.
