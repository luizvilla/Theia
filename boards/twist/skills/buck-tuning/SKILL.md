---
name: buck-tuning
description: Tune the buck's voltage loop (kp, Ti) and its output filter with the setup's Design sheets, then check the result on the simulator. Use when the person wants a faster or calmer step, less overshoot, less ripple, or asks why the output rings.
---

# Tuning the buck

The gains live in `src/control.cpp`:

```cpp
static const float kp = 0.000215F;   // the example's values
static const float Ti = 7.5175e-5F;
```

`control_step()` feeds them to control_library's `Pid` (`PidParams(Ts, kp, Ti, Td, N, lower, upper)`); the output is the duty, clamped between the bounds.

## The loop: measure, change, check

1. **Read the plant.** L and C come from `ownstudio/setup.yaml` (the canvas; the Twist's own are 33 µH and 14.1 µF), the load from the resistor on LOW1, the input from the source on HIGH.
2. **Predict.** Run the Design sheet:

   ```sh
   ownstudio-python ownstudio/design/control_loop.py --kp 0.0003 --ti 7e-5
   ```

   It prints the crossover, the phase and gain margins and the predicted step. Aim for a phase margin of 45° or more and a crossover below a tenth of the control rate (the control task runs every 100 µs).
3. **Apply.** `--apply` writes only the two numbers in `src/control.cpp`. Change nothing else in the file for a gain change.
4. **Check on the simulator.** `ownstudio-simulate` runs the default capture (a 10 → 12 V reference step) on the same `control.cpp`. Compare the overshoot and settling time with the prediction.
5. **Say what changed**, in numbers: old and new gains, margins, overshoot, settling time.

## Rules of thumb

- Higher `kp`: faster, less phase margin. Lower `Ti`: more integral action, more overshoot.
- A margin under 30°, or a step that rings more than three times, is not done.
- The ripple belongs to the output filter: `ownstudio-python ownstudio/design/output_filter.py` prints it for the canvas's L and C. A different L or C is a what-if on the canvas; the person decides.
- The sheet ignores aliasing: above a tenth of the control rate, trust the simulator, not the sheet.

The board run that confirms the tuning is the person's: they start it from the Lab.
