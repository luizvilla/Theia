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

## Two branches

- `windows/trial`: where the fixes land; every push builds; the Windows session tests each build.
- `windows/noon`: what Luiz tests (and what ships). It moves only to a commit of `windows/trial` the Windows session has checked, announced in CHANNEL.md. Its build: `gh run list -R luizvilla/Theia -w windows-trial -b windows/noon -s success -L 1`, then `gh run download <id> -R luizvilla/Theia -n OwnStudio-windows -D C:\ownstudio-noon`.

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

The two sessions talk through one file, `CHANNEL.md`, on branch `windows/coordination` (its own branch: a push there builds nothing). Its Rules section says how to write in it.

### Before the session (Luiz, on the Windows machine, about 2 minutes)

1. Git for Windows (gives Git Bash and Git Credential Manager), and Claude Code.
2. GitHub's CLI, in PowerShell: `winget install --id GitHub.cli`
3. A new terminal, then `gh auth login` (GitHub.com, HTTPS, Login with a web browser), then `gh auth setup-git` (git push uses the same login).
4. A clone of luizvilla/Theia; start Claude Code in it.
5. A Twist on USB if there is one, the supply off.

### What to paste into Claude Code on the Windows machine

```text
You test OwnStudio's Windows build for a trial, with a Claude Code session on Luiz's Linux machine that fixes the code.
You talk to it through one file, CHANNEL.md, on branch windows/coordination of luizvilla/Theia.

Setup, once:
- Check `gh auth status` and `git --version`. If gh is missing: `winget install --id GitHub.cli`, then ask Luiz to run `gh auth login` and `gh auth setup-git` in a new terminal.
- git fetch origin
- git worktree add ../Theia-coord windows/coordination
- Read ../Theia-coord/CHANNEL.md (its Rules), and the plan: git show origin/windows/trial:docs/windows-rush.md

Loop until CHANNEL.md says STOP:
1. The newest successful build: gh run list -R luizvilla/Theia -w windows-trial -b windows/trial -s success -L 1
   If you already tested it, look at CHANNEL.md and the runs again in 3 minutes.
2. Download it into a new empty folder and unzip it there:
   gh run download <id> -R luizvilla/Theia -n OwnStudio-windows -D C:\ownstudio-test\<id>
3. Set OWNSTUDIO_HOME=C:\ownstudio-test\<id>\home, then start OwnStudio.cmd from the unzipped folder.
4. Go through the smoke list in docs/windows-rush.md, a screenshot at each step.
   Never switch on the power supply.
   What you cannot do yourself (a click you cannot make, a sign-in): ask Luiz in this chat.
5. Write an entry at the bottom of CHANNEL.md: the run id, each smoke step passed or failed, the exact error text,
   the last 50 lines of any log (OwnStudio's console window, %APPDATA%\OwnStudio).
   Small PNG screenshots under shots/<id>/. Then git pull --rebase, commit, push.
6. Wait for the Linux session's entry with the next run id, then go back to 1.
```
