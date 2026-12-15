# The AI is the user's own coding agent, with OwnTech skills; power goes to it only through an "AI takeover" token

OwnStudio integrates Claude Code and OpenAI Codex through Theia AI's integrations (`@theia/ai-claude-code`, `@theia/ai-codex`), signed in with the user's own Claude or ChatGPT account, as in VS Code. OwnTech knowledge comes as **skills** shipped with the board definition (an `AGENTS.md` and a skills folder that both agents read). Skills do not restate the API: they point the agent at the Core checkout the setup builds against, which is the source of truth, and keep only what Core does not say (workflows, safety, wiring, tuning method). Three skills come first: OwnTech SDK setup calls, the Twist itself (ports, ratings, wiring, safety), and tuning a buck controller.

Coding agents run shell commands, so the confirmation rule of ADR 0010 cannot rely on the agent. Power is allowed only through OwnStudio: the procedure runner refuses to switch the converter on without a one-time token from OwnStudio's confirmation dialog. An **AI takeover** button, shown only when enabled in the settings and a test sequence exists, placed apart from Run and coloured differently, hands the agent a token for that one sequence for 30 minutes. The token is revoked when any Lab checklist line turns red, when the setup changes, or on Stop, which stays visible. The dialog states that someone must stay at the bench.

## Considered options

- **OwnStudio's own agent with an API key** (step 3): replaced; users already have accounts, not keys.
- **Trusting the agents' permission prompts for power**: rejected; a prompt the user waves through is not a safety function.
- **A light local model specialised in power electronics**: kept as a separate research track (skills and retrieval on a small local model, measured on an OwnTech question bank, fine-tuning only if needed), outside the next steps.

## Consequences

- Amends ADR 0010: the "confirm each time" level is enforced by the token, and the campaign authorisation becomes the takeover token.
- Amends ADR 0023: the user's own agent account comes first; a local model stays possible through Theia AI's Ollama support.

## Open point for Luiz (2026-11-12, found while building U17)

_Resolved on 2026-11-26 in the second amendment below (Q220–Q229)._

The token is not a boundary against a coding agent's shell. The runner checks a token file against a token argument, and the caller supplies both, so any command running as the user can write its own pair. More generally, nothing local is: a program running as the user can open the board's serial port and write `Converter/Mode` without OwnStudio. The token stops mistakes and keeps OwnStudio's own buttons honest; it does not stop an agent determined to switch power on.

What U17 measured and enforces instead:

- **Codex** runs every command, and its children, under Landlock and seccomp. In both modes OwnStudio offers ("Workspace", "Read-Only"; "Full Access" is removed), opening a serial device the user may open is refused, and so is writing outside the setup (`app/python/tests/test_agent_sandbox.py`).
- **Claude Code** has no sandbox in OwnStudio yet. It asks before every shell command in every mode OwnStudio offers (`bypassPermissions` is removed), and the setup's `AGENTS.md` tells it never to switch power on or open the port. A prompt the user waves through remains possible, which this ADR rejected as a safety function.

Options:

1. **Keep it as it is**, and say plainly that the token is a guard against mistakes.
2. **Sandbox Claude Code too** (its own sandbox setting, written into the setup's `.claude/settings.json`), so both agents are measured the same way. Cheap; needs the Claude agent SDK installed to test.
3. **Make the port unreachable for the user's processes**: a small OwnStudio service owns the serial port (a udev rule on Linux, a service account on Windows), and only it accepts a token. A real boundary; it belongs with the installer (#5).

Recommendation: 2 now, 3 with the installer; until 3, AI takeover (slice 4) should not be enabled on a bench without someone at it, as this ADR already requires.

## Amendment (2026-11-25, slice 1 rulings, Q211–Q219)

Worked in [Slice 1 rulings](https://github.com/luizvilla/Theia/issues/25), with the [licence](https://github.com/luizvilla/Theia/issues/21) and [agent extensions](https://github.com/luizvilla/Theia/issues/46) research as input.

- **The agent is the student's own install; OwnStudio ships none.** The installer carries neither the Claude agent SDK (replacing Q180, F7) nor the Codex binary. On first use, the AI tab offers one click per agent ("Install Claude Code", "Install Codex") that fetches it from npm into OwnStudio's own folder, at a version OwnStudio has pinned and on which the sandbox probe passed; no terminal, nothing global. The vendor's terms are named in that step. Each OwnStudio release moves the pins after the probe passes. Downloading on the student's request is the student installing, not OwnStudio redistributing; this also settles the Codex version (no longer Theia's 0.49).
- **Any Open VSX extension may be installed** (the research's option E), including Claude Code, Codex, Cline or any other agent. Extensions run outside OwnStudio's limits, and one crashing extension stops the others (OwnStudio's own panels keep running).
- **OwnStudio's limits hold in the AI tab only**: Codex without Full Access and in its sandbox, Claude Code without `bypassPermissions`.
- **A lab's own AI** connects in two ways: through a harness (an extension such as Cline, or a terminal program such as OpenCode or pi.dev) pointed at the lab's endpoint, which works as soon as extensions are open; or as a bare OpenAI-compatible endpoint driving an agent in the AI tab, to be designed in the slice 2 spec.
- **Safety no longer chooses the agent route.** As with any AI in VS Code, an agent the student installs can launch the prepared scripts or open the port. The token stops mistakes, not agents; where the real guard lives (the bench, or a port service with the installer) is decided in [Power and agent shells](https://github.com/luizvilla/Theia/issues/23).
- Rejected: a shortlist of allowed extensions (Q214), since users may want their own lab's AI; asking students to install agents from a terminal (Q213).

## Amendment (2026-11-26, power and agent shells, Q220–Q229)

Worked in [Power and agent shells](https://github.com/luizvilla/Theia/issues/23), with a measurement of Claude Code 2.1.332 (agent SDK 0.3.332) as input: its Linux sandbox (bubblewrap) gives commands a minimal `/dev` without serial devices and refuses writes outside the working folder; it needs bubblewrap and socat, and when they are missing the SDK's sandbox option refuses to start while a project `.claude/settings.json` runs commands unsandboxed.

- **The guard is the bench** (Q220). Through slice 5 and the PhD trial, a person is present at every power run and sets the supply's voltage and current limits on the instrument. The power token stays a guard against mistakes that keeps OwnStudio's own buttons honest.
- **No port service in this effort** (Q221). Option 3 stays out on every platform, Linux's udev rule included: it would take the port from every tool the student uses.
- **AI takeover goes to the AI tab's agents only** (Q222), where OwnStudio's limits hold. An agent from an extension or a terminal never gets a takeover button.
- **Said plainly** (Q223), in the AI tab's first-use install step and in the takeover dialog: "The power token stops mistakes, not programs: any agent you install can switch the converter on. Your guard is the bench: stay at it and set the supply limits yourself." Text only; no tick box, no Lab checklist line.
- **Claude Code is sandboxed in the AI tab** (option 2, Q225): OwnStudio passes the SDK's `sandbox` option enabled, with `allowUnsandboxedCommands: false` and `failIfUnavailable` on, not the setup's `.claude/settings.json`. Both agents are then measured by the same probe.
- **No sandbox, no Claude Code** (Q226, Q228). Where the sandbox cannot start, the AI tab names what is missing and offers Codex meanwhile. On Debian and Ubuntu an Install button runs the package manager through the desktop's password dialog (`pkexec`) and re-runs the probe; elsewhere, or without admin rights, it shows the command for whoever runs the machine. A future Linux package may declare both as dependencies.
- Rejected: keeping Claude Code unsandboxed and saying so (option 1), since the AI tab's two agents would then differ; sandboxing through the setup's settings file, since it fails open.


## Amendment (2026-12-16, slice 4, Q354–Q376)

Worked in [Specify slice 4](https://github.com/luizvilla/Theia/issues/30), drawn in frames 68–73.

- **A takeover may change the code** (Q359). Luiz tunes that way: the agent edits `main.cpp` and the code beside it, builds, flashes and runs again within the 30 minutes. Every build, flash and run it starts is a timeline dot with an AI mark and its reason, and a milestone closes the takeover, so any step, or the state before it, can be restored (Q360). "Any setup change revokes it" now reads: Stop, the time running out, a red Lab checklist line other than Firmware during the agent's own build and flash, a change to the bench on the canvas (source, load, limits) or to the safety envelope (Q361). The agent never changes `setup.yaml`'s bench or limits.
- **The token stays inside OwnStudio's tools** (Q366). The AI tab's agents get OwnStudio's tools: build, simulate, read the last record and point at a part of the window, always; flash and run on the board only while a takeover is active, which the tool checks. Outside a takeover they answer "ask the person to press Run". The agent never holds the token.
- **The takeover starts with takeover grilling** (Q367, Q370, Q371). Pressing AI takeover makes the agent start the grilling setup skill (adapted from Matt Pocock's, MIT): one question at a time, each with a recommended answer, until the objective can be measured. The dialog then names the sequence, the objective, the 30 minutes, what the agent may do and the bench sentence (Q223). AI works best when the person answers questions rather than gives orders.
- **Skills** (Q355–Q357, Q372, Q373): five setup skills (OwnTech SDK setup calls, the Twist, tuning a buck controller, working in OwnStudio, grilling) are copied into the setup's `.agents/skills/` when it is created, mirrored into `.claude/skills/` for Claude Code, shown in the AI tab as buttons; newer versions come through Settings › Updates and never overwrite an edited skill; Add skill… takes a folder or a GitHub repository.
- Rejected: reruns of one sequence unchanged (A), which could not tune; a loop on writable data objects only (B), which Luiz does not use; a separate skill for the objective, since grilling already is one.
