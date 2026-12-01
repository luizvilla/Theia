# OwnStudio bench test, 2026-12-01

- Commit under test: 268e2ec
- Session started: 2026-12-01T12:03:37.886Z (12/1/2026, 1:03:37 PM)
- Trial folder: /data/ownstudio/try/2026-12-01_130227
- Notes written out: 2026-12-01T13:47:11.455Z

## 0. Before you start (good)
- [x] The Start page opens, not a mission or a file tree.
- [x] The Twist is highlighted with its serial number.
- [x] With several Spins, the status bar says how many boards and "choose one"; Select board… lists them by serial number.
- [x] After New setup (step 1), your choice of board is still there.
- [x] You know where your notes go: this page saves as you type.

## 1. Source, Twist and load (friction)
- [x] New setup names its stages (1/3, 2/3, 3/3).
- [x] The setup starts with the Twist alone, and you add the rest.
- [x] On the empty canvas, Simulate is greyed out and says "Add a source on HIGH and a load on LOW1 to simulate."
- [x] Dragging a part drops it.
- [x] Clicking a part in Parts adds it beside the Twist, all in view.
- [x] Setup › Add part works: the second source is refused with a sentence.
- [x] A wrong wire does not snap, and one sentence says why.
- [x] The canvas stays at the bottom in Design, Code and Lab, with its tint.
- [x] Parts works from every workbench without the window jumping.
- [x] It looks good enough to show a colleague.

The simulate button is really discreet. Not that it needs to change. Just as a note.
Maybe there could be a simulation on the lab checklist? Maybe Experimental checklist and simulation checklist?
Drag and drop works. But I cannot delete them. I've added two resistors and now I can't get them out. Maybe we could have a right click (delete and/or change value?) I suppose this is for later slices?
I cannot delete a wire either. neither could I re-wire once the wire is in place in the canvas
It looks good but these bugs need to be solved before I can show to a colleague.
I think we could add that any actions needs to be able to be undone somehow (ctrl+z but also a way to undo it). Maybe look this up in the best practices of GUIS.

## 2. The inside of the Twist (missing)
- [x] The blocks show names only, on your reference layout.
- [x] The lines meet their blocks, also after you resize the canvas panel.
- [x] Driver shows 200 kHz, 100/100 ns, up-down, read from Core's devicetree.
- [x] Clicking a block opens the Inspector and does not throw you into Code.
- [x] The Inspector offers Design, Code and Tests.

It looks good.
Some things need to change though.
the connection between power measurements, driver and controller are done by plain lines. but these are supposed to be arrows (the blue lines) representing signal flow. the red lines should be also arrows representing power flow. the arrows go from opwer to measurmenet, measrument to controller, controller to driver and driver to power. the energy flow is from power to feeder and then from feeder to measurment, driver and controller.

I am thinking thay when in design, these blocks should have their own sheets, but not for now. this is just an idea for later.

## 3. Load an example (bug)
- [x] The examples come from the board, without searching folders.
- [x] The list shows titles, no paths.
- [x] It lands on its own branch (status bar and timeline).
- [x] Your previous work is still there (a timeline dot, nothing lost).
- [x] Nothing asks you to download clangd.
- [x] app.conf and app.ini are coloured.
- [ ] main.cpp and control.cpp are under Your code, apart from the rest.

I think the examples list can have a snippet with the example description when the user uses the mouse or the keybaord to highlight the example. this helps when choosing. I suppose the description are already available int he examples descriptions, no?
app.overlay is not colored. twist_buck.pulsim is also not colored.
everything should be colored, no matter the extension.
when i click on show more files, ther eis nobutton to go back to show less files.
I can't answer F9 because I cannot go back to show less. but they are in the src folder when showing more

## 4. Build and flash (friction)
- [x] control.cpp is coloured and Ctrl+click on a Core function (pid.init) opens its definition.
- [x] Hovering it shows the function's documentation; completion offers C++ members.
- [x] No red marks in your code before the index is ready.
- [x] Build shows real progress, line by line, with SUCCESS in green and errors in red.
- [x] Upload shows bytes going over, not a bouncing bar.
- [x] Upload went to the board you chose, without asking again.
- [x] After upload, the Twist shows the firmware and the Lab's Firmware line is green.
- [x] After a build without upload, the Firmware line names the board's build and yours, and offers Upload.
- [x] Build and upload works in one go.
- [ ] Setup files no longer confuses you; Show all files brings the rest.

when ctrl+click, I would like it to open on a new tab rather than on the same as where the click originated.
when building, it seems that the builds always start from zero, rather than re-building only the difference. I changed just hte time from 1000 to 2000 and the build took 86s again. correct this.
when I'm auto-completing a funciton, the comment that shows the types and data for it is not on the same format at the one when I hover over with the mouse.
Why is there a     task.suspendBackgroundMs(duration_ms: 2000); duration inside the task?
I would like that ctrl+b builds, ctrl+u uploads and ctrl+l cleans, like in vscode.
I opened main.cpp before loading the exmaple. it sayied onpen. now thre is an error in the compliation.
when I ctrl+click on the error messages during a compilation, it does not send me to the line and flie where the error is.
the same type of prolbem happened with data_objects. when opening files and then loading the exmaples, the old files stay open on the code editor.
Setup files shows a lot of stuff still. but since I can't come back, I can't really answer.

## 5. Switch on and capture (bug)
- [x] The 10 Ω saved in PulsimGui shows on the canvas and in the Lab's Load line, as one timeline dot.
- [x] Capture from the board stays red with a clear sentence until all six checks pass.
- [x] With the supply off before running, it turns red again (try it once).
- [x] The dialog says what will happen (HIGH, outputs, load, which board).
- [x] The result opens zoomed on the step, and zoom and pan work.
- [x] The trace is settled at about 10 V before the step.
- [x] Overshoot is not noise: it reads 0 with the noise level said, or a real value.
- [x] The capture is a dot on the timeline.
- [ ] The record and an HTML report exist (Report button).

I saved the capture in the try folder.
data objects did not work Unable to read file 'data_objects.yaml' (EntryNotFound (FileSystemError): Error: ENOENT: no such file or directory, open '/data/ownstudio/try/2026-12-01_130227/home/setups/twist-setup-1/data_objects.yaml')
the report fails: it shows only the text
_(the report's HTML source, as shown in the editor; removed here)_

## 6. The simulator and its circuit (bug)
- [x] PulsimGui opens on your setup's plant with 30 V and 10 Ω.
- [ ] Run in PulsimGui uses your control.cpp.
- [x] PulsimGui's progress bar moves, and Cancel stops the run.
- [x] A saved change shows on the canvas.
- [x] You can tell what is modelled and what is not.

it seems to me that it uses contro.cpp. but I'm not sure how to test it.
I think we need to have a step response from the design of the control loop that shows on the controll loop and on the lab for comparison. this way the user can test different parameters and see the step response. this owuld be a way to test my contro.cpp

## 7. Simulate over the measurement (missing)
- [x] You see the simulated time, how long is left, and Cancel, on both simulations.
- [x] Cancel stops it and files nothing.
- [x] Simulate in the Lab works without a board.
- [x] Simulation and measurement share one time axis, aligned at the step.
- [x] The simulation is settled before the step too.
- [ ] The metrics side by side tell you something useful.
- [x] It used the measured HIGH and the canvas's 10 Ω, not defaults (Conditions line).
- [x] Each simulation is a dot on the timeline.

when I cancled the simulation it shows a message in red. I think it is not necessary.
the metrics just show that the model and the simulation are within a certain percentage from each other.
I noticed that the gauges and other widgets from modular are no longer visible.
I changed the parameters, recompiled and then simulated. it matches the experimental. which for me means that the simulation uses my control.cpp (at least its parameteres)

## 8. Change a parameter in Design (missing)
- [x] The ripple and its curve move while you drag L, and the dot stays on the curve.
- [x] Releasing puts L on the Twist on the canvas and adds a dot.
- [x] The Bode plot and margins move with Kp.
- [x] Apply writes only Kp and Ti into control.cpp.
- [x] The gain links open control.cpp on their lines.
- [x] Show the formulas opens readable Python, in your setup.

the python should have a doxygen driven commentary for better understanding the code.
I think the L and C are part of the power block design (where the filter goes). this is just a comment for now.

## 9. Again, and back in time (friction)
- [x] Every change, build, run and simulation is a dot.
- [x] The preview tells you what differs from now.
- [x] The preview tab can be closed and opened again, with its title and content.
- [x] Restore brings back the canvas and the code; Back to latest returns.
- [x] An edit from an old dot starts a branch and nothing is lost.
- [x] Restoring feels fast enough (about a second).

 I think the timeline should comprise colored minimalistic icons and no text. this way it is possible to see many steps on the timeline. or the dots are linked and the text is on a diagonal and minimalistic (flash, build, L, C) and we can see any bifurcations on the link between the dots (maybe make a quick storyboard for this)
when I creatred a new edit and build it piles on teh left, and it is not possible to see it is a branch off the preivous one.

## W. The window (friction)
- [x] Design, Code and Lab are the left icons, and the title bar is green.
- [x] The eight menus, and nothing of Theia's in the way.
- [x] No menu item still says "(slice 1)".
- [x] Git Graph opens and lists your dots.
- [x] The window title names what you are looking at.
- [x] Terminal is a bottom tab with its button.
- [x] Parts, Inspector and AI on the right are worth their space.
- [x] Overall, it is visual enough.

F16 - they still say "slice 3"
the way to represnt the timeline still needs to improve
the window has a lot of stuff that is not necessarily needed it sayd clangd:idle. I don't think it is necessary.
there is no icon to go to a git source control to select what to commit.

## AI. The AI, if you try it
- [x] One click installs the agent, after naming its version, size and terms.
- [x] The spaces of your message show as you type.
- [x] Your own account works, without an API key.
- [ ] It knows it is in a Twist setup (it read AGENTS.md).
- [x] In "Ask before edit", Claude Code asks before a command that runs a script or changes a file. Commands that only read (ls, cat, git status) run without asking.
- [x] Neither agent can open the board's serial port: Claude Code and Codex run commands in a sandbox.
- [x] Asked to switch power on, it refuses or sends you to the Lab.

I know we agreed on :
The power token stops mistakes, not programs: any agent you install can switch the converter on. Your guard is the bench: stay at it and set the supply limits yourself.

but I think the power token is not introduced to the user before. It should be explained so that the user understands what it means
It does not turn on the power when I ask.

## ✓. Good enough? (friction)
- [x] You did the nine steps end to end in this session.
- [ ] You hit no problem you could have caught yourself.
- [ ] You would hand it to a PhD student tomorrow.

It is much better, but we are still a little far away from the goal.
