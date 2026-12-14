---
status: accepted, to be built with W15 (#117) and W16 (#118)
date: 2026-12-14
---

# One experiment checklist: the same seven buttons for every procedure, and what each checks comes from the canvas and the procedure's needs

Luiz's W15 review (docs/design/review-luiz-2026-12-14_shorter.md) asked for a checklist of buttons, as few words as possible, with the details on hover.
Today's rows are the buck example's: HIGH, LOW1, Load. A boost setup, a battery, two loads or a calibration's meter do not fit them.

## Decision

**The same seven buttons, in this order, for every procedure:**
Board · Firmware · Sources · Loads · Safety · Instruments · Procedure.

- Each button is one or two words, as wide as Run on the board.
  It is green when everything it checks passes, and grey when one item does not.
- Its hover lists each item by port, and names the one that fails.
- A button with nothing to check for this procedure stays green; its hover says "none needed".
- Safety covers every measurement inside its limits, and no fault latched.
  It opens the safety gallery (W16, frames 58–60).
  It replaces an Outputs row: the outputs are controlled by the experiment; their limits are Safety's.
- The layout never changes, so Run and Wiring diagram never move, and students learn one checklist.

**What each button checks comes from two descriptors:**

- **The setup's canvas** says what is there: the board and its firmware, each source and each load with its port and values.
- **The procedure's descriptor** says what the experiment needs.
  It is the `PROCEDURE` block a procedure already has (`title`, `targets`, `power_on`, `twin` in capture.py and calibration.py).
  It gains a `needs` part, for example:

  ```python
  "needs": {
      "sources": [{"port": "HIGH", "volts": [20, 30]}],
      "loads": [{"port": "LOW1", "kind": "resistor"}],
      "instruments": [{"kind": "voltmeter", "across": "LOW1"}],
  }
  ```

  A sequence (W4's blocks) gets its descriptor from its blocks: a capture or a check block adds what it needs.

The checklist matches the two descriptors: each need lands in its button.
New hardware lands in an existing button: a battery is a source, an oscilloscope is an instrument, an electronic load is a load.

## Considered options

- **Buttons per procedure (B):** a capture shows six, a calibration seven, a future one eight.
  The checklist would change shape between experiments, and each new kind of need would add a button.
- **Rows written for the buck example (today):** HIGH, LOW1 and Load fit one setup only.

## Consequences

- Frames 35–39 (W15) and 58–60 (W16) draw the seven buttons; a capture's Instruments is green, "none needed".
- The procedures' `PROCEDURE` blocks gain `needs`; the checklist reads them instead of fixed rows.
- The power dialog and the run's refusals keep their own words; the checklist only says green or grey, and why on hover.
