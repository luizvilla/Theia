# Wiring diagrams of the Twist

TWIST's own draw.io drawings, from `docs/images/` in
[owntech-foundation/TWIST](https://github.com/owntech-foundation/TWIST) (commit `fa9e1eb`), under the
CERN-OHL-S-2.0 licence of that repository.

| File here | TWIST's file | Chosen when the canvas has |
|---|---|---|
| `buck_single_leg.drawio` | `wiring_diagram_buck_single_leg.drawio` | a load on LOW1 or on LOW2 |
| `buck_shared_load.drawio` | `wiring_diagram_buck.drawio` | one load on LOW1 and LOW2 |
| `buck_independent.drawio` | `wiring_diagram_buck_independent.drawio` | a load on each leg |

The drawing is unchanged. `tools/wiring/add_placeholders.py` adds OwnStudio's labels as draw.io placeholders
(`%supply%`, `%limit%`, `%load%`, `%load1%`, `%load2%`), whose values sit on the root cell; OwnStudio fills them from
the canvas (`app/packages/ownstudio-core/src/common/wiring.ts`). It also switches math off: the drawings use none,
and draw.io's math needs the network. The labels are meant to go back to TWIST in a pull request once seen (Q271).
