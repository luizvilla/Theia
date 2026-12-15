# Decision log

Every question asked during the specification sessions, the recommendation made, and the answer given. Newest round last. Decisions that are hard to reverse are also recorded as [ADRs](adr/).

## Starting brief (2026-11-06)

A Theia application for power electronics, inspired by contemporary multi-workspace software (video editing), with three workbenches:

- **Design**: turn ideas into specifications, estimate open- and closed-loop behaviour, design the control.
- **Code**: turn the design into embedded software (state machines and so on), either as text code (as in VS Code with the OwnTech Power API) or through AI-assisted or visual programming (Node-RED style).
- **Lab**: validate the converter, both by simulation that runs the code and by experiments that drive instruments, through Python scripts, notebooks, AI-assisted or visual programming.

It should merge the current VS Code + Power API experience with the Pulsim firmware-in-the-loop work (Core2, branch `test/microinverter-validation-v2`, ADR 0001 there) into one interface.

Critique raised before round 1: the three workbenches were split by tool rather than around one shared object. Simulation appeared in both Design and Lab, and the authoring styles appeared in both Code and Lab.

## Round 1 (2026-11-06)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q1 | Who is v1 for? | OwnTech learners growing into researchers; not industry. | Prototype tested with students, teaching colleagues, research colleagues and PhD students. Only the PhD students know OwnTech. | this log |
| Q2 | OwnTech-only hardware? | Yes, with a target seam for later. | Yes. Could be Twist-only if simpler. | [ADR 0001](adr/0001-owntech-only-scope.md) |
| Q3 | One shared converter project? | Yes, plain files in git. | Yes. A converter is described by five blocks: power, measurement, control, driver, feeder. | [ADR 0002](adr/0002-one-shared-converter-project.md), glossary |
| Q4 | Simulation as a target, not a workbench? | Yes. | Yes. | [ADR 0003](adr/0003-simulation-is-a-target-not-a-workbench.md) |
| Q5 | Text + AI, no visual programming in v1? | Yes. | Yes. | [ADR 0004](adr/0004-text-plus-ai-no-visual-programming-in-v1.md) |
| Q6 | Custom Theia app rather than VS Code extensions? | Yes. | Yes. | [ADR 0005](adr/0005-custom-theia-application.md) |

### Consequences of round 1 that later rounds must resolve

- Most v1 testers do not know OwnTech, so the first-run experience cannot expose PlatformIO, Zephyr or the raw file tree.
- The five-block description raises boundary questions: which block owns the ADC, PWM generation and dead time; whether "feeder" is the right word; where the source and load sit.
- If v1 is Twist-only, the hardware is fixed, and it is unclear what the Design workbench designs.

## Round 2 (2026-11-06)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q7 | Where are the block boundaries? | At the pins; whole MCU in Control. | Power: switches, filters, safety devices (fuses, relays, PTCs), connectors, thermal interfaces, hot side of sensors. Measurement: conditioning/amplification up to the MCU pin. Control: MCU, ADCs, industrial informatics incl. outside communication, PWM generation, relay/trip actuation. Driver: PWM to switches, bootstrapped or not, switch-dependent. Feeder: centre, auto-start, filtering for a quiet DGND, protection. The isolation barrier's place depends on converter type and standards. | glossary, [reference drawing](images/five-blocks-reference.png) |
| Q8 | Rename feeder? | Auxiliary supply; describe only in v1. | Yes, **auxiliary power supply (APS)**. Luiz will keep saying "feeder" for a while. | glossary |
| Q9 | Add an Environment outside the converter? | Yes: source, load, instruments; comms stay in Control. | Yes. Power flows from somewhere to somewhere; the outside-world link through Control is missing from the drawing. "Control" may need a better name. A second, non-canonical reference drawing was supplied. | glossary, [reference drawing](images/environment-reference-software-defined-converter.png) |
| Q10 | Twist-only, no hardware sizing in v1? | Yes. | **No.** Either expose the Twist's sizing or start from the Ownverter (no output filter). The user study must give feedback on Design's breadth and depth. | [ADR 0006](adr/0006-design-workbench-includes-hardware-sizing.md) |
| Q11 | Desktop only for v1? | Yes. | Yes, as frictionless as possible. | [ADR 0007](adr/0007-desktop-only-v1.md) |
| Q12 | Block diagram as home, IDE opt-in? | Yes, like Arduino IDE 2. | Yes. It must be a landing page that makes people want to go on. | glossary (Home) |

## Round 3 (2026-11-06)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q13 | Rename the control block? | "Digital block". | Some people think analog rather than digital. Proposed "industrial informatics block". **Open**, back in round 4. | — |
| Q14 | Power ports instead of source/load? | Neutral port names. | Yes to power ports. High/low voltage side (used in the past, and in the OwnTech API: `V_HIGH`, `V1_LOW`, `V2_LOW`) should be a property of the port, since it is ambiguous as a name. | glossary |
| Q15 | Protection as a chain across blocks? | Yes. | Tends to agree. How does this relate to what standards require for isolation, and how is it kept distinct from isolation itself? **Partly open.** | glossary (Protection chain) |
| Q16 | One safety envelope enforced everywhere? | Yes, in four places. | Yes, and go further: select standards that give the envelope's maximum ratings. Isolation will come up; should isolation be part of a safety block? Where would it sit? Should safety be shown over the functional blocks as "requirement blocks"? **Extension open.** | [ADR 0009](adr/0009-one-safety-envelope.md) |
| Q17 | Twist or Ownverter for v1? | Twist. | Twist. | [ADR 0008](adr/0008-twist-first.md) |
| Q18 | Clickable mock-up before the real pipeline? | Yes; real pipeline is months. | Yes to a mock-up first. Disputes "months": the Pulsim integration took a few prompts with AI assistance. | this log |
| Q19 | Online data platform out of v1? | Yes. | Yes. The second drawing was only a reference. | this log |
| Q20 | AI autonomy levels? | Free / confirm / never. | Yes, plus: a human can grant the AI the right to run automated tests, by setting the bench current and voltage limits after the AI has proposed and confirmed them. | [ADR 0010](adr/0010-ai-agent-autonomy-levels.md) |
| Q21 | Landing page with guided missions? | Missions, recent, blank. | Tends to agree; asked how competitors do it. Answered in round 4. | — |

## Round 4 (2026-11-06)

Competitor landing pages (answer to Q21): CCS 20 shows a Get Started view that detects a connected TI board and points to Resource Explorer examples (TI advises against blank projects). Simulink's Start Page has templates, examples and a Learn tab with the ~3 h Onramp course that saves progress. Typhoon has a launcher plus Example Explorer and the online HIL Academy. Arduino IDE 2 opens a blank sketch with examples in a menu. PLECS and imperix rely on demo models and online knowledge bases. No one offers guided paths that end in a real hardware result.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q13 | Name of the block that runs control? | Controller block; "control law" for the discipline. | Controller is fine. | glossary |
| Q22 | Envelope, protection, isolation as three concepts; isolation as an attribute of the bridge blocks? | Yes. | Yes, three separate concepts. But how are they handled without three added elements that make it too complex? **Handling open.** | glossary (Bridge block, Isolation barrier) |
| Q23 | Safety as a red overlay in a requirements layer, not a block? | Two layers: build and requirements. | Likes two layers, but things tend to come in threes: what is the third layer, if any? **Open.** | — |
| Q24 | One curated low-voltage teaching profile, indicative only? | Yes; which standards do colleagues use? | OK. Teaching colleagues do not work with specific standards, so this is an added advantage. | [ADR 0009](adr/0009-one-safety-envelope.md) |
| Q25 | Unattended-run right granted per campaign, limits read back, revoked by any trip? | Yes. | Yes. | [ADR 0010](adr/0010-ai-agent-autonomy-levels.md) |
| Q26 | Mock-up as the real Theia app with canned data that turns into the skeleton? | Yes, with a fixed date. | Yes. A few discussions with colleagues, and a **working skeleton in about one month** to test with students. | [ADR 0012](adr/0012-mock-up-grows-into-skeleton.md) |
| Q27 | Which OS? | Windows + Linux. | Mostly Windows, PhD students included; Linux too. macOS later (one client uses it, not her students). | [ADR 0011](adr/0011-windows-first-linux-second.md) |
| Q28 | Board detection and saved mission progress? | Yes. | Yes. Also check the hash of the code on the board (as in the test bench) and ship pre-built binaries (as modular does). | this log |

New question raised by Luiz: should modular (ThingSet, binary upload, dashboards, buttons) inspire the Lab? Findings: modular is an Electron + Freeboard desktop app with serial and ThingSet-over-CAN data sources, uPlot plots, CSV recording, mcumgr flashing and JSON dashboards. A Theia migration of modular was already started (`owntech_extension_overhaul` branch, Theia 1.71.1, Electron app, `modular-dashboard` plugin, implementation journal for phases 0 to 2). `test_bench_code` ships a pre-built `spin_code_compiled.mcuboot.bin`. Taken up in round 5.

## Round 5 (2026-11-06)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q22/Q23 follow-up | Third layer "Evidence"? | Requirements / Build / Evidence. | Likes the idea, doubts the word: "Evidence"? "Data"? "Validation"? Maybe "Specs, Build, Validation", or V-model naming. **Naming open.** | — |
| Q29 | One safety panel: envelope edited, isolation switches suggested, protection checklist derived? | Yes. | Yes. | this log |
| Q30 | Three layers on Home, evidence coloured by latest test record? | Yes. | Yes (naming open, see above). | this log |
| Q31 | One app with modular? | Yes, built on modular's Theia branch, agree with Jean. | Yes, this app aggregates the whole workflow and will retire modular; a modular-like part goes into Lab. The Theia experiment in the modular folder is abandoned. Jean follows modular's progress. | [ADR 0013](adr/0013-one-app-retires-modular.md) |
| Q32 | Panels and procedures, no logic in panels? | Yes. | Yes: procedures are like scripts; panels monitor incoming data and trigger outgoing signals. | [ADR 0014](adr/0014-lab-panels-and-procedures-over-one-data-object-table.md), glossary |
| Q33 | ThingSet as the single variable dictionary, simulator speaks it too? | Yes. | Yes; makes it easy to amend data for a given development. | [ADR 0014](adr/0014-lab-panels-and-procedures-over-one-data-object-table.md), glossary |
| Q34 | Build identity, comparison on Home, pre-built mission binaries? | Yes. | Yes. | glossary |
| Q35 | How do Windows students compile for the simulator? | Bundle a portable host compiler. | (a), bundle it. Asked whether this is a solved problem or a real limitation. | [ADR 0015](adr/0015-bundled-host-compiler.md) |
| Q36 | One mission for the skeleton? | "Hold 12 V on the Twist". | One mission, based on the existing Twist buck voltage-mode example (`examples/TWIST/DC_DC/buck_voltage_mode`). Basing missions on examples opens the way to turning all examples into missions later. | glossary (Mission) |

Findings after round 5:

- **Windows is solved, not yet implemented.** Pulsim 2.0.0 ships `win_amd64` wheels and loads the firmware block with `ctypes.CDLL`, which accepts a `.dll`. What blocks Windows is Core2's `build.sh` (bash, `g++ -shared`, `-fsanitize=undefined`) and the absence of a compiler on student machines. Pulsim's inline compile path also assumes GCC-style flags and names its cache files `.so`, which is harmless on Windows but worth an upstream fix.
- **The buck example has no hardware-free seam.** Its control law sits in `loop_critical_task` and calls `shield.sensors` and `shield.power` directly, and its user interface is a serial console menu, not ThingSet. Core2's `controlStep` seam (its ADR 0001) was added by hand for one application. The OwnTech examples repository holds 57 example folders. Taken up in round 6.
- ThingSet over serial exists in Core4 on branch `serial_thingset_example_modular`.

Twist facts gathered from `~/Documents/HARDWARE/TWIST` (v1.4.3, last commit 2025-11-28):

- Bidirectional, 300 W, 200 kHz with interleaving. Two low-side channels (12 to 72 V, 8 A each, 16 A in parallel) and one high side. The documentation gives the high-side range inconsistently: "10 V to 100 V", "10 V to 110 V" and "12 V to 100 V" all appear.
- Per power leg (`PowerLeg.kicad_sch`): a 33 µH inductor and 33 µF capacitors, plus a 47 µF capacitor. The schematic sheet for the auxiliary supply is named `Feeder.kicad_sch`.
- Sensors: low-side and high-side currents through isolated Hall-effect sensors (±20 A), and high-side voltage through a divider plus an isolation amplifier. The measurement bridge block is therefore isolated on the Twist.
- Operating modes come from the getting-started guide: buck (HIGH in, LOW out), independent, boost (LOW in, HIGH out), single-phase buck inverter, buck PFC. Each mode also says whether the electrolytic capacitor is fitted.
- The buck voltage-mode example asks for a 20 to 60 V DC supply.
- OwnModels holds PLECS and Simscape models. No Pulsim model of the Twist was found; Core2's `full_model.pulsim` is the uSolarVerter.

## Round 6 (2026-11-07)

Luiz's framing: the ThingSet serial example in Core4 is the basis of the work. It is assumed to cover buck and boost already, and will be extended to inverter operation.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q37 | Layers named Specification · Build · Verification? | Yes ("evidence" is a false friend in French). | Yes. | glossary |
| Q38 | Virtual Twist (host version of the API)? | Yes. | Objects: it would not test the real API, and the Theia app would have to maintain a copy of the API. Counter-proposal: extra elements in the API itself, also compiled, that let measurements come from the simulation. **Adopted.** | [ADR 0016](adr/0016-simulation-backend-inside-the-core-api.md), glossary |
| Q39 | Board rating vs mission envelope? | Yes. | Yes. | glossary |
| Q40 | Board description in the hardware repo? | Yes. | Yes. Where does that repo live, is it shipped, can it be added via git to import any board with a standard description, and can the API's `.dts` be used? | [ADR 0017](adr/0017-board-descriptions-in-hardware-repos.md) |
| Q41 | Check the Twist plant model against the bench first? | Yes. | Yes; write a test procedure for the model, as done for the model tests in Core2. | this log |
| Q42 | Mission files next to each example? | Yes. | Prefers one generic firmware based on the ThingSet serial example, giving maximum flexibility on the Twist. Missions would put that firmware into a given state. This avoids many examples with different communication tasks and single-character serial commands. **Follow-up in round 7.** | — |
| Q43 | Merge Core4's branch into Core main or pin it? | Merge if within reach. | Asked whether Core4 changes the core or only adds an app on top, since Core holds an empty `main` and project specifics could live in `app.conf`. | finding below |
| Q44 | Start from the Theia IDE template at the current Theia release? | Yes. | Yes. | this log |
| Q45 | Installer bundles PlatformIO packages for offline first build? | Yes. | Yes. | this log |

Findings for round 6:

- **Core4 (`serial_thingset_example_modular`) is an app on top of Core, with three leaks.** It is based on OwnTech `main` at `294dfb2` (2026-07-30), carries 38 commits, and is one commit behind OwnTech `main`. Nearly all changes are in `src/`: `app.conf` (enables ThingSet, shell and serial; switches off logging), `app.overlay`, `main.cpp`, `thingset_callbacks.cpp`, `user_data_objects.*`, the scope capture, and Python/MATLAB tools with tests. Three changes reach Core itself:
  - `zephyr/CMakeLists.txt`: changes the shield to `twist_v1_4_2` and lists the app's extra sources;
  - `platformio.ini`;
  - `owntech/scripts/pre_bootloader_serial.py`: picks the right interface on composite USB devices and refuses to fall back to another board. This is a genuine Core fix and deserves its own upstream PR.
- **The Core4 firmware is a configurable tester.** Each power leg has `buck`/`boost` flags, duty cycle, reference, a tracked variable, capacitor and driver switches, phase shift, rising and falling dead time, and `v_max`. There are six calibration channels with gain and offset, plus board metadata (version, serial number). Its modes are `IDLE`, `POWER_ON` and `POWER_OFF`. Inverter operation is not there yet.
- **The Twist devicetree** (`sensors.dtsi`, `twist_v1_4_2.overlay`) already describes every sensor, its ADC channels and its default gain and offset. It does not hold ratings, component values, modes or isolation.
- **Zephyr dependencies of the API upper layers:** the shield API (about 3.3k lines) uses `kernel.h`, the console, and many devicetree macros. The task API uses `kernel.h` (threads, sleep, yield, work queues). The spin API (about 6.7k lines) also uses DMA, GPIO, UART, CDC-ACM, MCUboot and reboot.

## Round 7 (2026-11-07)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q38 follow-up | (Luiz) Does the simulator need all the simulation-backend plumbing? Core2 does without it. | — | Answered in round 8: Core2 avoids it because its control logic sits in a hardware-free function. Since missions carry their own `main.cpp`, they can be written that way. | [ADR 0018](adr/0018-skeleton-simulates-a-hardware-free-control-function.md); ADR 0016 deferred |
| Q46 | Generic chassis firmware with a control-law slot? | Yes. | Misunderstanding. The intent is that ThingSet replaces the communication task as a standard way to exchange data with the board (partly the interface with the environment, here the computer), while the code stays mostly the examples' code. Data objects shown as a table that can be amended and that generates more data objects. | [ADR 0019](adr/0019-thingset-replaces-the-communication-task.md), glossary (Data object, Data object table) |
| Q47 | Where does the firmware live? | Examples repo. | (b) examples repo; for the mock-up, Luiz's fork of the examples. | this log |
| Q48 | Mission = one file describing a firmware state? | Yes. | The mission holds all that **plus its `main.cpp`**, so students have firmware to iterate on. This also helps pull the existing examples into the app later. | glossary (Mission) |
| Q49 | Buck only in the skeleton? | Buck, boost stretch, inverter later. | Buck only for now. | this log |
| Q50 | Four-week plan with a fallback rule? | Yes. | Call them four **steps**, not weeks. If step 1 stalls that is fine; the month is not a tight deadline. | [plan](plan.md) |
| Q51 | Who builds it? | Luiz + AI, one PhD student on the plant model, ask Jean about panels. | Luiz builds it all, and asks the others to test it. | this log |
| Q52 | Study measures: step completion and time, SUS, three open questions on Design, think-aloud observer? | Yes. | Yes. | [plan](plan.md) |
| Q53 | Interface language? | English UI, missions in French and English. | English only; students will adapt. | this log |

## Round 8 (2026-11-07)

Answer to Luiz's Q38 follow-up: Core2 needs no plumbing because its control logic is in `controlStep()`, which calls no `shield.*` functions. Only that function is compiled into Pulsim. The buck example calls `shield.sensors` and `shield.power` inside `loop_critical_task`, so running it unmodified would need the API on the host. Missions carry their own `main.cpp` (Q48), so they are written Core2-style and the plumbing is deferred (ADR 0018).

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q54 | Core2 testing vocabulary and tooling, plus L2 for the bench? | Yes. | Yes. | [ADR 0020](adr/0020-core2-testing-vocabulary-with-l2.md), glossary |
| Q55 | Each requirement has at least one test case, and the link is checked? | Yes. | Yes. | [ADR 0020](adr/0020-core2-testing-vocabulary-with-l2.md) |
| Q56 | Firmware scope only for bench waveforms in the skeleton? | Yes. | Yes. | [ADR 0020](adr/0020-core2-testing-vocabulary-with-l2.md), glossary |
| Q57 | Design: analytic Python models visible to students, with a Pulsim AC cross-check? | Yes. | Yes. | this log |
| Q58 | `data_objects.yaml` as source, C generated? | (a). | (a), so a table can be built from the YAML for easier visualisation. | [ADR 0021](adr/0021-data-objects-yaml-generates-c.md) |
| Q59 | AI provider and who pays? | University key with a cap; AI optional. | Suggests a local AI when a student has no API key, rather than sharing his own key. **Follow-up in round 9.** | — |
| Q60 | Licence and name? | LGPL-2.1, OwnStudio. | LGPL-2.1, OwnStudio. | [ADR 0022](adr/0022-name-and-licence.md) |

## Round 9 (2026-11-07)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q61 | Where does the AI run without a key? | Lab GPU server, then own key, then local. | Look up whether the University of Toulouse provides an AI to students; that is option 1, then own key, then local. | [ADR 0023](adr/0023-ai-endpoint-order.md) |
| Q62 | Mission folder layout? | As proposed, with `control_step.cpp`. | No need for `control_step.cpp`; `main.cpp` can hold the firmware. What is needed is `app.ini`, `app.conf`, `app.overlay` for some examples later. **Pushed back in round 10.** | — |
| Q63 | Converter projects as git repos with automatic checkpoints per mission step? | Yes. | Yes. | this log |
| Q64 | Bottom workbench bar Home · Design · Code · Lab, Ctrl+1…4, per-workbench layout, target and board status? | Yes. | Yes. | this log |
| Q65 | Reuse modular's dashboard format and widgets? | Yes. | Yes, but asked whether it would import easily, given modular is built on Freeboard and Node.js. **Answer: no, not as is.** | [ADR 0024](adr/0024-panels-rebuilt-natively-modular-format-subset.md) |
| Q66 | App updates by new installer; missions and board packs by git? | Yes. | Yes, keep it simple for now. | this log |

## Round 10 (2026-11-07)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q67 | Keep a separate hardware-free `control.cpp` (needed to compile the control law on the PC for Pulsim), plus `app.ini`, `app.conf`, `app.overlay`? | Yes. | Yes. | [SPEC](../SPEC.md#9-missions-and-the-landing-page) |
| Q68 | Is LAAS ZRR? Does a university AI service offer an API? | Luiz checks both. | LAAS is ZRR, which is not a problem at this stage. Assume no university API for now. Luiz also wants to connect Claude. | [ADR 0023](adr/0023-ai-endpoint-order.md) |
| Q69 | Wrap up into one SPEC.md and a shareable page? | Yes. | Yes. | [SPEC](../SPEC.md) |

The design tree is fully visited. Open items are listed in [SPEC §15](../SPEC.md#15-open-items).

---

# Step 5 grilling, after Luiz's trial of 2026-11-10

Luiz tried OwnStudio end to end ([his notes](design/trial-2026-11-10-notes.md)) and found it cumbersome. These rounds turned his notes into a new direction. Recorded in [ADRs 0025–0032](adr/), the [glossary](../GLOSSARY.md) and [SPEC 2.0](../SPEC.md). Design references: [canvas styles](design/canvas-styles.html), [test sequence editor](design/test-sequence-blockly.html), [storyboards](design/storyboards.html).

## Round 11 (2026-11-10): the roast of the trial

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q70 | The objective? | A student completes the five mission steps in 65 min without help. | No: a colleague or PhD student builds a setup on a Twist (drag source, Twist, load; set up the inside; load an example; build and flash; a simple capture; simulate with the same parameters, overlaid; change design or code; rerun), all in one tool. | SPEC §2 |
| Q71 | One canvas, two zoom levels, always visible at the bottom? | Yes. | Yes; propose better-looking designs. | [ADR 0026](adr/0026-setup-canvas.md) |
| Q72 | Parts pre-placed by the mission? | Pre-placed, palette later. | Palette now; the setup starts empty; the simplest case refuses source–Twist–source and load–Twist–load. | ADR 0026 |
| Q73 | A block click opens an inspector? | Yes. | Yes, with Design, Code and Tests as buttons. | ADR 0026 |
| Q74 | Workbenches on the left icon bar; green title bar? | Yes. | Yes. | SPEC §5 |
| Q75 | Design as a live form, Python computing? | Yes. | Yes. He never saw the Bode plot (step 2 opened `sizing.py`). | SPEC §7 |
| Q76 | Code shows the student files only, with language support? | Yes. | Yes, `main.cpp` included: its setup may need tweaking. | SPEC §8 |
| Q77 | Interactive plots zoomed on the event; real progress? | Yes. | Yes. | SPEC §9 |
| Q78 | Refuse a dead HIGH and the wrong board? | Yes. | Yes; the profile partly from the bottom pane, details in the Lab. | SPEC §9 |

## Round 12 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q79 | Example as base, mission on top? | Yes. | The **board** is the base: it opens examples, the design sheet and lab procedures. A mission is a guided tutorial. | [ADR 0025](adr/0025-the-board-is-the-root.md) |
| Q80 | Canvas or example owns the hardware? | Canvas wins. | The board owns everything; the canvas matches things together and chooses what to observe. Its background follows the tab. | ADR 0025, 0026 |
| Q81 | Inside-the-Twist settings: generated `setup.cpp`? | Generated, with "take over". | The canvas is the source of truth but code edits must flow back. | [ADR 0027](adr/0027-setup-round-trip.md) |
| Q82 | Topology rules for the first version? | One source on HIGH, one Twist, one load on LOW1. | Yes, simple first. | ADR 0026 |
| Q83 | A form that writes a procedure? | Yes. | Like today: scope captures retrieved into a data folder (as Core2), rendered nicely. | SPEC §9 |
| Q84 | Read-only generated schematic? | Yes. | Use PulsimGui (AppImage on this machine): can it be added? | Q88, Q109 |
| Q85 | What is simulated? | ADR 0018 plus setup. | Tell the user what the harness feeds and what Pulsim models; import setup details where possible. | SPEC §10 |
| Q86 | Profile from the canvas, 10 % check? | Yes. | Yes: the Lab checks automatically before Run goes green. | SPEC §9 |
| — | (Luiz) The AI companion | — | Like VS Code: link a ChatGPT or Claude account; OwnTech and power-electronics skills. | Q94 |

## Round 13 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q87 | "Board pack", "Mission"? | Board pack, Example, Setup, Mission. | Not "pack" (see what others use), "Tutorial" instead of "Mission". Example and Setup kept. | Q96, glossary |
| Q88 | Same canvas, tab-dependent; probes in the Lab? | Yes. | Yes. Code on the source and load may come (instrument scripts). The Lab also has a test sequence; no-code, generating Python. | ADR 0029 |
| Q89 | Round-trip on recognised calls? | Yes. | Yes: back and forth on save, recognised calls inside the setup routine only. | ADR 0027 |
| Q90 | Scope capture as default? | Yes. | Yes, through ThingSet. Slow code (state machines) needs widgets and slow plots like modular; fast code needs the scope. | Q99 |
| Q91 | PulsimGui: what to do? | Adopt `.pulsim`, draw it, button later. | Too much work to re-create PulsimGui; a button, and room for PLECS or MATLAB later. | Q100, Q107 |
| Q92 | A simulation sheet? | Yes. | Yes, but good-looking, not an endless table; as the competition does. | Q101 |
| Q93 | Run green only after checks? | Yes. | Yes, and it keeps checking: back to red if something goes off. | SPEC §9 |
| Q94 | Claude Code and Codex integrations, skills in the board? | Yes. | Yes, and consider shipping a light AI specialised in power electronics. | Q103, Q110 |
| Q95 | Power only through OwnStudio's dialog? | (b) token. | (b), with an "AI takeover" button that appears only when enabled. | [ADR 0031](adr/0031-ai-agents-and-takeover.md) |

## Round 14 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q96 | Board, Example, Setup, Tutorial? | Yes. | Yes. | glossary |
| Q97 | Sequences of steps, no-code, Python underneath? | Yes. | Yes; find an editor; drag variables into boxes; call it a test flowchart. A procedure is more than the flowchart (setup, data). | Q105 |
| Q98 | Instrument driver hook? | Yes. | Hook now, real drivers later from existing projects. | SPEC §9 |
| Q99 | Monitor and Capture probe modes? | Yes. | Yes, and the user must see which mode they are in (colour). | Q106 |
| Q100 | "Open in PulsimGui" over an external-simulator interface? | Yes. | Yes. Core2 runs Pulsim and opens the GUI: doesn't it simulate there? Could Simulate happen in PulsimGui, with "save changes" exported to the model? | Q107 |
| Q101 | Fidelity chips on the canvas? | Yes. | The user will want to edit and see the model: how? | Q107 |
| Q102 | Canvas style C (nodes) with D's palette? | Yes. | Yes, but how does the user export a wiring diagram? The Twist docs have them. | Q109 |
| Q103 | Offline AI in three stages? | Yes. | Yes, ambitious even without training. | Q110 |
| Q104 | Takeover limits? | One sequence, 30 min, revoked on red, change or Stop. | Yes. | ADR 0031 |

## Round 15 (2026-11-10)

Facts found: Core2's plant is a `.pulsim` file with the firmware as a C-Block; its runner loads it without Qt; `open_gui.sh` runs PulsimGui with a Core backend calling the same runner. The Twist docs hold draw.io wiring and circuit diagrams per topology.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q105 | Procedure contains a test flowchart; UML subset; React Flow? | Yes. | Agreed, but Blockly to customise: can it nest? | Q111 |
| Q106 | Monitor blue, Capture amber? | Yes. | Yes. | SPEC §9 |
| Q107 | Adopt Core2's simulation pattern (replaces A11)? | Yes. | Yes. | [ADR 0028](adr/0028-simulation-follows-core2.md) |
| Q108 | PulsimGui through pip? | Yes. | Yes. | ADR 0028 |
| Q109 | Wiring diagrams from draw.io templates? | Yes. | How would auto-generation work: a template library with connection points, in a GitHub repo? Answer: no routing; placeholders and layers only. | SPEC §11 |
| Q110 | AI: integrations, takeover, three skills; local model a research track? | Yes. | Yes; Core is the API's source of truth, as in VS Code today. | ADR 0031 |

## Round 16 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q111 | Blockly or React Flow? | Blockly, flat theme. | Blockly; render it ([mock-up](design/test-sequence-blockly.html)). | [ADR 0029](adr/0029-test-sequences-in-blockly.md) |
| Q112 | Slice 0: fix the trial's bugs first? | Yes. | No: the new version is totally different. Progress bars, language support, interactive plots and the checklist go into the new work. | plan |
| Q113 | Slices 1–4? | Yes. | Yes, but first artwork showing where everything goes: that is slice 0. | plan |
| Q114 | PhD trial after slice 1? | Yes. | Only once Luiz has used it end to end and finds it "good enough", not perfect. | plan |
| Q115 | Board definition in the OwnStudio repo? | Yes. | Boards first; examples pulled from the examples library; examples depend on other libraries; rethink the examples-library workaround. | Q118–Q121 |
| Q116 | Paper before code? | Yes. | Yes: thoroughly documented, commit sequences, storyboards and pages kept locally as HTML or PDF. | plan |

## Round 17 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q117 | Layout and Start? | As drawn. | Add a timeline at the bottom like Fusion 360, git-based with branches and resets. Start replaces Home; look at Arduino's board choice. | [ADR 0030](adr/0030-setups-are-git-repos.md), SPEC §5 |
| Q118 | Read the examples index, filtered by board? | Yes. | Yes (it means updating the repo). | Q128 |
| Q119 | Load example into a new setup? | Yes. | OwnTech libraries loaded natively, with a checkbox menu; loading an example like Arduino; the previous one filed away as today. | Q125, Q126 |
| Q120 | `lib_deps` plus a lock file? | Yes. | OwnStudio must be git-native: commit, pull from other cores, edit libraries locally, PRs, local libraries. | Q127, ADR 0030 |
| Q121 | OwnStudio extras in `ownstudio/` in examples? | Yes. | Examples are quick starts; changes are kept in an OwnStudio folder; unsure of the implications. | Q129 |

## Round 18 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| — | (Luiz) The top menus | — | Must be set now; forgetting them cost a lot in modular. | Q130 |
| Q122 | The timeline: auto-commits, icons, restore, branches? | Yes, lanes later. | Yes; branches later but supported. | ADR 0030 |
| Q123 | Records out of git? | Yes. | Yes: reproduce, don't share heavy results; share light reports. | ADR 0030 |
| Q124 | Start and board choice, Arduino-style? | Yes. | Yes, ready for custom boards; look at the devicetree in Core's zephyr folder, including Spin pins on shields, maybe an oscilloscope on a Spin pin. | Q131, Q132 |
| Q125 | An example loads as a branch? | Yes. | Yes. | ADR 0030 |
| Q126 | Library list in a left panel? | Yes. | Yes, but in a menu: it is rare. | SPEC §12 |
| Q127 | Libraries as submodules, proposable upstream? | Yes. | Yes, and forks: many remotes and cherry-picks. | Q133 |
| Q128 | Infer the board now, PR the field later? | Yes. | Yes. | ADR 0025 |
| Q129 | Where things live? | `~/OwnStudio/` setups, board defaults, plain examples. | How does this fit the git workflow? | Q134 |

## Round 19 (2026-11-10)

Facts found: `spin_header.dtsi` maps the Spin header to MCU pins; `twist_v1_4_2.overlay` describes legs, PWM pins, defaults and sensors with gains, offsets and Spin pins.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q130 | Eight menus, expert mode for Theia's? | Yes. | Yes, without Theia's at all, but with a terminal. | [SPEC §5](../SPEC.md#5-the-window) |
| Q131 | Board = devicetree overlay + small OwnStudio file? | Yes. | Yes. | [ADR 0032](adr/0032-boards-from-the-devicetree.md) |
| Q132 | Pin map and oscilloscope node in the model now? | Yes. | Yes. | ADR 0032 |
| Q133 | Forks, many remotes, import local clones? | Yes. | Yes. | ADR 0030 |
| Q134 | The setup as git repo, example copied, reports committed? | Yes. | Yes; how does it avoid merge deadlocks? | Q137 |
| Q135 | Push guard? | Yes. | Propose the user's own fork, and make keys easy (generate, open the GitHub keys page). | Q138 |

## Round 20 (2026-11-10)

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q136 | Terminal as a bottom tab? | Yes. | Yes, with a button at the bottom. | SPEC §5 |
| Q137 | Four merge rules? | Yes. | Yes. | ADR 0030 |
| Q138 | Sign-in? | Browser sign-in; SSH generated and uploaded by API; existing keys used. | Yes. | ADR 0030 |

Luiz confirmed the shared understanding and asked for slice 0 (2026-11-10).

## Round 21 (2026-11-10): review of slice 0

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q139 | A setup is a clone of OwnTech Core? | Yes. | Yes. | SPEC §12, ADR 0030 |
| Q140 | The inside view and a read-only inspector in slice 1? | Yes. | Yes. | SPEC §6, plan |
| Q141 | Choices S1–S10 of the slice 1 plan? | As written. | All accepted. S7 (restore makes a branch) must be tested for performance with many back-and-forths: a branch now appears only at the first edit after a restore, and 200 restores must each take under 2 s. | plan |
| — | (Luiz) Storyboards | — | Icons instead of letters on both icon bars; panel 4's blocks not drawn as he likes (redrawn on his reference layout); panel 6 lacks Build and Upload buttons and PlatformIO's terminal (added: Code toolbar, status bar buttons, Build output tab). | storyboards v2, SPEC §5, §6, §8 |
| — | (Luiz) The plan has tests but no comparison with the storyboards | — | Each window commit names its frames and is checked against screenshots taken by `tools/storyboard-shots`; the slice report shows them side by side. | plan |
| Q142 | Parts works the same from every workbench, without switching? | Yes. | Yes; test it and all clicking back and forth, with a specific test. | SPEC §5, plan (navigation test), storyboard 6b |
| Q143 | (Luiz) The inside of the Twist | — | Too heavy: blocks show their names only, the inspector shows the details on click; keep the labels (sides, signals, isolation, ports). | SPEC §6, storyboard 4 |
| Q144 | Requirement layers: badges on the inside view and a list in the inspector? | Yes. | Yes. | SPEC §6 |
| Q145 | (Luiz) An averaged-model simulator, as in Core2, later | — | Recorded as a deferred third target for fast evaluation, following Core2's ADR 0004: never a verdict, only at the user's request, level D, INFO. | [ADR 0033](adr/0033-averaged-simulator-for-fast-evaluation.md) |

## Round 22 (2026-11-13): timing on the Spin

Luiz asked whether Core2's on-target timing work could become an OwnStudio feature, with a storyboard.

Facts found:
- Core2 ADR 0005: DWT probes compiled only in a `TIMING` PlatformIO env, results in RAM read over SWD with an ST-Link, an 80 µs budget, baseline +10 % + 50 cycles. TIM-03 runs the real firmware and reads the USB console.
- The control center's rules: one hue per group; bars add up to the measured total, with the unprobed rest in grey; worst mark; budget and period lines; overview and detailed view; always a table.
- OwnStudio flashes over USB only (MCUboot and mcumgr).
- The buck example already speaks ThingSet (ADR 0019).
- `ownstudio_lab/thingset.py` exists.
- The workbench tints are Design `#1f2a3a`, Code `#1f2427`, Lab `#2a2419`.
- The timeline uses violet for design events and green for runs.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q146 | For whom? | Both students and developers, the student's view first. | Yes: a default first, the details come naturally. | ADR 0034 |
| Q147 | USB only at first, ST-Link later? | Yes. | Yes; ST-Link will be needed by developers in the long run. | ADR 0034, ADR 0035 |
| Q148 | A live load gauge and a Timing check on request? | Yes. | Yes; a light return shown as a coloured gauge. Over ThingSet? | Q154 |
| Q149 | Automatic groups, user-named sections, or both? | Both. | Both. | ADR 0034 |
| Q150 | Budget 80 % of the setup's control period, editable? | Yes. | Yes. | ADR 0034 |
| Q151 | Probes in the Spin API through Luiz's fork? | Yes, then upstream. | Fork for now: try it, see how the integration renders, then upstream. | ADR 0034 |
| Q152 | May agents run a Timing check? | Yes. | Yes; the agent needs a procedure for testing and reporting, as in Core2, or the data is hard to interpret. | ADR 0034 (AGENTS.md recipe) |
| Q153 | Which slice? | Slice 3, next to Monitor. | Slice 3. | plan |
| Q154 | Load as built-in ThingSet objects, worst case, green/amber/red? | Yes. | Yes. | ADR 0034 |
| Q155 | Timing report over ThingSet? | Yes. | Yes. | ADR 0034 |
| Q156 | The user's firmware unchanged, outputs inhibited, states walked by ThingSet writes; trace replay deferred? | Yes. | Yes. | ADR 0034 |
| Q157 | A Timing check procedure with criteria and a record, and an agent recipe? | Yes. | Yes. | ADR 0034 |
| Q158 | Write the ST-Link ADR now, build later? | Yes. | Yes, write it now. | ADR 0035 |
| Q159 | Status-bar gauge, inside-view badge, toolbar button, Timing tab, CodeLens? | All five. | Yes to all, shown properly in a storyboard. | storyboard T-1…T-9 |
| Q160 | Core2's hues without amber and blue? | Yes. | Yes; does it render well with the workbench colours? The validator rejected slate; the order aqua, violet, magenta, green passes on all three tints. | Q161 |
| Q161 | Aqua, violet, magenta for the user's code, green, grey; accept the overlap with the timeline's violet and green? | Yes. | Yes; document the choice. | ADR 0034 (Colours) |
| Q162 | Timing dots and before/after pairing? | Yes. | Yes. | ADR 0034 |
| Q163 | Firmware match "TIMING image", checklist block, "put it back"? | Yes. | Yes; a user easily forgets to flash the right code. | ADR 0034 |
| Q164 | Grey gauge for firmware without the load objects? | Grey, with a tooltip. | Isn't this slice 3 anyway? Answer: partly. The buck example already speaks ThingSet and gets the gauge as soon as the fork publishes the objects; most other examples don't. | ADR 0034 |
| Q165 | Nine storyboard frames? | Yes. | Yes, for now. | storyboard |
| Q166 | Convert only the tutorials' Twist examples to ThingSet? | Yes. | Yes. ThingSet proved hard to use when converting the examples (`thingset_examples` branch); a generic example, and a few like it, is a direction, but not all 38. | plan, ADR 0034 |
| Q167 | Core2's review page structure for the record? | Yes. | The pages were too verbose: the figure is what matters. Figure first; tables and text in collapsible sections. | ADR 0034 |
| Q168 | Units T1–T8 after Monitor in slice 3? | Yes. | Yes. | plan |
| Q169 | Bench acceptance (under 2 min, 0.1 µs, bars add up, gauge within 5 %, firmware back)? | Yes. | Yes. | plan, ADR 0034 |
| Q170 | A paper commit on its own branch; storyboard drafted? | Yes. | Yes; the storyboard stays local. | this commit |

Luiz confirmed the shared understanding on 2026-11-13.

Amendment (2026-11-13): Luiz moved the timing work after slice 4, as slice 5 (it was slice 3 in Q153 and Q168). The ST-Link developer slice (ADR 0035) moves after slice 5. Plan, SPEC §8 and §19, ADRs 0034 and 0035 updated.

## Rounds 23–25 (2026-11-19): Luiz's slice 1 trial

Luiz ran the nine steps on 2026-11-19 (trial `/data/ownstudio/try/2026-11-19_114359`, notes in `notes2.md`, kept local). His verdict was **not good enough**: parts could not be placed on the canvas, so the Lab never reached 6/6 and steps 5 and 7 could not run.

Facts found:
- The setup's canvas held only the Twist, with no wires.
- The plant file `ownstudio/plant/twist_buck.pulsim` was never rewritten after its template copy: 40 V, 33 µH, 14.1 µF. Design's seven L changes and five C changes reached `setup.yaml` only.
- The simulation he ran used 40 V: with no source on the canvas, it fell back to the template.
- The PulsimGui progress bar stuck at 10 %. The cause is OwnStudio's runner adapter (`ownstudio_lab/gui.py`), not PulsimGui.
- Parts could not be placed from the menu either, so the cause is where the canvas accepts a part, not the drag gesture.
- The Lab showed Firmware red because the board ran build `d4c7e553` while the latest build was `8a0a099b`. Luiz had rebuilt after a Kp change and not uploaded.
- Claude Code failed because the agent SDK was not installed.

| # | Question | Recommendation | Answer | Recorded in |
|---|---|---|---|---|
| Q171 | Slice 1 stays open for fixes only until the nine steps pass end to end; features go to slice 2 unless pulled in? | Yes. | Yes: slice 1 is well consolidated and deserves to be finished. | plan |
| Q172 | The canvas is the only place parameters live; the plant file is regenerated from it, and a PulsimGui save writes back to the canvas? | Yes. | Yes. | plan F2 |
| Q173 | Simulation refuses without a source and load, rather than falling back? | Yes. | How does it go with Q174: should a blank setup simulate, and should Simulate build from the canvas? | Q173b |
| Q173b | Simulate always builds from the canvas; on a blank setup it is greyed out with one sentence and an **Add the bench source and load** shortcut (30 V on HIGH, 33 Ω on LOW1)? | Yes. | Yes. | plan F3 |
| Q174 | **Simulate** in the Lab beside the board capture, with no board needed, and **Open in PulsimGui** always available? | Yes. | Yes. | plan F3 |
| Q175 | A progress bar on every simulation, from simulated time over total, with time left and Cancel? | Yes. | Yes; the bar inside PulsimGui stuck at 10 % throughout. | plan F4 |
| Q176 | A click on a part also adds it at a default spot? | Yes. | Yes; adding from the menu was refused too. | plan F1 |
| Q177 | clangd shipped with OwnStudio, and `compile_commands.json` from PlatformIO at creation and after each build; `.conf` and `.ini` coloured? | Yes. | Yes. | plan F5 |
| Q178 | The Firmware line names both builds and offers **Upload**? | Yes. | Yes. | plan F6 |
| Q179 | Several Spins connected: pick one by serial number, remembered by the setup; setups using several boards later? | Yes. | Yes. | plan F8 |
| Q180 | The Claude agent SDK ships as a dependency of OwnStudio? | Yes. | Yes; replaced by Q211 (the student installs the agent). | plan F7 |
| Q181 | The file tree in three groups (user code, app, hidden), with **Show all files**, as a slice 1 fix? | Yes. | Yes. | plan F9 |
| Q182 | Build output in green and red, the examples list without paths, the inside view on a fixed grid? | Yes. | Yes. | plan F10 |
| Q183 | Applied Kp and Ti link to their line in `control.cpp`; the automatic comment on Apply goes to slice 2? | Yes. | Yes. | plan F11, slice 2 |
| Q184 | Git Graph installed by default now; the source control and Extensions views in slice 2? | Yes. | Yes. | plan F12, slice 2 |
| Q185 | The output filter in the power block comes from `board.yaml`, not the devicetree, in slice 2? | Yes. | Yes for now; the devicetree may be needed in the future. | slice 2 |
| Q186 | New setup shows its stages, with a target under 3 s from the local Core copy; report first if it is over? | Yes. | Yes. | plan F13 |
| Q187 | Before Luiz tests again, the nine steps run through the app's driver (simulator, flash with the supply off, step 5 left to Luiz), with a regression test per blocker? | Yes. | Yes. | plan F14 |

Also fixed without a question, as bugs: the L curve does not follow the drag, the timeline preview tab goes blank with no title or close button, and the AI prompt does not show spaces.

Luiz confirmed the shared understanding on 2026-11-19.

## After the fixes F8–F16 (2026-11-19)

Luiz's answers to the open points of the F8–F16 report.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q188 | New setup takes 7.2 s to the canvas (about 2 s OwnStudio, about 5 s Theia's window reload): accept for slice 1? | Accept, or a fix of its own | Try 7 s. | plan F13 |
| Q189 | Which page does Help › Board datasheet open for the Twist? | — | https://docs.owntech.org/latest/twist/1.4.1/getting_started/ | board.yaml |
| Q190 | Git Graph ships unmodified in the installer (its licence forbids distributing modified copies)? | Yes, checked with the agent SDK question | OK. | #5 |
| Q191 | A larger simulation time step to win back the speed lost with exact edges? | Try steps and compare | Try some new steps. | plan F14 |
| Q192 | Run F14, the nine steps through the app, before Luiz's retest? | Yes | Run F14. | plan F14 |

## Round 26 (2026-11-24): the dev map

Luiz asked for a map of OwnStudio's work with a visual follow-up, as in his life-organization repository, replacing status kept only in writing in plan.md. The map is [issue #17](https://github.com/luizvilla/Theia/issues/17) on this repository, with a [GitHub Project](https://github.com/users/luizvilla/projects/2) beside it.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q193 | Where does the map end? | Slices 2–5 ready to build | Slices 2–5 ready to build; redrawn by Q205 | map |
| Q194 | Decisions only, one build ticket per slice, or one ticket per unit? | One per slice | One ticket per unit: the point is to move from a written plan.md to a map that shows progress | map Notes |
| Q195 | Map and tickets as issues on luizvilla/Theia (public), with native sub-issues and blocking? | Yes | Yes. | map |
| Q196 | Old open issues on the route become children of the map; the rest stay plain issues or out of scope? | Yes | Yes; #1–#3 (plant values) go under bench accuracy with #4, #14, #15. | map |
| Q197 | A colour-coded Mermaid diagram in the map, as in life-organization, plus purple for work in progress, mirrored in docs/overview.md? | Yes | Yes. | map, overview |
| Q198 | Destination redrawn: OwnStudio 2.0 built through slice 5 and accepted on the bench, with the PhD trial run on it? | Yes | Yes. | map |
| Q199 | plan.md stops tracking status: tables frozen as history, rationale only from now on? | Yes | Yes. | [#44](https://github.com/luizvilla/Theia/issues/44) |
| Q200 | No back-fill of done units as closed issues? | No back-fill | Back-fill: useful for debugging and for people joining; a task now, done after slice 5 or earlier if someone joins. | [#45](https://github.com/luizvilla/Theia/issues/45) |
| Q201 | A script generates the diagram from the tracker? Does GitHub offer such a view? | Script | GitHub Projects gives board, table, roadmap and sub-issue progress but draws no dependencies: both, the Project for day-to-day, the script for the route. | [#18](https://github.com/luizvilla/Theia/issues/18) |
| Q202 | A `wayfinder:luiz` label for tickets that can't move without Luiz? | Yes | Yes. | map Notes |
| Q203 | Claim by assigning and commenting, since every session uses Luiz's account? | Yes | Yes, and stale tickets must show (3 days without activity), with a "Resume here" block for restarting after a stop. | map Notes, [#18](https://github.com/luizvilla/Theia/issues/18) |
| Q204 | Tickets in English? | Yes | Yes. | map Notes |
| Q205 | The PhD trial right after slice 1 acceptance, as plan.md said? | Yes | No: after slice 5. Students would quickly hit slice 1's limits. | plan, map |
| Q206 | Separate dev skills (for the agents building OwnStudio) from setup skills (slice 4)? | Yes | Yes. | glossary |
| Q207 | Dev-skill candidates mined from memory notes, docs, tools and past transcripts? | Yes | Yes, and cross-checked against Matt Pocock's skills and the other installed skills, since some may already exist. | [#22](https://github.com/luizvilla/Theia/issues/22) |
| Q208 | Push slice 1's 26 commits before tickets link to them? | Yes | Yes. | done |
| Q209 | The first 28 tickets as proposed? | Yes | Yes. | map |

Luiz also asked that anything recurrent in our exchanges, in the way we have worked, or in the documentation that could become a skill should become one ([#22](https://github.com/luizvilla/Theia/issues/22), [#27](https://github.com/luizvilla/Theia/issues/27)).

## Round 27 (2026-11-24): slice 1 rulings

The three open points of the slice 1 report, worked as [Slice 1 rulings](https://github.com/luizvilla/Theia/issues/25), with the licence and agent-extensions research as input.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q210 | Keep the navigation rule "95 % of switches within 200 ms, none above 300 ms" (changed by Codex in U2)? | Yes | Yes. | plan U2 |
| Q211 | Students install Claude Code and/or Codex themselves and OwnStudio ships neither (replaces Q180): the CLI driven by OwnStudio's AI tab, the vendor's extension from Open VSX, or either? | Either | Either: try both and see how it goes. OwnStudio's limits hold in the AI tab only. Settles the Codex version (the student's own) and the SDK licence (nothing redistributed). | ADR 0031, [#25](https://github.com/luizvilla/Theia/issues/25) |
| Q212 | Safety stops deciding the agent route and moves wholly to [#23](https://github.com/luizvilla/Theia/issues/23), starting from "the token stops mistakes, not agents"? | Yes | Yes. Luiz: any AI in VS Code can take over an experiment by launching the prepared scripts; OwnStudio is no different once the student installs the agent. | [#23](https://github.com/luizvilla/Theia/issues/23) |
| Q213 | One build ticket "Agents come from the student's install" (no bundled SDK or Codex; the AI tab finds the student's, says how to install, re-runs the sandbox probe), blocking the slice 1 retest? | Yes | Blocks the retest, but OwnStudio installs the agent SDK automatically: users never run an installation in a terminal, and the CLI is not used at all. | build ticket |
| Q214 | Allow the vendor extensions through an Open VSX allow-list (Claude Code, Codex), slice 2? | Yes | No shortlist: users may want their own lab's AI. | Q217 |
| Q215 | Record Q211–Q214 as an amendment to ADR 0031, not a new ADR? | Yes | Yes. | ADR 0031 |
| Q216 | OwnStudio installs both agents on first use, one click in the AI tab, from npm into its own folder, at versions it pinned and probed; each release moves the pins after the sandbox probe passes? | Yes | Yes. | build ticket |
| Q217 | The Extensions view opens on all of Open VSX (research option E), a slice 2 build ticket after the retest; extensions run outside OwnStudio's limits? | Yes | Yes. | build ticket, [#23](https://github.com/luizvilla/Theia/issues/23) |
| Q218 | "Their own lab's AI": a model the lab hosts, which the AI tab accepts again? | Yes, as slice 2 fog | A local harness and a local agent, or one a university or company provides (for example the LAAS's OpenAI-compatible service, used with pi.dev, OpenCode or Cline): OwnStudio must be able to connect to it. | Q219 |
| Q219 | Connect a lab's AI by both routes: harnesses through Open VSX and the terminal now; a bare OpenAI-compatible endpoint driving an agent in the AI tab designed in the slice 2 spec? | Yes | Yes. | ADR 0031, map "Not yet specified" |

## Round 28 (2026-11-26): power and agent shells

ADR 0031's open point, worked as [Power and agent shells](https://github.com/luizvilla/Theia/issues/23), starting from Q212's "the token stops mistakes, not agents". Input: the ticket's comments and a measurement of Claude Code's sandbox (2.1.332, the pinned agent SDK 0.3.332): bubblewrap gives commands a minimal `/dev` with no serial device; on this machine it cannot start (socat missing), and then the SDK option refuses to start while a project `.claude/settings.json` falls back to running unsandboxed.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q220 | Through slice 5 and the PhD trial the real guard is the bench: a person present at every power run, supply voltage and current limits set by a person on the instrument; the power token stays a guard against mistakes? | Yes | Yes. | ADR 0031 |
| Q221 | ADR 0031's option 3 (a service owns the serial port) stays out of this map on every platform, Linux's udev rule included: it takes the port from every tool the student uses? | Yes | Yes. | map "Out of scope" |
| Q222 | AI takeover goes only to agents started from the AI tab, where OwnStudio's limits hold; an extension or terminal agent never gets a takeover button? | Yes | Yes. | ADR 0031 |
| Q223 | Say it plainly ("the power token stops mistakes, not programs: any agent you install can switch the converter on; your guard is the bench") in the AI tab's first-use install step (slice 1) and the takeover dialog (slice 4); text only, no tick box, no new Lab checklist line? | Yes | Yes. | ADR 0031, slice 4 spec |
| Q224 | "Power token" enters the glossary? | Yes | Yes. | GLOSSARY |
| Q225 | Sandbox Claude Code in the AI tab through the SDK's options (`sandbox.enabled`, `allowUnsandboxedCommands: false`, `failIfUnavailable` kept on), not the setup's `.claude/settings.json`, which falls back to unsandboxed when the sandbox cannot start? (ADR 0031's option 2) | Yes | Yes. | ADR 0031, build ticket |
| Q226 | Where the sandbox cannot start (socat or bubblewrap missing), the AI tab says what is missing and how to install it, offers Codex meanwhile, and never starts Claude Code unsandboxed? | Yes | Yes. Luiz asked whether OwnStudio could run the install itself: only through the desktop's password dialog (`pkexec`), which needs admin rights and the distribution's package manager; a future Linux package could declare both as dependencies. | Q228 |
| Q227 | One slice 1 build ticket (SDK options, missing-tools message, a Claude Code case in `test_agent_sandbox.py` run against a local mock API, no account) blocks the retest in place of Power and agent shells? | Yes | Yes. Luiz installed socat on the bench PC, so the probe can measure the working sandbox. | build ticket |
| Q228 | On Debian and Ubuntu the missing-tools message gets an Install button (`pkexec apt-get install -y socat bubblewrap`, then the probe again); elsewhere or without admin rights it shows the command; part of the same build ticket; "comes with a future Linux package" goes to the map's fog? | Yes | Yes. | ADR 0031, build ticket |
| Q229 | Record Q220–Q228 as a second amendment to ADR 0031, closing its open point? | Yes | Yes. | ADR 0031 |

## Round 29 (2026-12-01): which Pulsim, and how it reaches the user

[Pulsim exact-edges fix: fork, upstream, and the C-Block path](https://github.com/luizvilla/Theia/issues/24). Input: the ticket's measurements. Upstream Pulsim 2.1.0 (PyPI, 2026-11-25) lands gate edges itself; through the C-Block at 100 ns the fork and 2.1.0 both give dV/dD = 29.98 V for 30 V in; stock 2.0.0, which `pyproject.toml` installs, gives 0 between D = 0.30 and 0.32 and fails the step-4 comparison.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q230 | Which Pulsim should OwnStudio end on: upstream 2.1.0 from PyPI, the fork, or the fork's `edge_fn` rebased on 2.1.0? | Upstream 2.1.0, pinned exactly; a build ticket gated by the step-4 comparison (tolerances unchanged) and a duty-slope test; the fork stays in the two venvs until then | Upstream 2.1.0. | build ticket |
| Q231 | Should the simulator refuse to run without exact edges, instead of falling back silently? | Yes | Not as asked: the user should not have to install Pulsim, it should be automatic. How can OwnStudio avoid the issue at all? | Q233, Q234 |
| Q232 | Does the duty slope measured through the C-Block close "check exact edges on the C-Block path", the slope becoming an automated test? | Yes | Yes. | SPEC §18, ADR 0028 |

## Round 30 (2026-12-01): Pulsim without an install

Q231 reopened. OwnStudio has no Python of its own: it uses `OWNSTUDIO_PYTHON`, else the machine's `python3`. Today's environment is 877 MB, 673 MB of it PySide6 (PulsimGui). Pulsim 2.1.0 has wheels for Linux, Windows and macOS, so nothing is compiled.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q233 | How does Python with Pulsim reach the user: shipped inside OwnStudio like clangd, from a lock file, with no fallback to the machine's `python3`; or fetched on first launch like the agents? | Shipped, its own build ticket; the trial script runs the same step until a package exists | Shipped. | SPEC §16, [#54](https://github.com/luizvilla/Theia/issues/54) |
| Q234 | Keep an internal check behind it: no silent fallback, a wrong Pulsim stops the run with "OwnStudio's simulator is damaged: reinstall OwnStudio", never "install Pulsim", and the build runs the duty slope on the shipped Python? | Yes | Yes. | ADR 0028, [#53](https://github.com/luizvilla/Theia/issues/53) |
| Q235 | Do the two build tickets block the slice 1 retest? | No: the port first, then the shipped Python; both block Bench accuracy before students; the simulation steps of the nine-step run are rerun on the port | Not blocking. | [#53](https://github.com/luizvilla/Theia/issues/53), [#54](https://github.com/luizvilla/Theia/issues/54), [#41](https://github.com/luizvilla/Theia/issues/41) |
| Q236 | The fork and the draft upstream issue: no pull request, draft dropped, fork kept as the record of results made with `2.0.0+exactedges`, a real 2.1.0 bug reported only after Luiz sees the draft? | Yes | Yes. | [#24](https://github.com/luizvilla/Theia/issues/24) |
| Q237 | Close the 0.5 % duty-step finding when the 2.1.0 port lands and its slope test passes? | Yes | Yes. | [#12](https://github.com/luizvilla/Theia/issues/12) |

## Round 31 (2026-12-01): the slice 1 retest, and how slice 1 ends

[Slice 1 retest](https://github.com/luizvilla/Theia/issues/26). Input: Luiz's [notes](design/trial-2026-12-01-notes.md) and two screenshots. He did the nine steps end to end, power included: "much better, but we are still a little far away from the goal". Causes read in the code before asking; also found: the Outputs line green at −10.3 V with the supply off, LOW2's port hollow when wired, nine timeline dots for one minute of slider moves, and no working simulator command in Claude Code's shell.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q238 | Close the retest as "not good enough: fixes needed", with a second retest by Luiz that blocks slice 2's specification? | Yes | Retesting takes a lot of his effort: an automated test of all the changes instead, and on to slice 2. So: no second retest; the automated run accepts slice 1, its specification of slice 2 starts now, and slice 2's build units wait for the run. | plan, [#68](https://github.com/luizvilla/Theia/issues/68) |
| Q239 | One build ticket per group of fixes (canvas, builds, example loading, report, 1.0 leftovers, Code, inside view, wording, AI, timeline, off-path run)? | Yes | Yes. | [#57](https://github.com/luizvilla/Theia/issues/57)–[#68](https://github.com/luizvilla/Theia/issues/68) |
| Q240 | Bring editing of source and resistor values forward from slice 2, with a right-click menu? | Yes | No need: as fast as possible to slice 2. The load stays set through PulsimGui until then; the right-click menu offers Delete only. | [#57](https://github.com/luizvilla/Theia/issues/57), slice 2 |
| Q241 | Undo: Ctrl+Z acts on the focused surface; bigger steps offer Undo and use the timeline; deleting asks no confirmation; uploads and power runs can't be undone and say so? | Yes | Yes. | SPEC §5, [#57](https://github.com/luizvilla/Theia/issues/57) |
| Q242 | Hide data objects, panels, tests and the control center where the setup has nothing for them; gauges and widgets return with Monitor? | Yes | Hide now; slice 3. | [#61](https://github.com/luizvilla/Theia/issues/61), slice 3 |
| Q243 | Build, upload and clean on Ctrl+Alt+B, U and L, so no editor shortcut is overwritten? | Yes | Yes. | SPEC §8, [#62](https://github.com/luizvilla/Theia/issues/62) |
| Q244 | A timeline storyboard (icons only; linked dots with diagonal labels), then icons, a fork mark and merged bursts in slice 1, lanes in slice 2? | Yes, leaning to icons | Yes. | [#66](https://github.com/luizvilla/Theia/issues/66), [#67](https://github.com/luizvilla/Theia/issues/67) |
| Q245 | The source control view stays in slice 2, where it is decided what it is for, since OwnStudio commits everything itself? | Yes | Yes. | [#28](https://github.com/luizvilla/Theia/issues/28) |
| Q246 | A predicted step response on the Control loop sheet and in the Lab: slice 2, or before the acceptance? | Slice 2; a PulsimGui check meanwhile | Slice 2. | [#28](https://github.com/luizvilla/Theia/issues/28), [#68](https://github.com/luizvilla/Theia/issues/68) |
| Q247 | To slice 2's specification: a simulation checklist, metrics that tell something, a Design sheet per block, L and C in the power block? | Yes | Yes. | [#28](https://github.com/luizvilla/Theia/issues/28) |
| Q248 | An off-path pass (every button, every action's reverse, every step twice, files open), since the nine-step run only followed the happy path? | Yes | Yes. | [#68](https://github.com/luizvilla/Theia/issues/68) |

## Round 32 (2026-12-01): specifying slice 2, first questions

[Specify slice 2](https://github.com/luizvilla/Theia/issues/28). Input, read in the code before asking: the simulator takes nothing from the setup function (the 100 µs control period is written in four places); the canvas's L was 83 µH in the retest while the Twist has 33 µH, and the overlay didn't say so; SPEC §6 lets LOW2 share LOW1's load, but the canvas refuses it and the plant has leg 1 only; all 38 OwnTech examples name their setup function `setup_routine()`; the TWIST repository holds six wiring diagrams (draw.io and SVG) without placeholders.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q249 | Slice 2 is "change a setting on the canvas or in the code and the other follows; then predict, simulate and measure the same step, and the Lab explains the differences", accepted by an automated run and one 20-minute bench session with Luiz (one powered capture)? | Yes | Yes. | plan |
| Q250 | Cut: several boards, custom boards (after slice 5), a lab's own AI endpoint (slice 4), calibration (bench accuracy), a sheet per block (later)? | Yes | Open: what are slices 3 and 4 about, could several boards go there? Calibration is important, and it is the board's accuracy, not the bench's. Ownverter and micro-verter after slice 5 or 6? | Q265, Q266 |
| Q251 | `setup_routine()` itself is synchronised, without a marker; a `main.cpp` without it shows "custom setup", read-only on the canvas? | Yes | Yes; isn't it always present? (Checked: in all 38 examples. The fallback is for code a user or an agent renamed.) | ADR 0027 |
| Q252 | Nine recognised calls; a named variable followed one step to its number; the rest "set by your code"? | Yes | Open: what about the scope, which some examples set up there? | Q267 |
| Q253 | A setting with no call in the code: insert one after `initBuck`, and leave it when the value returns to the default? | Yes | Not understood as asked. | Q268 |
| Q254 | A canvas edit goes into the open editor as an undoable edit, saved only if the file was clean; changes on disk (agent, restore) update the canvas like a save? | Yes | Yes. | ADR 0027 |
| Q255 | The simulator obeys the setup function (period, frequency, dead time), and refuses what the plant can't model? | Yes | Open: boost and independent use the same model with the source and load elsewhere; a model with source and load on either side and connections depending on the case? | Q269 |
| Q256 | `board.yaml` holds the hardware's L and C; another value is a **what-if**, marked on the Twist, named in the result's conditions and reset in one click? | Yes | Yes. | GLOSSARY |
| Q257 | Values edited in the Inspector or by double-click on the node, units understood, ratings enforced with a reason; board settings in the Inspector of Driver and Controller; all undoable? | Yes | Yes. | plan |
| Q258 | The two-leg plant: after slice 5, and the SPEC corrected? | Yes | Open: is it too soon? If so, a clear view of when the more advanced topologies arrive. | Q265, Q269 |
| Q259 | One Board/Simulator switch in the Lab instead of two checklists? | Yes | Open: a storyboard of the switch against lists on the left. | [storyboard](design/lab-target-storyboard.html), Q270 |
| Q260 | The predicted step: the Control loop sheet's formulas stepped in time with the duty limited (A), or `control.cpp` on an averaged plant (B, ADR 0033)? | A | A. | GLOSSARY |
| Q261 | One table, Predicted / Simulated / Measured by level before, final error, rise, overshoot, settling to 2 %, peak current, output ripple; a sentence only where a difference exceeds the noise? | Yes | Yes, to be tried. | plan |
| Q262 | Git's Source Control view for changes since the last dot, discarding, and a commit with one's own message (a labelled dot); choosing what to publish in slice 3? | Yes | Yes; its icon at the bottom, near Git Graph. | plan |
| Q263 | Wiring diagrams filled from SVG templates, no draw.io inside OwnStudio? | Yes | Open: the existing documentation all uses draw.io, why not reuse it? | Q271 |
| Q264 | Apply writes one comment line above the gains, replaced each time; the sheet says when hand edits make it out of date? | Yes | Yes. | plan |

## Round 33 (2026-12-01): specifying slice 2, the open answers

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q265 | When topologies and boards arrive: slice 2 the Twist's buck family; 3–5 as planned, then the trial; slice 6 all of the Twist (independent, boost, current mode, inverter); 7 other boards (Ownverter, micro-verter, custom); 8 several boards in one setup? Until its slice, an example still loads, edits, builds and uploads; names carry their board from slice 2 on. | Yes | Yes. | plan |
| Q266 | Calibration belongs to the board: slice 2 shows each sensor's gain, offset and origin; slice 3 brings a Calibrate sensors procedure that stores it on the board (Core's `storeParametersInMemory`), and the sensor finding moves there; it leaves the synchronised settings? | Yes | Yes. | ADR 0027, [#14](https://github.com/luizvilla/Theia/issues/14), [#29](https://github.com/luizvilla/Theia/issues/29) |
| Q267 | Scope channels as canvas Capture probes, read and written in `setup_routine()`, the buck example's `scope.cpp` lines moved there? | Yes | No: the ThingSet example is too different from the others, and `scope.cpp` is a good idea: unchanged. But classic examples talk over plain serial, so OwnStudio should show their data and send their commands with widgets too: two kinds of data exchange. | Q272, Q273 |
| Q268 | A setting typed back to its default keeps its line; Ctrl+Z or "Use the board's default" removes it? | Yes | Yes. | ADR 0027 |
| Q269 | The plant is the board alone (two legs, HIGH, LOW1, LOW2), with source and loads attached as the canvas wires them; one leg or both sharing a load in slice 2; independent and boost in slice 6? | Yes | What does "return two duties" mean? The control is a PID returning one value, given to both legs; two PIDs would return two values. | Q274 |
| Q270 | The Lab storyboard: A switch, B two lists, C two cards that fold? | C | B: the list is simple; changed later if users find it too much. | Q275 |
| Q271 | Wiring diagrams from TWIST's own `.drawio` files, placeholders filled, shown and exported with draw.io's viewer, Edit in draw.io when installed; a pull request to TWIST once Luiz has seen them? | Yes | Yes. | SPEC §11 |

## Round 34 (2026-12-01): specifying slice 2, data links, the control function's shape, the units

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q272 | Probes come from what the firmware reports over ThingSet; a classic example shows none, and the Lab says so? | Yes | Open: what if the example has its own scope? | Q280 |
| Q273 | Two **data links**, ThingSet and serial text (slice 3, with Monitor). A character marked as a power command goes through the checklist and the dialog, as Run does; in an example nobody has marked, every character counts as possible power until confirmed once per session; agents of the AI tab never send characters? (In 24 examples `p` switches the converter on.) | Yes | Yes. | ADR 0019, [#29](https://github.com/luizvilla/Theia/issues/29) |
| Q274 | `control_step` takes a reference per leg and returns a duty per leg, changed now while one example uses it; the runner accepts both shapes; the independent example waits for slice 6? | Yes | Yes, change now. | ADR 0018 |
| Q275 | Two lists: Procedures on top, then Experiment checklist, then Simulation checklist, the panel scrolls; clicking or running a list selects it and the canvas tint follows; Experiment selected at first? | Yes | Yes. | plan |
| Q276 | Branch lanes: current lane on top, three visible, preview and switch from any dot, rename and hide, no merging? | Yes | Open: a storyboard first. | [storyboard](design/branch-lanes-storyboard.html), Q281 |
| Q277 | Requirement badges (Q144) move to slice 3? | Yes | Open: explain in more detail. | Q282 |
| Q278 | How C++ is read: tree-sitter's grammar (A), text patterns (B), clangd (C)? | A | A, with a question on what it implies (explained in round 35). | ADR 0027 |
| Q279 | Units V1–V14 and their order; V12 (wiring) and V13 (lanes) slip first? | Yes | Yes. | plan |

## Round 35 (2026-12-01): specifying slice 2, classic scopes, lanes, badges

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q280 | An example's own scope is never replaced or edited: in slice 2 its channels show as hollow probes and the serial monitor works as today; slice 3's serial data link captures from it? | Yes | Yes: support for the classic examples is deferred to slice 3. | plan, [#29](https://github.com/luizvilla/Theia/issues/29) |
| Q281 | Lanes only where history forks (five branch names but one fork in the trial), current on top, three visible; icons (A) or labelled dots (B)? | Lanes yes, A | Bare icons break the line: try icons in a circle of the line's colour, beside the dots. | [storyboard](design/branch-lanes-storyboard.html) A2 and A3, Q283 |
| Q282 | Requirement badges move to slice 3? | Yes | Yes. | SPEC §6, [#29](https://github.com/luizvilla/Theia/issues/29) |

## Round 36 (2026-12-01): specifying slice 2, the timeline's look

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q283 | The timeline's look: bare icons (A), icons in rings (A2) or on discs (A3), dots with labels (B)? | A2 | A2, with the hover text, A's dashed yellow ring where a branch leaves, and the solid yellow ring for where we are. | [storyboard](design/branch-lanes-storyboard.html), [#66](https://github.com/luizvilla/Theia/issues/66), [#67](https://github.com/luizvilla/Theia/issues/67) |
| Q284 | Frames 17–25 right as drawn (measured ripple "not resolved", odd values accepted with a remark, the supply's photo unchanged)? | Yes | Yes. | [storyboards](design/slice-2-storyboards.html) |
| Q285 | The "done when" table V1–V14 goes into the build tickets? | Yes | Yes. | plan, build tickets |
| Q286 | Shared understanding of slice 2 confirmed? | Yes | Yes, with one addition: only supported examples are listed, so nobody loads one that doesn't work yet. This replaces Q265's "still loads, edits, builds and uploads" and Q280's hollow probes in slice 2. | SPEC §12, V2 |

## Round 37 (2026-12-05): specifying slice 3, first round

Drawn in [frames 26–31](design/slice-3-storyboards.html), drafted in [slice-3-draft.md](design/slice-3-draft.md).

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q287 | Split slice 3 into 3a, the Lab (frames 26–30), and 3b, libraries and remotes (frame 31), 3a first? | Yes | Yes. | plan, [#29](https://github.com/luizvilla/Theia/issues/29) |
| Q288 | Monitor widgets: a procedure of their own, or a panel that stays open over every procedure? | A procedure, then B when asked again | B (2026-12-08): a strip of live values that stays in view over every procedure, named **the live bar**; Monitor is no longer a procedure. Luiz asked for a storyboard to check it: [frames 32–34](design/slice-3-storyboards.html). | frames 26, 32–34 |
| Q289 | The capture procedure redrawn as the first Blockly sequence; "Edit as Python" one-way? | Yes, yes | Yes and yes. The block colours were too confusing: researched, then iterated (2026-12-08) to the look in the note below. | ADR 0029, frame 27, [research](design/blockly-colours-research.md), [prototype](design/prototype-blockly-levels.html) |
| Q290 | Serial power characters marked by OwnStudio's list now, then a pull request upstream through Luiz's fork? | Yes | Yes and yes. | ADR 0019, frame 28 |
| Q291 | Calibration: three points per sensor, a witness check after storing? | Yes | Yes and yes (2026-12-08). Luiz did not see how calibration would work and asked for a storyboard: [frames 35–39](design/slice-3-storyboards.html). | frames 29, 35–39 |
| Q292 | (#52) The user's own `~/.claude/settings.json` can still exclude commands from OwnStudio's sandbox: accept it and document it, rather than dropping the user's settings? | Accept | Yes. Asked whether this is how the AI takeover will work: no, see the note below. | ADR 0031, [#52](https://github.com/luizvilla/Theia/issues/52) |

Note on Q289, the block look, chosen by Luiz on 2026-12-08 in the [prototype](design/prototype-blockly-levels.html) after four iterations ([1](design/blockly-colours.html), [2](design/blockly-colours-2.html), [3](design/blockly-colours-3.html)):

1. **A level is a column.** Power and loops (and the whole sequence) draw their header, background and footer at one width and in one colour: power orange, loops grey. The steps lie on top of the column and stick out to the right; an inner level is a column laid on the outer one. Each layer casts a small shadow on the one below. No frame surrounds the steps.
2. **The sequence is a level too:** Setup check is its header, Report its footer.
3. **Measurements look like the canvas probes.** Capture and Monitor blocks are grey with an amber or blue left edge and icon. Signals are amber or blue chips with dark text, as the probe labels; variables are outlined chips in italics; values are white chips. No filled amber block.
4. **A 5 px coloured left edge** sorts the grey steps: white for the board (set, instrument), grey for wait, violet for asking the person, green for the setup check and the report.
5. **Shapes:** a rounded top for the setup check, a rounded bottom for the report, a pill for wait, a dashed bubble for asking. **Icons:** objects (set B1). **No notches.**
6. **Indent 20 px** per level.
7. **Right edge by level:** the steps of one level, and the loops among them, end on one line; each level has its own line, so an inner loop can end further right than the loop that holds it. Not one global line: Luiz does not want it.
8. **A power block never goes inside another power block;** two in a row are allowed.

Drawing this in Blockly needs a renderer of our own: that is the spike before W4.

Note on Q288 and Q291, settled with the storyboards (2026-12-08): Luiz accepted the three points the frames proposed. The witness check must agree with the meter within 0.05 V. Switching the power back on for the witness check asks the power dialog again. The live bar holds six values before it scrolls.

Note on Q292: the AI takeover (ADR 0031, slice 4) never takes the agent out of the sandbox. OwnStudio runs the sequence; the agent receives a token for that one sequence, for 30 minutes, revoked by any red checklist line, a setup change or Stop. The escape accepted here is the person's own choice in their own settings file, which no agent can write.

## Round 38 (2026-12-08): specifying slice 3a, second round

Proposed in [slice-3-draft.md](design/slice-3-draft.md); the benchmark behind Q293 is in [benchmark.md](benchmark.md), "Slice 3a".

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q293 | The first block set: setup check, power, set a value, wait, loop, instrument, capture, monitor, ask, report, and a check (a value within a tolerance, as Simulink's `verify`)? | These eleven | Yes. | W4, frame 27 |
| Q294 | Requirements written in a file, a Design sheet, or both? | A file the Design sheet edits | A file. | W7, frame 30 |
| Q295 | Does the live bar also show in Design and Code while the board runs? | Folded to one line | Probably yes. Luiz's real question: a run can be long (an emulation, not only a step response) and the person leaves the Lab; what happens if they upload, or do something else that disturbs the running board? Answered with a proposal below, open. | W2 |
| Q296 | When is a calibration too old? | Never by date; when the firmware's sensor code changes | It does not grow old; it changes only when the sensor API changes. How would the user know: does OwnStudio follow Core's main? Answered below, open. | W6 |
| Q297 | The 3a bench session: calibrate V_LOW1, run the capture sequence, the live bar during both, with power | Yes | Yes; the multimeter is in place. | W8 |

Answers to the follow-up (2026-12-08):

- **Q295, agreed:** while a run is on, Upload is refused with "Keep running" or "Stop the run, then upload"; one run at a time on the board; canvas, code and timeline edits allowed and noted in the run's record; Build and Simulate allowed; agents refused the same way; closing OwnStudio asks, "Stop the run" by default; the live bar follows into Design and Code folded to one line, with Stop. The host-link safeguard (USB unplugged, PC asleep) waits for Core2's Safety API, as its own ticket.
- **Q296, agreed as a Core pull request:** the date, the origin (factory or user) and the sensor name in new NVS entries beside today's, so the storage version does not change and factory calibrations stay valid; at boot a calibration whose sensor name no longer matches its channel is not applied; each sensor's status published over ThingSet; OwnStudio reads it after every upload and shows it in the inspector. Luiz will test it and discuss it with the team. OwnStudio is developed as if the PR were accepted, on a Core copy that carries the change (or Core-staging) in the meantime.
  - *Amended 2026-12-11 (Luiz):* the pull request goes to Core-staging, not Core; OwnStudio builds against that Core-staging branch.
  - *Amended 2026-12-11 (Luiz), where the ThingSet group lives:* Core-staging's ThingSet is CAN only and the USB ThingSet comes from each mission firmware's `data_objects.yaml`. So the pull request holds the storage entries, the boot check and a C++ status API on `SensorsAPI`, and no ThingSet; the mission firmware publishes `Sensors/<name>` (and the open-loop mode W6 needs) by calling that API. Rejected: a USB ThingSet `Sensors` group in Core, a much larger pull request to discuss.
  - *W9 Core half built (2026-12-11), choices for Luiz to review:* (1) the one-argument `storeParametersInMemory(sensor)` also writes the sensor name (origin unknown, date 0), so every new store is covered by the moved-sensor check; (2) the Twist console calibration (`setTwistSensorsUserCalibrationFactors`) records origin "user" (if OwnTech uses it at the factory, it should say "factory"); (3) a calibration stored before the metadata reads "stored, no metadata, origin unknown", not "factory": Core cannot know, OwnStudio may say "probably the factory calibration"; (4) on a channel two sensors share (the Twist's temperatures behind the multiplexer) a calibration naming either is accepted; (5) `forgetParametersInMemory` takes effect at the next boot, like a store; (6) `getDefaultParameterValue` added (W6's `rDefaultGain`, `rDefaultOffset`), beyond the ticket's list. Branch `feat/calibration-metadata` on Core-staging (on #145).
  - *W9 firmware half built (2026-12-11), choices for Luiz to review:* (7) the `Sensors` group, `Converter/wDuty` and `Device/xReset` are a hand-written `sensors_objects.cpp` in the buck example (functions and read callbacks, which `data_objects.yaml` cannot express), with the fake Twist's names exactly (a Theia test compares them); (8) `xStore` stores with origin "user", also when W6 puts a factory calibration back after a failed witness check (the factory origin is then lost); (9) `rOrigin` "unknown" for a calibration without metadata, `rStatus` "in use, no metadata: probably the factory's"; (10) mode 2 clamps `wDuty` to 0–0.9; (11) the example filled 96 % of the MCUboot slot on Core-staging and did not fit with the six sensors, so its `app.conf` turns `CONFIG_ASSERT_VERBOSE` off (the asserts stay, their messages leave flash): 91 % with W9. Examples branch `ownstudio/buck-extras` 599d937.
  - *W9 OwnStudio half built (2026-12-11), choices for Luiz to review:* (12) the bridge reads the `Sensors` group at every link, so after every upload too (an upload relinks), not on a separate command; a group read gives each sensor as null, so each `Sensors/<name>` is read too (six more reads at each link); (13) the measurement block's Inspector gives one line per sensor, `gain · offset · where it comes from`: "calibrated 09 Dec" (user), "calibrated at the factory" (factory), "stored before calibration metadata: probably the factory's" (unknown), "Core defaults, never calibrated" (devicetree, none stored), and Core's status sentence when the devicetree's values are used for another reason ("made for another sensor: the devicetree's in use"); a status that adds something ("stored: in use after a restart") follows the line; (14) a sensor the devicetree has and the board does not publish reads "not published by the board" with the devicetree's values (the Twist's `ANALOG_COMM`); without a `Sensors` group the Calibration row says the firmware does not publish it and the devicetree's values are shown, as before W9; (15) the Inspector follows a new reading while the measurement block stays selected, without a click.

Note on Q295: today, Upload during a powered run restarts the board into its bootloader without asking (flash.py checks no Mode): the run stops abruptly and its record is not closed. Found while answering; proposal in the next round.

Follow-up on Q295 and Q296 (2026-12-08). Luiz: the safeguard for a lost USB link waits for the Safety API now being built in Core2; and how does the firmware publish the calibration today? Read in Core2 (`f3a51f1c`) and powerTestBench (`2426b61`):

- **Core2's Safety API (ADR 0009) protects the board, not the link.** It covers sensor limits in hardware (comparator under 0.5 µs, ADC watchdog within 3 periods, software within 5), a dead CPU (watchdog fed from the control task, 1 ms) and stopped threads (20 ms). A board whose PC is unplugged is none of these: its firmware runs normally and keeps switching. A host-link safeguard is therefore not in the Safety API's scope; it stays deferred, as a ticket of its own after the Safety API lands.
- **Two Safety API points that W6 must respect.** Core2 #44: the hardware trip thresholds are computed from the NVS calibration **at boot**, and a calibration more than 25 % from the devicetree's (or of the other sign) makes the Safety API refuse to arm. So a stored calibration changes the protection only after a restart, which the witness check's restart covers, and the procedure must refuse such a correction before storing it. And `kernel_liveness.md`: an NVS page erase stalls the CPU for about 20 ms, the kernel-liveness timeout: storing a calibration with the Safety API armed may reset the board. To check before W6.
- **How calibration reaches the board today.** powerTestBench (factory) runs a linear regression on several points against the DMM, then sends `CALIBRATE <sensor> <gain> <offset>` over serial to a test firmware, which writes NVS and answers `Check for NVS writing (0 if correct)`. The date, the R² and the points stay in the bench's CSV, not on the board.
- **What NVS holds.** Per ADC channel: a name `Spin_ADC_a_Channel_c`, the ADC and channel numbers, and the parameters (gain, offset). One version number for the whole storage. No date, no origin (factory or user), no sensor name.
- **What the firmware publishes.** Nothing over ThingSet. At boot Core prints `Parameters for ADC a channel c have been retrieved from flash` on the console, per channel.
- **The case Luiz asks about.** Records are keyed by ADC and channel. If a new Core maps a sensor to another channel, the old calibration is applied to whichever sensor now sits on that channel, silently: the version number only changes when the storage format does.

Note on Q296: OwnStudio does not follow Core's main: a setup pins one Core commit, and slice 3b's libraries dialog will only say "new upstream" (frame 31). The board itself can tell: Core's `retrieveParametersFromMemory` returns −2 when the stored calibration was written in another format version, −1 when none is stored. The firmware does not publish this over ThingSet yet.

Note on Q289's point 4, after W0 (2026-12-08): the prototype Luiz chose from draws no edge on the setup check and the report, where point 4 says green. Asked with W0's result; Luiz: keep the prototype's look. The setup check and the report have no coloured edge; the other edges stand.

Note on Q288, during W2 (2026-12-08): frame 33 drags a blue probe from the canvas to the live bar, yet a probe and its value on the bar are one object. Asked how a new value comes from the canvas; Luiz chose hollow tags at the ports: in the Lab, each board port shows what it can measure as hollow blue tags (V_HIGH and I_HIGH at HIGH, V_LOW1 and I_LOW1 at LOW1, V_LOW2 and I_LOW2 at LOW2); dragging one to the live bar fills it, a probe and a value at once; deleting a filled tag removes both. (Not chosen: new values only from the bar's "+"; a "Monitor probe" part in Parts.)

Note on Q289, during W4 (2026-12-09): frame 27 draws the Generated Python in the right bar; round 2 put it in the sequence's own tab, so the right bar keeps Parts, Inspector and AI. Luiz: fine with the Python inside the tab. He also asked whether a person who used "Edit as Python" can come back to the blocks. Choices offered: back when it fits; custom-step blocks for any other line (ADR 0029's first idea); keep it one way. Luiz chose **back when it fits** (changes Q289's "one way"): a `.py` whose lines are all block calls (`seq.set`, `seq.wait`, `with seq.power():`, `for …`) opens as blocks again; any other line is refused with its line number and the file stays Python. No custom-step blocks.

Note on Q98, before W5 (2026-12-09): frame 27 says only "driver: none, so the person is asked". Asked how a driver is given and what it is; Luiz chose: **in the Inspector of the node** (driver none, SCPI over the network, SCPI over serial, or a Python file of the setup; its address; a Test button that asks the instrument who it is), saved on the node in setup.yaml; **instruments come from the canvas**, not from board.yaml (the instrument block offers the DC source and a new Electronic load part; a resistor offers nothing); **SCPI over a socket and over a serial port**, with what the shipped Python has (no PyVISA; USBTMC and VISA later); and **a Multimeter part whose driver reads**, which W6's calibration uses (no sequence block reads it yet). Not chosen: a file of instruments with no Inspector fields; board.yaml's fixed names; shipping PyVISA; leaving the meter to W6.

Note on Q290, after W3 (2026-12-09): Luiz found the serial link's checklist hard to follow (lines "not measured" over serial text, not blocking) and the per-session rule painful: a person may well send characters that do not switch the converter on. Luiz chose: **each command is marked "switches the converter on" or not, kept in the setup from then on** (`ownstudio/serial.yaml`, not per session); OwnStudio's list marks the 27 known examples beforehand; a command nobody has marked asks once ("Does 'x' switch the converter on?" Yes, No, Cancel), the answer kept; a power command asks every time with the plain confirmation dialog (the canvas's conditions), blocked only by no board, no source or no load; the mark is shown on each button and can be changed. Replaces W3's "an unlisted example treats every character as possible power until confirmed once per session". Detail (Luiz): Yes goes straight to the power confirmation.

Note on the serial commands, during W3 (2026-12-09): Luiz asked for commands of the person's own (OwnPlot and modular let them add buttons) and for drag and drop. The commands are the cases of the communication task's switch, so it goes both ways: a button added in the Lab writes its `case` in main.cpp (and its line in the `h` menu), and the code's cases make the buttons. Luiz: this is the classic problem met in modular, **the interface following the changes of the code**, and it has to be solved as such, not for the serial link alone. Split off W3 into a ticket of its own (spec first); a first try is parked on the branch `step-5/serial-commands`.

Note on Q296, W9's interface (Luiz, 2026-12-09): ThingSet has no measurement objects in Core today: each firmware declares its own (`Measurements/rV1Low_V`, the unit only as the name's suffix). Luiz asked whether the new interface gathers each measurement's details into one block resembling the devicetree. Agreed: **a Core-provided `Sensors` group generated from the devicetree's sensor nodes, one sub-group per sensor under its `sensor-name`** (`Sensors/V1_LOW/`: the calibration in use, the devicetree's defaults, origin, date, status, and the items that write a calibration); the devicetree stays the sanity reference (the 25 % check, Core2 #44); the live values stay in the firmware's `Measurements` group (one fast group read), the `Sensors` group is read after each upload. **Storing:** the trips arm at the first power start and stay locked until a reset; with the outputs off a trip only latches. The risk is the kernel-liveness supervision (ADR 0009, `kernel_liveness.md`): checked from the control interrupt whatever the power state, it resets the board when the work queue stalls 20 ms, as an NVS page erase does. So a calibration is stored before the control task starts, or with that check paused around the erase, then the board restarts (a stored calibration takes effect at the next boot anyway). To check on the bench in W9.

Note on W6's fake-board half (2026-12-09), choices made without Luiz, to review: the `Sensors/<name>` items OwnStudio proposes to W9's pull request (`rGain`, `rOffset`, `rDefaultGain`, `rDefaultOffset`, `rOrigin`, `rDate`, `rStatus`; `wGain`, `wOffset`, `wDate` for the memory; `!Sensors/<name>/xStore`, `!Sensors/<name>/xForget`, `!Device/xReset`); the calibration as two runs, each with its power dialog (the points, then the witness point), the store, read-back and restart in between; the points from the canvas (quarters of the highest voltage the resistor takes, 5 W assumed without a rating); only the voltages on LOW offered this round; the open-loop mode (`Converter/Mode` 2, `wDuty`) that the mission firmware must add for the bench half. Details in plan.md, W6.

## Round 39 (2026-12-09): Blockly for the firmware, scope

From [Blockly for the firmware: build the board's control code from blocks?](https://github.com/luizvilla/Theia/issues/97), opened by W4. The first framing named "visual programming (Node-RED style)" for the Code view (line 10); ADR 0004 then ruled it out of v1, and ADR 0029 brought Blockly to the Lab only.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q298 | Is firmware from blocks outside this map's destination (after the trial)? | Yes, out of scope: slice 2's canvas already makes `setup_routine()` visual, and the control task is where blocks fit worst | No: in scope as a **pilot** with a reduced scope, on the example the PhD students test, before generalising. Blocks could also keep track of the timing budget, directly or with a horizontal bar that fills as blocks are added. | slice 5 |
| Q299 | Do the trial's students change the control task as C++ text with the agent, not from blocks? | Yes | Both: C++ with the AI, checked against the blocks. If its development is too big, the blocks stay a pilot; full development is a **slice 6**, after timing. | trial, slice 6 |
| Q300 | No ADR, a decision-log entry and an Out of scope line only? | Yes | No: an ADR saying a pilot is tried in slice 5 and full development left to slice 6. The pilot is a simple visualisation of the code that lands in slice 5: its structure and its timing. | ADR (after round 40) |

Consequences: the ticket stays open for the pilot's shape (round 40); full Blockly for the firmware joins the map's Out of scope line for slices 6–8.

## Round 40 (2026-12-09): Blockly for the firmware, the pilot's shape

Recorded in [ADR 0036](adr/0036-firmware-blocks-view-pilot.md); the unit is T9 in [plan: Slice 5](plan.md#slice-5-timing-on-the-spin-planned).

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q301 | The slice 5 pilot is read-only: it draws the critical task as blocks; every change stays in C++; editing and the filling bar wait for slice 6? | Yes | Yes. | T9 |
| Q302 | It reads only the trial example's critical task: Power API calls as named blocks, the state `if`/`switch` as C-shaped blocks, any other line as a grey "C++" block; never refuses a file? | Yes | Yes. | T9 |
| Q303 | Each block's time from the newest Timing check (`OWN_TIMING` sections and automatic groups), a budget bar against 80 %, "no check yet" in grey; no estimates? | Yes, measured only | Yes. | T9 |
| Q304 | Opened by a "View as blocks" CodeLens as a side panel beside the code; clicking a block selects its lines; refreshed after builds and checks? | Yes | Yes. | T9 |
| Q305 | One build ticket T9, after T2 and T4, gating slice 5's acceptance; growth beyond one unit moves to slice 6? | Yes | Yes. | T9, #40 |

Consequences: the Blocks view joins the glossary; slice 6's block editor joins the map's Out of scope line for slices 6–8; ADR 0004 is narrowed for the Code view (the text stays the source).

## Round 41 (2026-12-09): the interface following the code, and the code following the interface

From [The interface following the code, and the code following the interface](https://github.com/luizvilla/Theia/issues/99), split off W3. Recorded in [ADR 0037](adr/0037-the-code-reading.md); drawn in [frames 40–44](design/slice-3-storyboards.html); units W11–W14 in [plan: Slice 3a](plan.md#slice-3a-the-lab). Before the questions: the canvas already went both ways (V5 reads `setup_routine()`, V6 writes one line, refuses unfinished code, reads back); W3 read commands and columns but kept marks by letter; the live bar said "not published"; sequences and probes were not checked against the code; a ScopeMimicry dump over serial (14 examples) was not decoded at all.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q306 | The mechanism in slice 3, so slice 4 starts with it? | Yes | Yes. | W11–W14 |
| Q307 | One mechanism for every panel, extended from V5/V6: one reading of what the code declares on every save; writes that change only their lines, refuse unfinished code and read back? | Yes | Yes. | ADR 0037, W11 |
| Q308 | The code (`main.cpp`, `data_objects.yaml`) is the source; OwnStudio's files keep only what the code cannot say, by name; a vanished name struck through, "no longer in the code", Rename to… / Remove, never dropped? | Yes | Yes. | W11, W14 |
| Q309 | A rename only offered ("Was it renamed to V1_LOW?"), never applied by itself? | Yes | Yes. | W14 |
| Q310 | The interface writes only stubs it can recognise; a stub is OwnStudio's to remove while untouched, the person's once edited? | Yes | Yes. | W12 |
| Q311 | While the code does not read: the last good reading, greyed, "error at line N", writes refused? | Yes | Yes. | W11 |
| Q312 | Units in order: code reading, serial commands, names across panels? | Yes | Yes (serial capture added by Q324). | W11–W14 |
| Q313 | `main.cpp` and `data_objects.yaml` only in slice 3; other files later; panels say "read from main.cpp"? | Yes | Yes. | W11 |
| Q314 | A write refused while `main.cpp` has unsaved changes ("Save main.cpp first")? | Yes | Yes. | W11 |
| Q315 | Each write: a `code` dot on the timeline, undone by restoring the dot before, shown at once in an open editor? | Yes | Yes. | W11, W12 |
| Q316 | One rename notice per save, renaming in every OwnStudio file at once, the files listed? | Yes | Yes. | W14 |
| Q317 | Frames before the build, ADR 0037, the units inside W10's acceptance? | Yes | Yes. | frames 40–44, #96 |
| Q318 | Three states worded apart: no longer in the code; not on the board yet, build and flash; not published? | Yes | Yes. | W14 |
| Q319 | Lists follow the code by themselves (a case is a button, a printed column a column); choices never change by themselves (data objects offered, probes and sequences never added)? | Yes | Yes. | W12, W14 |
| Q320 | A serial dump (`begin record … end record`) decoded by its names line and trigger index, shown in the same capture view as the ThingSet scope, saved as a CSV with the channel names? | Yes | Yes. Luiz asked whether widgets have a future ticket and whether there should be one as in modular: Q325. | W13 |
| Q321 | The scope in the code reading (channels in `connectChannel` order, size, delay, trigger function); a case calling the dump is "Retrieve capture", one calling only `scope.start()` "Restart capture"; replay columns named from `connectChannel`? | Yes | Yes; Luiz asked to see how the channels are shown: [frames 40–44](design/slice-3-storyboards.html). | W13 |
| Q322 | Dump lines kept out of the live bar and the text roll, "Receiving capture… 412/2048" instead? | Yes | Yes, with a progress bar. | W13 |
| Q323 | The trigger read only in slice 3, a link to its line? | Yes | Yes. | W13 |
| Q324 | A fourth unit, serial capture, after serial commands and before names across panels? | Yes | Yes. | W13 |
| Q325 | A capture tile on the live bar now (frame 44 A); widgets as in modular (B) a grilling ticket in slice 4? | Yes | Yes, and the ticket should go through what from modular is brought into OwnStudio, widget by widget. | W13, [Widgets for slow code](https://github.com/luizvilla/Theia/issues/104) |

Consequences: Code reading and Stub join the glossary; W10 waits for W11–W14; triggers written from the interface and source files other than `main.cpp` join the map's Not yet specified.

## Round 42 (2026-12-13): specifying slice 3b, first round

From [Specify slice 3b: libraries, remotes, forks and pull requests](https://github.com/luizvilla/Theia/issues/85). Found before the round: no setup holds a library as a submodule today. An example's `app.ini` lists its libraries as PlatformIO `lib_deps` git URLs (`control_library`, `scopemimicry`, sometimes a branch such as `#power_tuesday`), never a commit; PlatformIO clones them into `.pio/`. So a timeline dot does not say which library code was built, and restoring it may build other code.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q326 | 3b's jobs in this order: A pin library versions, B bring OwnTech's Core updates in, C share a setup on GitHub, D fix a library and propose it upstream? | Yes | Yes. | slice 3b units |
| Q327 | Libraries stay PlatformIO `lib_deps`, OwnStudio writing the exact commit into each URL (`…#a1b2c3d`); a library becomes a clone in `libs/` (`symlink://libs/<name>`) only on **Edit this library**? | Yes | Yes. SPEC §12–13 changed: no submodule by default. | SPEC §12, §13 |
| Q328 | Core updates checked when Libraries… opens and once a day, never applied by themselves; **Update** is one timeline dot; a diverged setup merges on the side, on its own branch (SPEC §13's merge rules)? | Yes | Yes. | SPEC §13 |
| Q329 | GitHub only in 3b, signed in through the browser, HTTPS with the token; GitLab and "Use SSH instead" later? | Yes | Yes. Existing SSH keys still work through plain git. | SPEC §13 |
| Q330 | **Share** pushes the setup's branch, with its timeline, to the person's fork of OwnTech's Core (made if missing); a colleague's **Open from GitHub…** clones that branch? | Yes | Yes. | SPEC §13 |

Consequences: Pin joins the glossary; GitLab, SSH key upload and a new repository per setup join the map's Not yet specified.

## Round 43 (2026-12-13): specifying slice 3b, second round

Drawn in [frames 31 and 45–47](design/slice-3-storyboards.html). Luiz accepted all five in principle, and found the frames too verbose: how 3b is shown must become more visual, through a review of the frames (`review-frames.js`, a review file per pass) before the units are written.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q331 | When an example loads, each library pinned to the commit its branch points to then, the branch name kept beside the pin; setups made before 3b not converted? | Yes | Yes, in principle. | SPEC §12 |
| Q332 | A library's newer commits shown in Libraries…, never applied by themselves; Update moves its pin as one timeline dot, as for Core? | Yes | Yes, in principle. | SPEC §13 |
| Q333 | Share warns that a fork of a public repository is public, and offers **Private instead**: a private repository with the same history, not a fork (Core updates still come from the `owntech` remote; only a pull request to Core from it is lost)? | Yes | Yes, in principle. | SPEC §13, frame 45 |
| Q334 | **Done editing** commits in the library's clone and pins the setup to it; the clone stays in `libs/` until the commit is on a remote; Share offers to push it to the person's fork of the library, then `lib_deps` returns to a pinned URL? | Yes | Yes, in principle. | ADR 0038 |
| Q335 | **Get jean's new dots** after Open from GitHub: fetch, fast-forward if nothing changed here, otherwise jean's dots on their own lane; part of job C? | Yes | Yes, in principle. | SPEC §13, frame 46 |

Consequences: the frames of slice 3b are reviewed for their look before the units are written.

## Round 44 (2026-12-13): specifying slice 3b, third round, after Luiz's review of the frames

From Luiz's review ([review-luiz-2026-12-13.md](design/review-luiz-2026-12-13.md), each comment answered): slice 3b lives in one **Setup settings** window (Libraries, Updates, Sharing, People), a few switches and buttons, the details on hover; Open from GitHub is a gallery. Drawn in [frames 31, 45–49](design/slice-3-storyboards.html); frames 48–49 in the agreed timeline (A2, Q283), at Luiz's request, with every case after Get them, each to become a test of the build unit.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q336 | Settings › People: OwnTech by default and fixed, others added once by GitHub name; the gallery finds their shared setups (branches of their Core fork holding an OwnStudio setup)? | Yes | Yes. | frame 46 |
| Q337 | Share asks one line, "What is it?", filled from the last milestone; kept in the setup; the card's comment? | Yes | Yes. | frames 45, 46 |
| Q338 | Private: Invite… by GitHub name; the invited see it in their gallery, nobody else? | Yes | Yes. | frame 45 |
| Q339 | A card's picture drawn from `ownstudio/setup.yaml` when the gallery opens; no image file in the setup? | Yes | Yes. | frame 46 |
| Q340 | Opening a card: your copy, the author as a remote; their new dots one line in Settings › Updates with Get them (Q335's fetch)? | Yes | Yes; Luiz asked to see it in the timeline we agreed on, with every case after Get them, and tests for them. | frames 48, 49 |

Consequences: Q330's address field and Q335's "Get jean's new dots" button are replaced by the gallery and the Updates line; the six cases of frame 49 are the build unit's tests.

## Round 45 (2026-12-13): specifying slice 3b, a colleague's dots in the timeline

Drawn in [frames 49–55](design/slice-3-storyboards.html): frame 49 is the catalogue of what can happen after Get them; frames 50–55 are what the person sees in each case, in the window, with the agreed timeline (A2, Q283).

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q341 | A dot made by someone else carries the author's initial on its ring (as the "7 merged" badge); hovering says "by jean"? | Yes | Yes. | frames 49–55 |
| Q342 | When nothing changed here, Get them moves the person to the colleague's last dot (their files become the colleague's), Back to where I was one click away? | Yes | Yes. | frame 50 |

## Round 46 (2026-12-13): specifying slice 3b, proposing upstream, scope, units

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q343 | Propose to OwnTech… in an edited library's ⋯ menu: one line filled from the commit messages, pushed to the fork, the pull request opened through GitHub's API, its state a chip on the row; no GitHub pull-request extension in 3b? | Yes | Yes; it can be improved later. | L6 |
| Q344 | Cherry-pick from colleagues' library forks, import a clone on disk, a new library from a template, several remotes per library: out of 3b, to Not yet specified? | Yes | Yes. | map |
| Q345 | Libraries listed from a list in the board description? | Yes | Luiz asked what the board description is and how libraries are linked today: the board file says nothing about libraries; Core's `platformio.ini` lists them, an example's `src/app.ini` replaces the list. Asked again in round 47. | |
| Q346 | A Core update that merges cleanly appears as a new lane ("core 7f3e") to switch to; one that conflicts changes nothing, the Updates line says "Conflicts in 2 files" with Resolve… (three-way merge editor on a separate copy, Abort always)? | Yes | Yes. | L2 |
| Q347 | Units L1 pins and Libraries, L2 Updates, L3 sign-in and Share, L4 People, gallery, Open, L5 Get them (frame 49's six cases), L6 Edit a library and Propose to OwnTech; automated tests on a stand-in GitHub (bare repositories and a fake API), one manual pass on GitHub at acceptance? | Yes | Yes. | plan |
| Q348 | OwnTech registers a GitHub OAuth app "OwnStudio" under owntech-foundation (device flow, as `gh`), created by Luiz before L3's acceptance, from a checklist? | Yes | Yes. | L3 |

## Round 47 (2026-12-13): specifying slice 3b, last round

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q345 (again) | Settings › Libraries lists what Core's `platformio.ini` offers (OwnTech's own list, updated with Core), each library's line from its `library.json`, recommended = enabled in Core, plus Add a library by its GitHub address; pins written only in the setup's `src/app.ini`, never in Core's file; the board description unchanged? | Yes | Yes. | L1, ADR 0038 |
| Q349 | Sign-in asked only the first time it is needed (Share, the gallery, People), never at start; pins, updates and Get them from public setups work without an account? | Yes | Yes. | L3 |
| Q350 | Something new (Core, a library, a colleague) shown by a small dot on the settings gear and in Setup → Settings…; no pop-up, nothing on the canvas? | Yes | Yes. | L2 |
| Q351 | A library the code includes cannot be switched off ("main.cpp uses it, line 12", from the code reading); an unused one removed from `app.ini` as one dot? | Yes | Yes. | L1 |
| Q352 | Classrooms (a teacher following a class, feedback, deadlines) out of 3b, to Not yet specified? | Yes | Yes. | map |
| Q353 | Acceptance as slice 3a: an automated runner, three clean runs on the stand-in GitHub, the regression and navigation; then one session with Luiz on the real GitHub (sign in, Share private, Invite a second account, open from the gallery, Get them); no board, no power? | Yes | Yes. | L7 |

Consequences: slice 3b is specified; units L1–L7 in [plan: Slice 3b](plan.md#slice-3b-libraries-updates-sharing), frames 31, 45–57; [Specify slice 3b](https://github.com/luizvilla/Theia/issues/85) closes.

## Round 48 (2026-12-16): specifying slice 4, setup skills and AI takeover

From [Specify slice 4: setup skills and AI takeover](https://github.com/luizvilla/Theia/issues/30). Today the Twist ships one `AGENTS.md` (the power rule first) and no skills; the AI takeover menu item is hidden until slice 4.

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q354 | Slice 4 holds the setup skills, the AI takeover and signing in without a terminal ([#49](https://github.com/luizvilla/Theia/issues/49), its first unit); a lab's own AI endpoint leaves it (an Open VSX extension such as Cline reaches one); [#104](https://github.com/luizvilla/Theia/issues/104) stays its own ticket? | Yes | Yes. | slice 4 |
| Q355 | The skills are copied into the setup folder when the setup is created, beside `AGENTS.md`; a newer version is offered in Settings › Updates as libraries are (slice 3b); a skill the student edited is never overwritten? | Yes | Yes. Luiz asked what "setup" means here: the setup folder, the git folder OwnStudio opens (setup.yaml, main.cpp, ownstudio/), so the skills are in the timeline and the student's to edit. | slice 4 |
| Q356 | Four first skills: the OwnTech SDK's setup calls, the Twist (ports, ratings, wiring, safety), tuning a buck controller, and working in OwnStudio (simulator, sequences, records); `AGENTS.md` shrinks to the power rule and an index of the skills? | Yes | Yes. Working in OwnStudio is a critical skill and could be linked to highlighting parts of the window to help the person, an ad-hoc tutorial. | Q360 |
| Q357 | The AI tab shows the setup's skills as small buttons, what each covers on hover, a click opens it, an edited one marked "edited"? | Yes | Yes. | slice 4 |
| Q358 | A skill is checked automatically for form and for naming only Core functions that exist in the setup's Core; by hand with Luiz's account before a release, on a small task set per skill on a fixture setup, each result scored? | Yes | Yes, as a succession of tests Luiz launches by hand, so skills are always tested the same way. | Q361 |
| Q359 | The AI takeover is (A) reruns of one sequence unchanged, (B) a tuning loop on the firmware's writable data objects, no reflash, or (C) code changes, rebuilt and flashed, allowed too? | B | C: code changes are allowed, that is how Luiz uses it; each change goes to the timeline, so it can be undone. The spec's "any setup change revokes it" no longer holds as written. | Q362–Q364 |

## Round 49 (2026-12-16): specifying slice 4, the takeover with code changes

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q360 | In a takeover, every build, flash and run the agent starts is a timeline dot with a small AI mark and the agent's one-line reason on hover; a milestone dot closes the takeover ("AI takeover: 6 runs, best overshoot 4 %"), so any step, or before it, can be restored? | Yes | Yes. | slice 4 |
| Q361 | The takeover is revoked by Stop, the 30 minutes running out, any red Lab checklist line other than Firmware during the agent's own build and flash, any change to the bench on the canvas (source, load, limits) and any change to the safety envelope; the agent changes only `main.cpp` and the code beside it, never `setup.yaml`'s bench or limits? | Yes | Yes. | slice 4, ADR 0031 |
| Q362 | During a takeover the status bar turns the takeover's colour with a countdown and Stop, always visible; the Lab's Run reads "AI running: run 3"; nothing else changes? | Yes | Yes. | slice 4 |
| Q363 | In slice 4 the agent can point at a part of the window, from a fixed list of names, with a yellow outline and a one-sentence bubble; the working-in-OwnStudio skill lists the names; an ad-hoc pointer, not a tutorial? | Yes | Yes. | slice 4 |
| Q364 | The skill tests Luiz launches by hand drive OwnStudio as the window tests do (on the virtual screen): a fresh copy of the example per task, the task typed into the AI tab, the result checked (builds, simulated overshoot, the right Core call, the pointer), one report per skill and agent compared with the last run; a flag runs one skill or one agent? | Yes (B) | Yes. Luiz first asked how it would happen: one command from a terminal, nothing to click, a report at the end; (A) without the window was faster but could not test the pointer. | slice 4 |

## Round 50 (2026-12-16): specifying slice 4, sign-in, the agent's tools, the takeover's goal

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q365 | (#49) After an install, the AI tab starts the agent's own browser login with the binary OwnStudio installed (the student's Claude or ChatGPT subscription); the login kept in the agent's usual folder; "Signed in as …", and "Sign in again" when it expires; no API key field in slice 4? | Yes | Luiz asked for a storyboard first: frame 68. | frame 68 |
| Q366 | The AI tab's agents get OwnStudio's tools: build, simulate, read the last record and point, always; flash and run on the board only during a takeover, the tool checking it (the power token never leaves OwnStudio); outside one, "ask the person to press Run"? | Yes | Yes. | slice 4, ADR 0031 |
| Q367 | The takeover dialog names the sequence, the 30 minutes, the bench sentence (Q223) and a Goal line filled from the requirements the sequence checks; Start sends the grant and the goal to the chat? | Yes | Changed: the takeover first has the agent ask the student questions (as the grilling skill does) until the objective is clear and measurable; AI works best when the person answers questions rather than gives orders. Drawn in frame 69. | frames 69, 70 |
| Q368 | Frames 68–72 reviewed before the units? | Yes | Yes; 68–73 with the goal questions. | storyboard |

## Round 51 (2026-12-16): specifying slice 4, grilling and imported skills

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q369 | The storyboard frames are approximations, enough for the decisions; each unit's window test shoots the real window at the same frame for Luiz to compare before the unit closes? | Yes | Yes. Luiz asked whether an approximation is enough. | slice 4 units |
| Q367 (again) | How the objective is agreed | | Not a skill of its own: grilling is a setup skill, and pressing AI takeover makes the agent start it by itself. | Q370 |
| Q370 | A fifth setup skill, grilling, adapted from Matt Pocock's for students and credited (MIT); AI takeover starts it by itself; a student may ask for it any time? | Yes | Yes. | slice 4 |
| Q371 | "Takeover grilling" names that moment; "grilling" stays the skill's name? | Yes | Yes (Luiz proposed "AI takeover grill"). | glossary |
| Q372 | Add skill… in the AI tab's skills row, from a folder on disk or a GitHub repository URL; copied into the setup as one timeline dot, shown with the others, its licence and source on hover; both agents read it; Claude Code's plugins and marketplaces stay outside OwnStudio? | Yes | Yes. Luiz asked how he would import skills such as Matt Pocock's. | slice 4 |

## Round 52 (2026-12-16): specifying slice 4, last round

| # | Question | Recommended | Answer | Where |
|---|---|---|---|---|
| Q365 (again) | Sign-in as drawn in frame 68? | Yes | Yes: "the storyboards are great". | K1 |
| Q373 | The skills live in the setup's `.agents/skills/` (Codex reads it), in the history; OwnStudio copies them into `.claude/skills/` whenever they change, that copy ignored by git and rebuilt when the setup opens; a test checks that both pinned agents list all five? | Yes | Yes. | K2 |
| Q374 | A stand-in agent for the window tests (as the fake Twist): it answers in the AI tab and calls OwnStudio's tools; real agents only in the hand-launched skill tests and the acceptance session? | Yes | Yes. | K1–K7 |
| Q375 | Units K1 sign-in, K2 the five skills in the setup, K3 OwnStudio's tools for agents and the pointer, K4 Add skill…, K5 AI takeover, K6 the hand-launched skill tests, K7 acceptance (three clean runs with the stand-in agent, then a session with Luiz on the bench with a real agent)? | Yes | Yes. | plan: Slice 4 |
| Q376 | ADR 0031 amended: code changes allowed in a takeover, each reversible through the timeline; the token stays inside OwnStudio's tools; the takeover starts with takeover grilling? | Yes | Yes. | ADR 0031 |

Consequences: slice 4 is specified; units K1–K7 in [plan: Slice 4](plan.md#slice-4-setup-skills-and-ai-takeover), frames 68–73 ([storyboard](design/slice-4-storyboard.html)); [Signing in to an installed agent without a terminal](https://github.com/luizvilla/Theia/issues/49) is resolved by Q365 and built as K1.
