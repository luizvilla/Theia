# Draft report for Pulsim 2.1.0: gate edges near a grid point are moved to it, and simulate() cannot change that

Status: draft for Luiz (#53). Not posted anywhere.

## What happens

`simulate(engine="pwl", discontinuity_restart=True, enable_substep_state_correction=True)` splits a fixed
step at each gate edge that the switch function gives with `next_edge_after(t)`.
An edge closer than `split_snap * dt` to a grid point is taken at the grid point.
The default is `split_snap = 0.01`.

`split_snap` exists only on the kernel's `SimulationOptions`.
`simulate()` builds a `RunOptions`, which has no `split_snap` field, so a user of `simulate()`
(and so every circuit with a C block) cannot change it.

## Why it matters

At `dt = 100 ns` the snap window is ±1 ns around each grid point.
For a 200 kHz PWM (5 µs period) a duty edge moves in steps of 2 % of duty (one grid step),
and inside each step there is a dead band of ±0.02 % of duty where the duty has no effect.
The Twist's HRTIM resolves 184 ps (0.004 % of duty).

A closed loop that settles with its duty in a dead band stops moving its output:
in OwnStudio's buck load step, the PI's duty creeps from 0.31989 to 0.31993 in the last 1 ms
before the step, and LOW1's mean does not move at all (it is the output of D = 0.32).

## Reproduction (open loop, 30 V in, 12 Ω, dt = 100 ns, 3 ms, mean of the last 1 ms)

| D | Pulsim 2.1.0 (split_snap 0.01) | 2.0.0 fork with exact edges |
|---|---|---|
| 0.3196 | 8.98299 V | 8.98299 V |
| 0.3198 | 8.98898 V | 8.98898 V |
| 0.3199 | 8.99498 V | 8.99048 V |
| 0.31995 | 8.99498 V | 8.99123 V |
| 0.32 | 8.99498 V | 8.99498 V |
| 0.32005 | 8.99498 V | 8.99648 V |
| 0.3201 | 8.99498 V | 8.99798 V |
| 0.3202 | 8.99498 V | 9.00097 V |
| 0.3204 | 9.00697 V | 9.00697 V |

D = 0.32 puts the duty edge on the grid (1.6 µs). From D = 0.3199 to 0.3202 the edge is within 1 ns of it.

## What we would ask

A `split_snap` keyword on `simulate()` (or in `SolverOptions`), or a default tied to the floating-point
rounding of `t` (for example 1e-9 of `dt`) rather than to 1 % of `dt`.

## What OwnStudio does meanwhile

Nothing: the dead band is 2 % of the duty range, the step-4 comparison and the duty-slope test pass with it.
OwnStudio's own guard (`EDGE_GUARD_S = 1 ps` in `simulation.py`) handles only the rounding of edges on the grid.
