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
Timing check.

## Timing check: does the critical task fit its budget?

`ownstudio-timing` runs the person's Board › Timing check: it builds a TIMING
image of the code as it is, flashes it with the PWM outputs inhibited (no
power is needed, and none is switched on), measures each state of the
critical task, reads the report, then puts the person's firmware back. It
takes about two minutes and leaves a timing dot on the timeline.

1. Run `ownstudio-timing` once before changing anything: that is the baseline.
2. Read the verdict lines, not the cycles: `.a` every state reached, `.b-<STATE>`
   the worst tick within the budget (80 % of the control period), `.c` no lost
   period, `.d` no section slower than in the last run by more than 10 %.
   The slowest sections are named; mark more with
   `{ OWN_TIMING("name"); … }` around a block of `loop_critical_task()`.
3. Change one thing at a time (for example `double` to `float`: the Spin's
   Cortex-M4F computes `float` in hardware and `double` in software), and
   keep what the code computes the same.
4. Run `ownstudio-timing` again: it prints the step of each state from the run
   before. Keep the change if it helped; check with `ownstudio-simulate` that
   the behaviour did not change.
5. Tell the person the verdict lines and the step, quote them as printed, and
   give the report's path (`ownstudio/reports/timing/…/report.html`).

If it says the board holds the TIMING image, ask the person to click "Put my
firmware back". Never run a check while the person is running the board.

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
