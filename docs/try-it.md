# Trying OwnStudio 2.0 (slice 1)

This is for your test session: the nine steps of SPEC §2, on the Twist, in one or two hours. The question at the end is the exit criterion of slice 1: **is it good enough**, functional with no problem you could have caught yourself?

## Before you start

```sh
cd ~/code/examples && git checkout ownstudio/buck-extras      # the buck example with OwnStudio's firmware (E21)
cd /data/ownstudio/Theia && (cd app && npm run build)          # if the app changed since the last build
scripts/try-ownstudio.sh
```

The script stops before starting anything in two cases, and says what to run. Either the app's Python does not have the exact-edges Pulsim (stock 2.0.0 gives wrong curves at 100 ns, with no warning), or the computer has no file-watching room left. In the second case OwnStudio starts but never notices a new branch, a new file or a PulsimGui save; VS Code and Nextcloud together can use up the limit.

**To keep focus while testing**, open the **checklist address the script prints** in a browser: one step at a time, what to do, what you told me in the trials, a few checks, a verdict and notes. Each trial is its own session, kept in that browser; **New session** starts an empty one, **Earlier sessions** reads the others, and nothing is deleted. At the end, **Download notes.md** into your trial folder: it carries the commit under test and the session's start. The address works while the script's terminal is open. Opened as a file instead ([bench-checklist.html](bench-checklist.html)), the page works too, with the commit typed by hand; your answers of 19 November, if that browser still has them, are under Earlier sessions there, as a browser keeps a file's answers apart from an address's.

The script gives you a fresh OwnStudio home and profile under `/data/ownstudio/try/<date-time>/`: your setups go to `home/setups/`, and it creates `notes.md` with one heading per step. Nothing touches `~/OwnStudio` or an earlier trial; run it again for a clean start.

The Twist on USB, **10 Ω on LOW1**, the supply **off** until step 5, set to 30 V with a **2 A limit** (at 1 A it tripped at switch-on on 20 November). Switching on happens only in step 5, only with you there.

Known limits, so you don't lose time on them:
- **The canvas's values.** Parts come with 30 V, 1 A and 33 Ω, and typing a value on the canvas is slice 2. The load becomes your 10 Ω through PulsimGui, in step 5. The source's 1 A cannot change from the window in slice 1, so the records file `source_limit_A 1` although your supply is at 2 A. The checklist cannot see a supply's limit either.
- **The AI.** Signing in without a terminal is still open ([#49](https://github.com/luizvilla/Theia/issues/49)): on a machine with no Claude or ChatGPT login, the agent stops and asks for one. When its sandbox refuses something, Claude Code may suggest `sandbox.excludedCommands`, which does nothing in OwnStudio ([#52](https://github.com/luizvilla/Theia/issues/52)).
- **The simulator** compiles `control.cpp` against OwnTech's control library. The script points it at a cached copy; a setup does not yet find the copy PlatformIO downloads.
- **Several Spins plugged in.** The status bar says "2 boards · choose one": **Board › Select board…** lists them by serial number, and the setup remembers your choice (F8), also when you chose on the Start page (F19).
- **Slice 2 and later** items say so in the menus ("(slice 2)"); clicking one tells you which step brings it.

## The nine steps

**1. Source, Twist and load.** On the Start page, click **New setup on the Twist** and give it a name. The window opens on the setup. On the still empty canvas, the Lab's **Simulate** is greyed out and says what is missing. In the **Parts** tab (right), drag a **DC source** onto the canvas (bottom), then click **Resistor**; **Setup › Add part** adds parts too, and refuses a second source. Wire the source to **HIGH** and the resistor to **LOW1**. Try a wrong wire (the resistor on HIGH): it should refuse with one sentence. Selecting a part shows its values in the Inspector, read-only. In slice 1, Vin and Rload change through PulsimGui (steps 5 and 6) and L and C through Design (step 8).

**2. The inside of the Twist.** Double-click the Twist. Five blocks on your reference layout; click **Driver**: the Inspector shows the legs, 200 kHz, 100/100 ns, up-down, read from Core's devicetree. Read-only in slice 1.

**3. Load an example.** **File › Examples › Examples of the board…**, then **Buck with PID controlled output voltage** (marked + OwnStudio extras). It lands on its own branch (`buck-voltage-mode`, status bar and timeline); the previous `src/` stays on the setup's first branch.

**4. Build and flash.** In **Code**, **Setup files** lists **Your code** (`main.cpp`, `control.cpp`) and the **App** files; **Show all files** brings back the whole tree (F9). Open `src/control.cpp`: Ctrl+click and hover on `pid.init` follow the code once the background index is done (a few minutes after a setup opens; Build output shows it). The toolbar above the editor has **Build**, **Upload**, **Build and upload**. Build takes about a minute (progress in **Build output**, success in green); then Upload. The Twist on the canvas shows the firmware's identity, and the Lab checklist's **Firmware** line turns green when the board reports the same build (confirmed on your Twist on 20 November). After a change built but not uploaded, the line names both builds and offers **Upload**.

**5. Switch on and capture.** First, supply still off: **Lab › Open in PulsimGui**, set Rload's resistance to 10 and save. The canvas follows and the Lab's **Load** line says "10 Ω on LOW1"; close PulsimGui. Then supply on. In **Lab**, the checklist (left) must reach 6/6: board, firmware, HIGH measured within 10 % of the canvas, outputs, load, procedure. Then **Capture from the board**, read the dialog, confirm. The reference steps from 10 to 12 V, from a settled start; the result opens on the step (drag to zoom, Shift+wheel to pan, **Whole run**). The capture is a dot on the timeline. Afterwards, the **Data object table** (Lab) must show the converter's **Mode** at 0.

**6. The simulator, same parameters, its circuit.** On the result, **Open in PulsimGui**: the setup's own plant, with the canvas's 30 V, 10 Ω, L and C applied, and your `control.cpp` as its C-Block. **Run** there shows its progress and can be cancelled. Change Rload to 12 and save: the canvas follows. Set it back to 10 and save before you go on.

**7. Simulate over the measurement.** Back in the result, **Simulate at these conditions**: the simulation (dashed) is drawn over the measurement (solid), with the metrics side by side. It shows the simulated time, how long is left, and **Cancel**. In the Lab, **Simulate** runs the same capture with no board.

**8. Change a parameter in Design.** **Design** (left): **Output filter**. Drag **L per leg**: the ripple and its curve follow live; releasing puts L on the Twist on the canvas and in the plant, and adds a dot to the timeline. **Control loop**: change Kp or Ti and watch the Bode plot and margins; **Apply to the code** writes them into `control.cpp`, and the notification and the sheet link to their lines. **Show the formulas** opens the Python behind each sheet, in your setup.

**9. Again, and back in time.** Build and upload, capture again (Load line still at 10 Ω), simulate again. Then supply off: a dot from before step 5 brings back 33 Ω, so don't capture from it. Every change, build, run and simulation is a dot on the **timeline** (bottom). Click an earlier dot: the preview shows what differs from now; **Restore here** goes back (canvas, code, Lab all follow), **Back to latest** returns. Editing from a restored dot starts a branch; nothing is lost. **History › Milestone…** names the current state.

**The AI (optional).** The **AI** tab (right): type `@` to pick **ClaudeCode** or **Codex**. On your first message it offers to install the agent with one click (Claude agent SDK 0.3.332, about 190 MB; Codex 0.172.0, about 175 MB), in OwnStudio's folder. The agent uses your own account. Both read the setup's `AGENTS.md` and run their commands in a sandbox that cannot open the serial port; Claude Code does not start without its sandbox (bubblewrap and socat, which the AI tab offers to install). In **Ask before edit**, Claude Code asks before a command that runs a script or changes a file, while commands that only read (`ls`, `cat`, `git status`) run without asking. In **Edit automatically**, simple file commands run without asking too. Rules in your own `~/.claude/settings.json` also apply. The power token stops mistakes, not programs: the guard is you at the bench, with the supply's limits set by hand ([ADR 0031](adr/0031-ai-agents-and-takeover.md)).

## Taking notes

Write in `notes.md` as you go, under the step you are on: where, what happened, what you expected, and a mark (**bug**, **friction**, **missing**, **idea**, **good**). Screenshots can go in the same folder. Don't sort or polish: the grilling afterwards turns them into decisions.

## After testing

Send me the path of your `notes.md`. We go through it one round of questions at a time, until we agree whether slice 1 is good enough, and what slice 2 changes first. The slice report ([step-5-slice-1-report.md](step-5-slice-1-report.md)) puts every storyboard frame beside its screenshot, and lists what waits for you.
