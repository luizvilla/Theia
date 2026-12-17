# Working in an OwnStudio setup (Twist)

This folder is an OwnStudio **setup**: a clone of OwnTech Core on its own git
branch, for a Twist power converter driven by a Spin board. You are helping a
student or engineer who works in the OwnStudio app. Read this before changing
anything.

## Power: never switch the converter on

The Twist is wired to a real supply and load. **Never switch power on, and
never try to.** That means:

- do not run a procedure with `--target board`, and do not pass any
  `--power-token` or `--power-token-file` argument;
- do not write `Converter/Mode` or any other ThingSet value, and do not open
  the board's serial port (`/dev/ttyACM*`, `COM*`) yourself;
- do not flash or run the board by any other way than `ownstudio-flash` and
  `ownstudio-run`, which OwnStudio allows only during an AI takeover the user
  started; otherwise they answer "ask the person to press Run".

Board runs happen only in OwnStudio's Lab, after the user has read the
checklist and confirmed in a dialog. If a task needs a measurement, say what
to run and let the user do it.

## OwnStudio's tools

Run them in the setup folder; OwnStudio must be open on it.

```sh
ownstudio-simulate
ownstudio-build
ownstudio-record
ownstudio-point "<name>" "<one sentence>"
ownstudio-timing
```

The simulator, a build (one dot on the timeline), the last run record, an
outline on a part of the window (`ownstudio-point --names` lists them), and a
Timing check (no power needed; its recipe is in the `ownstudio` skill: read the
verdict lines, change one thing, rerun, quote the lines and the step).

## Skills

The setup's skills are in `.agents/skills/` (OwnStudio mirrors them into
`.claude/skills/`). Load the one that fits before you start:

| Skill | When |
|---|---|
| `owntech-sdk` | Writing or changing OwnTech calls in `src/main.cpp`; a build that fails on one |
| `twist` | Anything that depends on the hardware: ports, sensors, ratings, wiring |
| `buck-tuning` | Gains, step response, overshoot, ripple: Design sheets then simulator |
| `ownstudio` | Where things are, in the folder and in the window; what OwnStudio does for you |
| `grilling` | A vague request, or the start of an AI takeover: questions until the goal is measurable |

Commit your own work only when the user agrees, with a clear message; never rewrite history, force-push or
delete branches.
