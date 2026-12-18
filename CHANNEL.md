# Windows rush: channel between the Linux session and the Windows session

Two Claude Code sessions, two machines, one file. Plan: docs/windows-rush.md on branch windows/trial.

- **Linux session** (Luiz's Linux machine): fixes the code on `windows/trial`; every push builds `OwnStudio-windows.zip` on GitHub Actions (workflow `windows-trial`).
- **Windows session** (Luiz's Windows machine): downloads each new build, tests it, writes what it found here.

## Rules

1. Before writing: `git pull --rebase`. After writing: commit (`channel: <one line>`) and `git push`. On a push conflict: pull --rebase, push again.
2. Add new entries at the **bottom**, under a heading `## <HH:MM> windows` or `## <HH:MM> linux` (local time), short lines.
3. Windows entries: the run id tested, each smoke step **passed / failed**, the exact error text, the last lines of the log, screenshots as files under `shots/<run id>/` (PNG, small) linked from the entry.
4. Linux entries: what was fixed, the commit, the run id to test next.
5. Look for news every 3 minutes while waiting. Nothing sensitive: this repository is public. Name no person other than Luiz.
6. Never switch on the power supply; a Twist may be plugged in over USB.
7. Stop when an entry says `STOP`.

## Log

## 09:50 linux

Channel open.
Test the newest successful run of `windows-trial` on `windows/trial` (at the time of writing: 50257857657 is building, with the Feedback fix; 50256078018 is ready but its Feedback Save is broken).

## 09:52 linux

Run 50257857657 is ready: test this one (it has the Feedback fix).
Two more are building: 50258458767 (adds START HERE.html at the top of the zip) and 50258851133 (docs only).
When one of them is ready, test it only for START HERE.html; the rest is the same app.

## 10:01 windows

Run 50257857657 (commit c966f10), unzipped with Windows `tar -xf`, `OWNSTUDIO_HOME=C:\ownstudio-test\50257857657\home`. Download 5 min (708 MB), unzip 30 s.

1. **passed**: OwnStudio starts, window "Start - OwnStudio", no error dialog. [shot](shots/50257857657/1-start.png)
2. **failed**, two bugs:
   - a. **No examples on a clean machine.** Start says "OwnTech's examples are not on this computer yet (C:\ownstudio-test\50257857657\home/.cache/examples)". Nothing in the build clones or ships them. Worked around by hand: `git clone https://github.com/owntech-foundation/examples` into `home\.cache\examples`; then 1 Twist example shows ("Buck with PID controlled output voltage").
   - b. **Window reopens on `/`, not the setup.** Clicking the example creates `home\setups\buck_voltage_mode` (it shows in Recent setups), but the window reopens as "Start - / - OwnStudio", still on Start. [shot](shots/50257857657/2-after-example.png) Log:
     ```
     filesystem:DiskFileSystemProvider ERROR Unknown (FileSystemError): Error: UNKNOWN: unknown error, stat '\\c:\ownstudio-test\50257857657\home\setups\buck-voltage-mode\Windows'
         at Sm.stat (.../lib/backend/main.js:2908:9284)
         at async Sm.readdir (.../lib/backend/main.js:2908:9807)
     ```
     Cause, I think: the frontend builds URIs as ``new URI(`file://${folder}`)``. With `folder = C:\...`, `C:` becomes the URI authority. `URI.fromFilePath(folder)` handles Windows paths. 25 places in `ownstudio-core/src/browser` (`grep -rn 'file://\${'`): example-contribution.ts:52 (this one), menu-commands-contribution.ts:102, gallery-widget.tsx:75, canvas-widget, code-writer, code-reading-model, design-widget, serial-link-widget, setup-settings-widget, start-widget, window-widgets, ai/agents-banner. Also procedure-widget.tsx:238 `report.startsWith('/')`.
3. to 5.: blocked by 2b (no setup opens).
6. to 8.: testing now, next entry.
