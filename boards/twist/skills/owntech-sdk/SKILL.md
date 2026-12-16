---
name: owntech-sdk
description: The OwnTech firmware calls of this setup (setup_routine, power, sensors, tasks, what OwnStudio reads). Use when writing or changing src/main.cpp, or when a build fails on an OwnTech call.
---

# OwnTech SDK: the calls a setup's firmware makes

The API's source of truth is **this setup's own Core checkout**, not this file:

- public headers: `zephyr/modules/owntech_*/zephyr/public_api/*.h` and `zephyr/modules/owntech_*/zephyr/src/*.h`;
- guides in `docs/`: `powerAPI.md`, `shield_sensors.md`, `task_introduction.md`, `spin_pwm.md`, `safety_introduction.md`.

Before using a call you have not seen in `src/main.cpp`, find it in a header. Never invent a call.

## The shape of `src/main.cpp`

```cpp
#include "SpinAPI.h"
#include "ShieldAPI.h"
#include "TaskAPI.h"

void setup_routine()
{
    shield.power.initBuck(ALL);               // or initBoost(ALL); one leg: LEG1, LEG2
    shield.sensors.enableDefaultTwistSensors();
    uint32_t app = task.createBackground(loop_application_task);
    task.createCritical(loop_critical_task, 100);   // period in µs
    task.startBackground(app);
    task.startCritical();
}
```

- `setup_routine()` runs once. OwnStudio reads it to fill the Inspector: keep each setting on its own line.
- `loop_critical_task()` runs every period, on a timer. Nothing blocking in it: no prints, no waits, no allocation.
- `loop_application_task()` runs in the background; it may wait with `task.suspendBackgroundMs(ms)`.

## Power

- `shield.power.setDutyCycle(leg, duty)`: duty between 0 and 1; the Core clamps it to its limits.
- `shield.power.start(leg)` and `shield.power.stop(leg)`: the PWM on or off.
- `shield.power.connectCapacitor(leg)`: the LOW-side capacitor, as the Twist's mode table asks in buck.
- Frequency, dead time and phase shift have their own `set…` calls in `Power.h`. Read them there.

The converter is switched on by the person through OwnStudio, never by you: see `AGENTS.md`.

## Sensors

- `shield.sensors.getLatestValue(V1_LOW)` returns the last value in volts or amps, or `NO_VALUE` when none is new. Always test for `NO_VALUE`.
- Names: `V1_LOW`, `V2_LOW`, `V_HIGH`, `I1_LOW`, `I2_LOW`, `I_HIGH`, and the temperatures.
- Gains and offsets come from the board, and the calibration belongs to the board: do not hard-code a correction.

## What OwnStudio reads

OwnStudio reads the firmware through its data link: ThingSet data objects, or the serial text the communication task prints.
Keep the format the setup already uses. A new value to watch is a new data object or a new printed column, with its unit.
A value the person writes (a reference, a gain) must be checked against its limits where the firmware uses it.

## Before you hand back

- Build: `pio run` (environment `USB`). Fix every warning that your change caused.
- Keep the control law in `src/control.cpp`, where the simulator compiles it too.
