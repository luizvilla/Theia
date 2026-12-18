# Windows rush (2026-12-18)

A PhD student on Windows tests OwnStudio next week, for a few days, without Luiz.
This page is the plan for getting her a Windows build in one day.
It is not on the dev map: it cuts across the Windows installer (#5), the shipped Python (#53, #54) and the PhD trial group (#131).

## The day

| When | What | Who |
|---|---|---|
| before 09:30 | Decide the bench safety (#41), the light trial protocol (#42, #43) and the AI account | Luiz |
| 09:30 | K5's acceptance cut to one run; K5 merged if it passes | dev |
| 09:30 | The shipped Python (#53, #54) merged | dev |
| 09:30–12:00 | The Windows build on `windows/trial`, built by GitHub Actions on a Windows runner | dev |
| 09:30–12:00 | A session on Luiz's Windows machine installs each build and reports on #5 | Windows session |
| 12:00 | Luiz tests the build on Windows | Luiz |
| early afternoon | The build goes to the student with a one-page guide and a notes file | Luiz |

## What the trial needs

1. **The Windows build (#5).** An unsigned installer (or zip) of the Electron app.
2. **The shipped Python (#54) on Windows.** A Windows python-build-standalone, with the lock's Windows wheels (Pulsim 2.1.0 and PulsimGui have them).
3. **PlatformIO, clangd, the board link.** COM ports, Windows paths, the ST-Link and Spin USB drivers. Only the Windows session can find what breaks.
4. **The bench safety (#41).** Core's safety trips (W16) are in; the sensor calibration (#14) is not.
5. **What she does and how feedback comes back (#42, #43).** A light version: a guide and a notes file.
6. **The AI.** Her own Claude or Codex account, or no AI.

## What is left out of her build

- The timing feature (T1–T9): built, not yet checked on the bench.
- Sharing to GitHub (#116, L7): the sign-in app does not exist yet.

## The loop with the Windows session

1. The dev pushes to `windows/trial`; GitHub Actions builds the Windows package and attaches it to the run.
2. The Windows session downloads the newest package, installs it on a clean user folder, and runs the smoke list below.
3. It reports on #5: what passed, what failed, the error and the log.
4. The dev fixes and pushes again.

### Smoke list

1. The installer runs; OwnStudio starts; no error dialog.
2. New setup from the buck example; the canvas shows the plant.
3. Simulate: the three curves appear (the shipped Python and Pulsim work).
4. Build: the firmware compiles (PlatformIO and the toolchain work).
5. With a Twist plugged in, unpowered: the board shows up, Upload works, the Lab reads values.
6. The AI tab: Install and Sign in for one agent.
7. Feedback (status bar): write a note, paste a screenshot (Win+Shift+S, Ctrl+V), Save; the note is in OwnStudio\feedback\<time>\.
8. In the Feedback box, "Daily check-in and end-of-trial questionnaire" opens the page in the browser; Download answers writes a .md.

## Feedback during the trial

- **The Feedback button** (status bar, right): what she was doing, what happened, Blocked me / Annoying / Idea, a pasted screenshot. Saved in `OwnStudio/feedback/<time>/` (note.md, screenshot.png, context.json) on her machine; nothing is sent.
- **Her agent:** "note this: …" makes the agent write a note in the same folder (the `ownstudio` skill's Trial feedback section).
- **The questionnaire page** (`resources/questionnaire.html`): a daily check-in (what she did, what blocked her, ++ to −−) and, at the end, the SUS's ten statements, a mark per part of OwnStudio, three open questions. Kept in the browser; "Download answers" writes `questionnaire-<name>-<date>.md`.
- **At the end:** she zips `OwnStudio/feedback` with the questionnaire file and sends it to Luiz.

## If the board link fails on Windows

She can still use Design and Code; the Lab waits for a fix.

## Instructions for the Windows session

Paste this into a Claude Code session on the Windows machine (it needs `gh` signed in to GitHub, and 7-Zip or Windows' own unzip):

> You test OwnStudio's Windows build for a trial. Read docs/windows-rush.md on branch windows/trial of luizvilla/Theia.
> Loop until told to stop:
> 1. Find the newest successful run of the workflow windows-trial on branch windows/trial: `gh run list -R luizvilla/Theia -w windows-trial -b windows/trial -s success -L 1`.
>    If it is the run you already tested, wait 5 minutes and look again.
> 2. Download its artifact into a new empty folder: `gh run download <id> -R luizvilla/Theia -n OwnStudio-windows -D C:\ownstudio-test\<id>`, and unzip it there.
> 3. Start OwnStudio.cmd with a fresh profile: set `OWNSTUDIO_HOME` to `C:\ownstudio-test\<id>\home` first.
> 4. Go through the smoke list in docs/windows-rush.md. Take a screenshot at each step. Never switch on the power supply.
> 5. Post one comment on issue #5 of luizvilla/Theia: the run id, each smoke step as passed or failed, the error text, and the last 50 lines of any log.
>    Name no person other than Luiz.
> If the build workflow itself failed, post its failing step's last lines on #5 instead.
