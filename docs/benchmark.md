# Benchmark: our decisions against existing tools

For each decision, how the established power-electronics toolchains handle the same question, and whether our choice follows them, departs from them on purpose, or carries a risk they avoid.

Tools compared:

- **Typhoon HIL**: Typhoon HIL Control Center (Schematic Editor, HIL SCADA, TyphoonTest IDE) and HIL hardware.
- **PLECS**: Plexim PLECS Standalone/Blockset, PLECS Coder, RT Box, TI C2000 target support.
- **imperix**: ACG SDK blocksets for Simulink and PLECS, Cockpit, B-Box/B-Board controllers.
- **TI**: powerSUITE (Solution Adapter, Compensation Designer, SFRA), C2000Ware DigitalPower SDK, Code Composer Studio.
- **MATLAB**: Simulink, Simscape Electrical, Embedded Coder with the C2000 support package, Simulink Test, Speedgoat.
- **PSIM**: Altair PSIM, SmartCtrl (loop design), SimCoder (code generation for TI).

Vendor descriptions come from the vendors' own pages (listed at the end). Statements about ergonomics are our reading of those workflows, not measured user studies.

## How each tool chains the workflow

```mermaid
flowchart LR
  subgraph Typhoon["Typhoon HIL"]
    direction LR
    T1[Schematic Editor] -.separate window.-> T2[HIL SCADA] -.separate window.-> T3[TyphoonTest IDE]
  end
  subgraph PLECS["PLECS"]
    direction LR
    P1[PLECS model] --> P2[PLECS Coder: generated C] --> P3[RT Box / C2000]
  end
  subgraph imperix["imperix"]
    direction LR
    I1["Simulink/PLECS model<br/>(each block = sim model + code)"] -- "execution purpose switch" --> I2[B-Box] --> I3[Cockpit]
  end
  subgraph TI["TI powerSUITE"]
    direction LR
    D1[Solution Adapter] --> D2[Compensation Designer] --> D3[CCS + C2000]
    D3 --> D4[SFRA on hardware] -- "CSV file" --> D2
  end
  subgraph Ours["This project"]
    direction LR
    O0[(Converter project)]
    O1[Design] <--> O0
    O2[Code] <--> O0
    O3[Lab] <--> O0
  end
```

What to take from it:

- **Typhoon** bundles separate applications under a launcher. The user carries the workflow in their head.
- **PLECS, imperix, PSIM and MATLAB** are model-centric: the control is drawn as blocks and C code is generated from it. Users don't write the firmware.
- **imperix** has the cleanest simulation-to-lab switch: one model, two execution purposes.
- **TI** has the only loop that feeds measurements back into design (SFRA → Compensation Designer), but through CSV files between separate tools.
- **This project** puts one shared object in the middle. The firmware is written by hand (or by AI), not generated from a diagram.

## Decision matrix

Legend: **=** we follow the established practice · **≠** we depart from it on purpose · **⚠** a risk the incumbents avoid.

| Decision | Ours | Typhoon HIL | PLECS | imperix | TI | MATLAB | PSIM | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Audience** (Q1) | Students, teaching and research colleagues, PhD students | Industry, utilities, education programme | Industry, academia | Academia and R&D labs | TI customers (industry) | Everyone, academia heavily | Industry, education | **=** imperix's audience. ⚠ The mixed skill levels need two depths of UI. |
| **Hardware scope** (Q2, [ADR 0001](adr/0001-owntech-only-scope.md)) | OwnTech only, maybe Twist only | Own HIL hardware; any DUT controller | Many MCU targets through target support packages | Own B-Box/B-Board | TI C2000 only | Many targets through support packages | TI and a few others | **=** imperix and TI: one vertical stack first. |
| **Shared project object** (Q3, [ADR 0002](adr/0002-one-shared-converter-project.md)) | One converter project, plain files in git | Separate files per tool | Single model file holds plant and control | Single Simulink/PLECS model | Separate tools, CSV exchange | Simulink Project groups files | Single schematic | **≠** Others share a *model*. We share a *project* that also holds requirements, firmware, procedures and records. |
| **Converter decomposition** (Q3) | Five blocks: power, measurement, control, driver, feeder | Free-form schematic | Free-form schematic | Blocks map to B-Box peripherals | Reference designs per topology | Free-form | Free-form, plus hardware target library | **≠** No incumbent imposes a structure. This is our main teaching device. ⚠ It may feel rigid to researchers. |
| **Simulation placement** (Q4, [ADR 0003](adr/0003-simulation-is-a-target-not-a-workbench.md)) | Firmware runs are a target in Lab; Design uses non-firmware models | Real-time sim is the product | Offline and RT are two run modes of one model | Execution-purpose switch | Separate tools | Normal/SIL/PIL/HIL simulation modes | PIL via SimCoder | **=** imperix and MATLAB SIL/PIL modes. We use *source identity* (`controlStep`) instead of code generation. |
| **How control is authored** (Q5, [ADR 0004](adr/0004-text-plus-ai-no-visual-programming-in-v1.md)) | Hand-written C++, AI-assisted; diagrams generated from code | C/C++ on the DUT, outside the tool | Block diagram + C-Script; code generated | Block diagram; code generated | Hand-written C in CCS from SDK examples | Block diagram; code generated | Block diagram; code generated | **≠** All model-based vendors generate code from diagrams. We bet that text + AI is now cheaper to learn than a block language. ⚠ There's no automatic code-from-model consistency: the `controlStep` seam and L1 tests have to provide it. |
| **Lab authoring** (Q5) | Python procedures, AI-assisted | Python + pytest + Allure (TyphoonTest) | Python/XML-RPC scripting | Cockpit GUI + scripting | SFRA GUI | MATLAB scripts, Simulink Test | Scripts | **=** Typhoon's Python/pytest approach, which is the strongest of the lab stories. |
| **Block boundaries** (Q7) | Fixed five-block contents with explicit borders (sensor hot side in Power, conditioning in Measurement, MCU and trips in Control) | None | None | Peripheral blocks (ADC, PWM) mirror the controller hardware | Reference-design hardware docs | None | Hardware target library mirrors MCU peripherals | **≠** imperix and PSIM structure only the *controller* side. We structure the whole converter, including the analog parts students get wrong. |
| **Environment** (Q9) | Named outside the converter; each target has its own version | Sources, grid and loads modelled in the schematic | Same | Physical lab | Physical lab | Same as PLECS | Same | **=** Everyone models it. **≠** We make the sim/bench swap of the environment explicit. |
| **Hardware sizing in Design** (Q10, [ADR 0006](adr/0006-design-workbench-includes-hardware-sizing.md)) | Yes: board sizing exposed, or a free filter design on the Ownverter | No (assumes a given design) | No dedicated sizing; parameter sweeps | No (B-Box hardware is given) | Solution Adapter adapts reference-design values | Manual, via scripts | SmartCtrl helps with the loop, not the hardware | **≠** No incumbent guides hardware sizing. This is the biggest scope risk and the biggest differentiator. |
| **Delivery** (Q11, [ADR 0007](adr/0007-desktop-only-v1.md)) | Desktop installer only | Desktop | Desktop | Desktop (inside MATLAB/PLECS) | Desktop (CCS also has a cloud version) | Desktop + MATLAB Online | Desktop | **=** everyone. |
| **First screen** (Q12) | Block diagram of the converter; IDE opt-in | Welcome screen with tool launchers | Library browser + empty model | Simulink canvas | Tool launcher / project wizard | MATLAB desktop | Empty schematic | **≠** Nobody opens on the *converter*. Arduino IDE 2 is the precedent for hiding a Theia IDE. |
| **Power ports** (Q14) | Named ports; voltage side, kind and direction are properties | Ports are schematic terminals | Same | Same | Reference designs name input/output | Same | Same | **≠** Tools treat ports as wiring. We make them the anchor for requirements and the safety envelope. |
| **Safety envelope** (Q16, [ADR 0009](adr/0009-one-safety-envelope.md)) | One declaration feeding trips, instrument limits, sim checks, ratings | Protection modelled in schematic; test limits in TyphoonTest scripts | Protection modelled as blocks; no link to instruments | Protection configured on the B-Box | Protection thresholds in firmware examples | Separate in model, code and test | Separate | **≠** No incumbent has a single source of safety limits. |
| **First board** (Q17, [ADR 0008](adr/0008-twist-first.md)) | Twist (DC/DC) | n/a (HIL simulates any plant) | n/a | Modular power modules | TI EVMs per topology | n/a | n/a | **=** TI's approach: a real, cheap evaluation board as the starting point. |
| **AI agent** (Q20, [ADR 0010](adr/0010-ai-agent-autonomy-levels.md)) | Three autonomy levels; unattended bench runs only with confirmed physical limits | Not documented in the sources found | Not documented | Not documented | CCS 20.5 lists AI coding assistants | MATLAB Copilot (not checked) | Not documented | **≠** Coding assistants are arriving in CCS; none found that runs hardware tests. Unverified for MATLAB. |
| **Operations layer** (Q19) | Out of v1; open test-record format | Out | Out | Out | Out | Partly (Predictive Maintenance Toolbox) | Out | **=** everyone except MATLAB. |
| **Isolation** (Q22) | Attribute of the three bridge blocks (isolated or not, insulation class) | Not modelled (simulation only) | Not modelled | Given by B-Box hardware | Isolated parts in reference designs | Not modelled | Not modelled | **≠** No tool records where the barrier is. We make it visible without making it a component. |
| **Standards** (Q24) | One curated, indicative low-voltage teaching profile | Compliance test libraries (e.g. grid codes) in TyphoonTest | None | None | Reference designs list the standards they target | Not in the base product | None | **≠** for teaching; Typhoon covers grid-code *compliance tests*, which is different from safety limits. |
| **Landing page** (Q21) | Guided missions ending in a real result, board auto-detection, saved progress | Launcher + Example Explorer + online HIL Academy | Demo models | Online knowledge base | Get Started + board auto-detection + Resource Explorer; "never start blank" | Start Page: templates, examples, Onramp course with saved progress | Examples | **=** CCS's board detection and Simulink Onramp's saved progress. **≠** nobody ends a guided path on real hardware. |
| **Platforms** (Q27, [ADR 0011](adr/0011-windows-first-linux-second.md)) | Windows first, Linux second, macOS later | Windows (Linux for some tools) | Windows, macOS, Linux | Windows | Windows, Linux, macOS | Windows, Linux, macOS | Windows | **=** the market is Windows-first. |
| **Simulating the firmware** ([ADR 0018](adr/0018-skeleton-simulates-a-hardware-free-control-function.md)) | Hand-written C++ control function compiled into Pulsim (source identity) | DUT firmware runs on the real MCU against the HIL | Generated code or C-Script in the model | Generated code | n/a | SIL/PIL of generated code | SimCoder generated code / PIL | **≠** Everyone else simulates code *generated from the model*. We simulate *the code the student wrote*. |
| **Design values against real hardware** (Q256, Q260) | The board's values and tried values kept apart; a prediction from formulas beside the simulated and measured step | Model only | Model only; linear analysis beside the simulation | Simulation, then bench, from one model | Design tools adapt a reference design | Linear analysis, not tied to a board | SmartCtrl design beside the simulation | **≠** a design curve next to a simulation is common practice; the three curves with the board's own values and a marked what-if were not found in these tools. Not checked beyond the sources below. |
| **Plant built around the board** (Q265, Q269) | A fixed board model; the source and loads come from the canvas wiring | Free schematic | Free schematic | Free model around the hardware blocks | Per-design simulations | Free schematic | Free schematic | **≠** less free than a schematic, but the simulated circuit cannot differ from the wired board. PulsimGui stays for the rest. |
| **Simulator delivery** (Q233) | Python with Pulsim shipped inside OwnStudio, pinned; nothing to install | Solver in the product's installer | Same | Runs on Simulink's or PLECS's | n/a | Same | Same | **=** the simulator comes with the product. ⚠ Ours is an open-source solver that changes fast, so an exact pin and a duty-slope test guard each move. |
| **Board-to-PC data** ([ADR 0019](adr/0019-thingset-replaces-the-communication-task.md), [ADR 0021](adr/0021-data-objects-yaml-generates-c.md)) | ThingSet data objects declared in YAML, C generated | SCADA reads model signals | External Mode | Cockpit reads all control variables automatically | SFRA/GUI Composer variable lists | External Mode | n/a | **=** imperix Cockpit's "every variable is visible", achieved with an open protocol (ThingSet) instead of a proprietary link. |
| **Test levels** ([ADR 0020](adr/0020-core2-testing-vocabulary-with-l2.md)) | L0 host unit, L1 simulator, L2 bench; requirement ↔ test case links checked | TyphoonTest with pytest, Allure reports | Scripting only | None built in | None | Simulink Test + Requirements Toolbox traceability | None | **=** MATLAB's requirement-to-test traceability, in plain files. |
| **Shell** (Q6, [ADR 0005](adr/0005-custom-theia-application.md)) | Custom Theia app | Own desktop apps (Qt/Python) | Own desktop app | Runs inside Simulink/PLECS | CCS 20 is a Theia app | MATLAB desktop | Own desktop app | **=** TI CCS 20 and Arduino IDE 2 both moved to Theia. ⚠ Theia perspectives are still experimental. |

## Where we are deliberately different, in one picture

```mermaid
quadrantChart
  title Positioning (our reading, not measured)
  x-axis "Model-generated code" --> "Hand/AI-written code"
  y-axis "Separate tools" --> "One shared project"
  quadrant-1 "Target position"
  quadrant-2 "Integrated, model-centric"
  quadrant-3 "Tool suites"
  quadrant-4 "Code-centric, fragmented"
  "Typhoon HIL": [0.55, 0.25]
  "PLECS": [0.2, 0.6]
  "imperix": [0.15, 0.7]
  "TI powerSUITE+CCS": [0.75, 0.2]
  "MATLAB/Simulink": [0.15, 0.55]
  "PSIM": [0.2, 0.5]
  "This project": [0.85, 0.85]
```

## Slice 3a: live values, test sequences, calibration

Checked against each vendor's current documentation on 2026-12-08 (sources at the end). "Not found" means the documentation we read does not describe it, not that the product cannot do it.

| Question | Ours (round 37) | Typhoon HIL | imperix | PLECS RT Box | TI | MATLAB | Verdict |
|---|---|---|---|---|---|---|---|
| **Live values while the board runs** | A live bar of up to six values over every procedure, from blue Monitor probes, read over ThingSet; record to CSV | HIL SCADA panels: monitoring, action, data-logging and analysis widgets; action widgets run embedded Python; a SCADA API drives panels from scripts | Cockpit: a GUI builder of widgets bound to control variables; a rolling plot for long monitoring; a data logger straight to disk; a Python library | External Mode shows the running waveforms in the PLECS Scope; a web interface loads and runs models | GUI Composer: widgets bound to global variables, read through the debug probe (C2000, Cortex) or a serial monitor protocol (MSP430, which slows the program) | Not checked this round | **=** values bound to named variables, as everyone. **≠** a bar over every procedure, not a separate dashboard page. ⚠ less room than a free dashboard: the larger plot and the bar's six values must be enough for a student. |
| **Live values during a test** | The bar keeps reading while a sequence runs; a Monitor block outlines its value | HIL SCADA cannot work at the same time as the TyphoonTest IDE | Not found | Not found | Not found | | **≠** on purpose: watching the board during a test is the point of the bar. |
| **Test sequences** | Drawn blocks that generate Python, run on board and simulator; "Edit as Python" one-way | TyphoonTest: Python tests on pytest, Allure reports | Python library for acquisition and export | XML/JSON-RPC scripts (non-deterministic delay: test automation, not control), demos with Robot Framework | Not found | Simulink Test's Test Sequence block: a table of steps with actions and transitions, nested substeps, `verify` statements with a tolerance | **=** Python underneath, as Typhoon, imperix and PLECS. **≠** drawn blocks for students; Simulink's Test Sequence is the closest (steps, nesting). ⚠ **Simulink has `verify` with a tolerance; our proposed first block set has no check block.** Round 38 should decide one. |
| **Sensor calibration by the user** | A procedure in five steps, three points, stored on the board, witness check | Not found | Sensor auto-identification on B-Box 4, set in Cockpit; offset and gain calibration not found | Not found | Not found | | **≠** none of the four documents a calibration procedure for the controller's own sensors. OwnTech Core already has the pieces: `setParameters`, `storeParametersInMemory` and `retrieveParametersFromMemory` in Zephyr's NVS, with error codes for empty, old-version, corrupt and missing data. ⚠ Core issue 54: calibration values set before `enableTwistDefaultChannels()` are not applied: W6 must call in the right order. |

## Slice 3b: libraries pinned, Core updates, sharing (round 42)

Checked against each vendor's documentation on 2026-12-13 (sources at the end). "Not found" means the documentation we read does not describe it, not that the product cannot do it. PSIM's public documentation says nothing on any of the three; Arduino's update notice is described in its issue tracker, not its manual.

| Question | Ours (round 42) | Typhoon HIL | imperix | PLECS | TI (CCS) | MATLAB | PlatformIO · Arduino IDE 2 | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Pinning what a project builds against** (Q327, [ADR 0038](adr/0038-libraries-pinned-in-lib-deps.md)) | Each library pinned to a commit in `lib_deps`; a clone only on Edit this library | Not found; packages carry a version checked against Control Center's | Not found; a Cockpit project does not store the SDK version | Not found; newer PLECS opens older files | Per project, by installed product (SDK) version | Add-on versions, one enabled; project references by checkpoint or a git submodule at a commit | PlatformIO: `@1.1.1` or `url#tag`, "always give a version requirement"; Arduino: a version at install, none per sketch | **≠** Stricter than all: a commit, not a version. The editable clone on request is not described anywhere. |
| **How updates reach a project** (Q328) | Looked for, shown, never applied; Update is a timeline dot | Prompted: update and upgrade buttons | Manual SDK download; a mismatch offers the updater | Manual package install; firmware offered on a mismatch | Manual: install, select, rebuild | Missing products flagged; prompts not found | PlatformIO never updates by itself; Arduino notifies, Update All | **=** The field prompts or leaves it manual. Arduino's one-click Update All is the pattern we avoid for Core. |
| **Version control and sharing** (Q329, Q330) | Git in every setup; Share pushes the branch to the person's fork of Core; browser sign-in | Not found (backup files) | Not found (workspace as .zip) | Plain-text models, a diff tool for git | Built-in git (CCS Theia); .zip export | Built-in git and SVN, one-step share on GitHub, GitHub and GitLab connections | Not found in the docs read | **=** MATLAB and CCS Theia. **≠** No documented tool shares through a fork of the platform's own code. |

## Slice 5 pilot: the firmware drawn in blocks

From general knowledge, not checked against each vendor's documentation this round (round 40).

| Question | Ours (ADR 0036) | Typhoon HIL | imperix | PLECS RT Box | TI | MATLAB | Verdict |
|---|---|---|---|---|---|---|---|
| **Control code from blocks** | Slice 5: a read-only Blocks view of the C++ critical task, with measured time per block; slice 6: an editor generating C++ | Not checked | ACG SDK: a Simulink/PLECS blockset generating the B-Box controller's code | Code generation from PLECS models | C2000 blocks for Simulink (Embedded Coder support) | Embedded Coder generates C from Simulink models | **≠** the others start from the model and generate the code; we start from the C++ and draw it, the text staying the source (ADR 0004). ⚠ measured time per block is ours to prove: none of these, as far as we know, puts a measured cost on each block. |

## Sources

- Typhoon HIL Control Center: https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/typhoon_hil_control_center.html
- PLECS Coder: https://www.plexim.com/cn/node/737 · C2000 target manual: https://www.plexim.com/sites/default/files/c2000manual-2-2-3.pdf
- imperix ACG SDK: https://imperix.com/software/acg-sdk/simulink/ · https://imperix.com/software/acg-sdk/PLECS/ · https://imperix.com/software/
- TI Compensation Designer: https://www.ti.com/tool/COMPENSATION_DESIGNER · SFRA: https://www.ti.com/tool/SFRA
- TI CCS 20 on Theia: https://software-dl.ti.com/ccs/esd/documents/users_guide_ccs_20.5.0/index_overview.html
- PSIM SimCoder tutorial: https://2023.help.altair.com/psim-tut/tutorials/Tutorial%20-%20Auto%20Code%20Generation%20for%20F2833x%20Target.pdf
- Theia perspectives: https://theia-ide.org/docs/perspectives/
- Pulsim: https://pypi.org/project/pulsim/
- Slice 3a, Typhoon HIL: panel widgets https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/panel_widgets.html · SCADA API https://www.typhoon-hil.com/documentation/typhoon-hil-api-documentation/scada_api.html · TyphoonTest IDE https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/typhoontest_ide.html · TyphoonTest https://pypi.org/project/typhoontest/
- Slice 3a, imperix: Cockpit user guide https://imperix.com/doc/PN300 · rolling plot https://imperix.com/doc/PN303 · scope https://imperix.com/doc/PN301 · sensor auto-identification https://imperix.com/doc/wp-content/uploads/post_to_pdf/PN255.pdf
- Slice 3a, PLECS RT Box: scripting https://docs.plexim.com/tsp/rtbox/4.0/scripting/ · RPC demo https://docs.plexim.com/tsp/rtbox-demos/toolsconnectivity/rlc-network-scripting/ · Robot Framework demo https://docs.plexim.com/tsp/rtbox-demos/toolsconnectivity/automated-testing-robot-framework/ · manual https://docs.plexim.com/tsp/rtbox/latest/
- Slice 3a, TI GUI Composer: user guide https://dev.ti.com/gc/v2/help/GC_UserGuide_v2/index.html · FAQ https://dev.ti.com/gc/v2/help/GC_UserGuide_v2/gc-faq.html
- Slice 3a, MATLAB: Test Sequence block https://www.mathworks.com/help/sltest/ref/testsequence.html · basics https://www.mathworks.com/help/sltest/ug/test-sequence-basics.html
- Slice 3a, OwnTech Core: calibration call order, issue 54 https://gitlab.laas.fr/owntech/power-api/core/-/issues/54 · Sensors.h in Core (storeParametersInMemory, retrieveParametersFromMemory)
- Slice 3b, Typhoon HIL: Control Center https://www.typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/typhoon_hil_control_center.html · package manager https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/package_manager.html · package list https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/package_manager_package_list.html · Schematic Editor https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/schematic_editor.html
- Slice 3b, imperix: SDK installation https://imperix.com/doc/PN133 · Cockpit https://imperix.com/doc/PN300
- Slice 3b, PLECS: file compatibility https://www.plexim.com/node/134 · RT Box packages https://www.plexim.com/node/2063 · diff tool https://docs.plexim.com/plecs/5.0/difftool/
- Slice 3b, TI: project management https://software-dl.ti.com/ccs/esd/documents/users_guide/ccs_project-management.html · updating an SDK https://software-dl.ti.com/ccs/esd/documents/ccs_update_simplelink_sdk.html · CCS Theia projects https://software-dl.ti.com/ccs/esd/documents/users_guide_ccs_theia/ccs_project-management2.html
- Slice 3b, MATLAB: add-on install https://www.mathworks.com/help/matlab/ref/matlab.addons.install.html · enable an add-on https://www.mathworks.com/help/matlab/ref/matlab.addons.enableaddon.html · referenced projects https://es.mathworks.com/help/simulink/ug/manage-referenced-project-changes-using-checkpoints.html · git submodules https://www.mathworks.com/help/matlab/matlab_prog/work-with-git-submodules-in-matlab.html · dependencies https://www.mathworks.com/help/matlab/matlab_prog/analyze-project-dependencies.html · source control https://www.mathworks.com/help/matlab/matlab_prog/use-source-control-with-projects.html · git https://www.mathworks.com/help/matlab/matlab-git-source-control.html
- Slice 3b, PlatformIO: lib_deps https://docs.piolabs.com/reference/platformio-ini/env/lib-deps · dependencies https://docs.piolabs.com/guides/libraries/dependencies · pio pkg update https://docs.piolabs.com/reference/cli/pio-pkg/update
- Slice 3b, Arduino IDE 2: installing a library https://docs.arduino.cc/software/ide-v2/tutorials/ide-v2-installing-a-library · update notice https://github.com/arduino/arduino-ide/issues/2760 · board packages https://support.arduino.cc/hc/en-us/articles/4404691106066-Update-board-packages-in-Arduino-IDE
- Slice 3b, VS Code: GitHub sign-in https://code.visualstudio.com/docs/sourcecontrol/github
