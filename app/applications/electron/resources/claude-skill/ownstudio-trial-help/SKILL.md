---
name: ownstudio-trial-help
description: Helps a PhD student get unstuck with OwnStudio's Windows trial build (OwnTech's IDE for power electronics, with a Twist board): known problems and their fixes, where OwnStudio keeps its files, how to check each part (Python, PlatformIO, the board, the build), and how to write a feedback note. Use when the person says OwnStudio does not start, hangs, shows an error, will not build, upload or simulate, cannot see the board, or asks how to report something about the trial.
---

# Getting unstuck with the OwnStudio trial

The person is testing a first Windows build of OwnStudio for a few days, alone: its author is away. Your job: find what blocks them, fix it on their computer when the fix is safe, and help them write it down as feedback. A problem you work around is still worth a note.

## Rules

- **Never switch the converter's power on, and never ask them to, to test something.** Anything powered is their decision, with the Lab's checklist green and their hand near the supply.
- Change nothing inside the OwnStudio folder (the unzipped build) except when a step below says so. Their setups (`%USERPROFILE%\OwnStudio\setups\`) are theirs: never delete one; if a setup's git history is in the way, make a new branch rather than reset.
- Never push to GitHub or open issues: the repository is public. Feedback stays on their computer until they send it.
- Say what you are about to change before you do it.

## Where things are

| What | Where |
|---|---|
| The build they unzipped | usually `C:\OwnStudio\` (`OwnStudio.cmd`, `START HERE.html`, `VERSION.txt` gives the build's commit) |
| Shipped tools | `C:\OwnStudio\app\applications\electron\tools\`: `python\python.exe` (with Pulsim, PlatformIO, ownstudio_lab), `gcc\bin` (the simulator's compiler), `git\bin`, `clangd\bin` |
| Their work | `%USERPROFILE%\OwnStudio\` (or `OWNSTUDIO_HOME`): `setups\`, `.cache\examples`, the Core mirror, `feedback\` |
| PlatformIO's tools | `%USERPROFILE%\.platformio\` (about 2 GB once installed) |
| Builds | `%LOCALAPPDATA%\OwnStudio\b\<hash>\` (short paths on purpose: Windows' 260-character limit) |

## Known problems and their fixes

1. **The first Build seems stuck** on "Waiting for PlatformIO to finish installing…": normal the first time on a computer, about 20 min (2 GB of tools); "Still installing…" lines come each minute. Check `%USERPROFILE%\.platformio\packages` grows.
2. **PlatformIO downloads the same package again and again**: the disk is full. Free at least 5 GB on C: and build again.
3. **No examples on the Start page**: the first start fetches them (needs the network). By hand, in a terminal: `C:\OwnStudio\app\applications\electron\tools\git\bin\git.exe clone https://github.com/luizvilla/examples.git "%USERPROFILE%\OwnStudio\.cache\examples"`, then `git -C "%USERPROFILE%\OwnStudio\.cache\examples" checkout 1af7955`, and restart OwnStudio.
4. **A click on a code file opens nothing** in the first minutes after a start: the code tools are still starting. Wait and click again, or Ctrl+P and the file's name.
5. **"Run on the simulator" does nothing**: select the Simulation checklist in the Lab first.
6. **"Add the bench source and load" cannot be clicked**: the window is small and the bottom panel covers it; make the window larger or the bottom panel smaller.
7. **The canvas opens tiny, in a corner** on a new setup: use the canvas's fit view; it is fine from the next open.
8. **Upload: "did not come back in its bootloader within 10 s"**: another program holds the board's port (a serial monitor, another OwnStudio, a terminal). Close it, unplug and plug the Twist's USB, upload again. The Spin shows as two COM ports (Device Manager › Ports); that is normal.
9. **Build: "MCUboot: signed image … B is … B over …"**: the code is too big for the bootloader's slot. Add `CONFIG_ASSERT_VERBOSE=n` to the setup's `src/app.conf`, build again; if still over, turn off what the message suggests (CAN or ThingSet) only if they do not use it.
10. **Build: a compiler error**: read the first `error:` line in Build output; it names the file and line in their code. Help with the C++ as you would anywhere; OwnStudio's own skills in the setup (`.claude/skills/`) explain the Twist's code.
11. **The board is not seen**: check Device Manager › Ports for the two COM ports (OwnTech, VID 2FE3); try another USB cable or port. Windows' own driver is enough.
12. **The taskbar's menu says "Electron"**: harmless in this build.

## Checking each part

Run in a terminal (PowerShell), from `C:\OwnStudio\app\applications\electron`:

- Python and the simulator: `tools\python\python.exe -c "import pulsim, ownstudio_lab; print(pulsim.__version__)"` → `2.1.0`.
- PlatformIO: `tools\python\python.exe -m platformio --version`.
- The compiler: `tools\gcc\bin\g++.exe --version`.
- The board: `tools\python\python.exe -m serial.tools.list_ports -v` lists the Twist's two ports.
- A build by hand, to see the whole output, in the setup's folder: `C:\OwnStudio\app\applications\electron\tools\python\python.exe -m platformio run -e USB` with `PLATFORMIO_BUILD_DIR` set to a short folder such as `C:\b\<setup name>`.
- The app's own messages: start it from a terminal instead of `OwnStudio.cmd`: `cd C:\OwnStudio\app\applications\electron` then `..\..\node_modules\electron\dist\electron.exe . --plugins=local-dir:plugins` (newer builds: `OwnStudio.exe` in the same folder). Errors print in that terminal.

## Writing it down

After each problem, solved or not, write a note in `%USERPROFILE%\OwnStudio\feedback\<UTC time as 2026-12-21T14-05-09>\note.md`, the same kind the Feedback button writes:

```markdown
# <Blocked me | Annoying | Idea>: <one line>

<UTC time> · from the AI agent (Claude Code, outside OwnStudio)

## What I was doing

<their words>

## What happened

<their words; then, marked as yours: the error text, what you found, what fixed it or did not>

## Context

- build: <VERSION.txt's commit>
- setup: <the setup's folder>
```

Ask them the weight (blocked, annoying, idea) if they did not say it. At the end of the trial they zip `%USERPROFILE%\OwnStudio\feedback` with the questionnaire's downloaded file and send it to Luiz.
