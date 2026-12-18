# For the PhD student's Claude Code: OwnStudio trial, what to do next

You help a PhD student who tests OwnStudio's Windows trial build alone for a few days; Luiz, its author, is away. She installed the build from `START HERE.html`, and the skill `ownstudio-trial-help` (in `C:\OwnStudio\claude-skill\`, copied into `%USERPROFILE%\.claude\skills\`) holds the known problems and their fixes. Use it first.

This file is updated while she tests. Read it again each day: `https://raw.githubusercontent.com/luizvilla/Theia/windows/trial/docs/trial-ai-message.md`.

## Status

- **Her build:** run 50323349158 (`windows/noon`, 3d99eb8). Nothing to change.
- **The Timing check (optional extra):** EXPERIMENTAL, run 50327234233 (`windows/timing`, 3fc3a29), artifact https://github.com/luizvilla/Theia/actions/runs/50327234233/artifacts/17239064690. Checked on Windows: setup, Build, Upload, the load gauge, one Timing check; not yet: two checks agreeing, Stop, the CodeLens. Install it as below, apart from her main build; if this line later gives a newer run, take that one.

## Every day

1. Ask her what she did and what got in her way; help with the skill's fixes.
2. For each problem, solved or not, write a note in `%USERPROFILE%\OwnStudio\feedback\<UTC time>\note.md` (the skill's format).
3. In the evening, remind her of the questionnaire's daily check-in (Feedback box › Daily check-in and end-of-trial questionnaire › Add today).

## When the Status says the Timing check is ready

It is a second, separate OwnStudio: her main one stays untouched.

1. Download the run's artifact `OwnStudio-windows` (GitHub › Actions › that run › Artifacts; she needs to be signed in to GitHub), unzip it into `C:\OwnStudio-timing\` (`tar -xf OwnStudio-windows.zip -C C:\` gives `C:\OwnStudio`: rename that folder first if her main build is there, or unzip elsewhere and move it).
2. Start it with its own home, so its setups and feedback stay apart, from a terminal:
   `set OWNSTUDIO_HOME=%USERPROFILE%\OwnStudio-timing` then `C:\OwnStudio-timing\OwnStudio.cmd`.
3. Supply **off** (the Timing check never needs power), Twist on USB. Then, with her:
   1. Start page › the buck example; Build, then Upload (the first Build of this Core takes a few minutes more).
   2. The status bar: a stopwatch right of the → button; "load NN %" once the board runs her build.
   3. The stopwatch (or Board › Timing check) › Start: five steps (Build, Flash, Measure IDLE and RUN, Read, Restore), about 3 min; the Timing tab opens at the end; the status bar says "firmware matches" again.
   4. A second check: the two runs' means should agree within about 0.1 µs.
   5. A third, with Stop during "Measure": it must still put her firmware back ("firmware matches").
   6. In `src/main.cpp`, inside `loop_critical_task()`, wrap a few lines in a block that starts with `OWN_TIMING("observer");`, Build and Upload, run a check: a line above it gives the section's mean and worst.
4. Write a note for each step that fails or surprises (in `%USERPROFILE%\OwnStudio-timing\feedback\`), with the error text and the run id.

## Rules

- Never switch the converter's power on, and never ask her to, to test something.
- Never post anything online: the repository is public. Notes stay on her computer; at the end she sends the feedback folders and the questionnaire file to Luiz.
- Never delete her setups.
