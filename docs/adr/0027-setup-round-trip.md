# Canvas and code round-trip on save, through recognised calls in one setup function

The board's settings made on the canvas (legs, mode, switching frequency, dead time, control period, calibration) are written into one marked setup function in `main.cpp`, and changes the user makes to that function flow back to the canvas. Synchronisation happens on save. Only a known list of OwnTech SDK calls inside that function is recognised; a canvas edit rewrites only the recognised call it concerns, and anything else in the function is shown on the canvas as "custom code" and never touched.

The same rule governs the test sequence editor (ADR 0029): it reads back its own generated calls, and hand-written Python appears as a "custom step".

## Considered options

- **Generated setup file with a "take over" switch**: robust, but the canvas goes dead as soon as the student edits code, which Luiz rejected.
- **Free parsing of `main.cpp`**: fragile; arbitrary C++ (computed values, conditions, macros) cannot be rewritten safely.
- **Recognised calls in one function, on save**: chosen; both directions work, and the boundary is visible.

## Consequences

- The recognised call list is versioned with the board definition and grows with the SDK.
- Recognised setup values also feed the simulation (ADR 0028), so the simulator sees the frequency, dead time and control period the board will use.

## Amendment (2026-12-01, round 32)

- **The function is `setup_routine()`,** without a marker (Q251): all 38 OwnTech examples have it. A `main.cpp` without it shows "custom setup" and the board's settings are read-only on the canvas.
- **Unsaved edits** (Q254): a canvas edit is made in the open editor, as an edit that can be undone. The file is saved only if it had no unsaved changes; otherwise the canvas says "not saved in main.cpp yet". A change on disk (an agent, a restore) updates the canvas as a save does.
- **Calibration is no longer a synchronised setting** (Q266): it belongs to the physical board, not to the code. It is kept on the board and set by a procedure (slice 3).
- **A setting that is not in the code** (Q268): the first canvas edit adds one call after `initBuck`/`initBoost`, which resets the setting to the devicetree default. Typing the default back keeps the call; undo, or "Use the board's default" in the Inspector, removes it. OwnStudio never removes a call because of a value.
- **The recognised calls** (Q252): `initBuck`, `initBoost`, `setFrequency` (also through `spin.pwm`, with `initFixedFrequency`), `setDeadTime`, `setPhaseShift`, `connectCapacitor`/`disconnectCapacitor`, `setSlopeCompensation`, `enableDefaultTwistSensors` and `createCritical`'s period. A named variable is followed one step to its number. The firmware scope is not synchronised (Q267).
- **Reading the code** (Q278): tree-sitter's C++ grammar finds the calls, so comments, line breaks and unfinished code do not mislead it. Text patterns were rejected because this code rewrites the student's file; clangd because it needs the build's flags and is not made to rewrite.
