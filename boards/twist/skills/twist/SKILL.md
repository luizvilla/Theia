---
name: twist
description: Facts about the Twist power board in this setup (ports HIGH, LOW1, LOW2, legs, sensors, ratings, wiring, safety). Use when a question or a change depends on the hardware, its limits or how it is wired.
---

# The Twist

A Twist is a two-leg power converter driven by a Spin board. OwnStudio's setup files say how this one is wired.

Where to read the facts, rather than guess them:

| What | Where |
|---|---|
| Pins, legs, frequencies, dead times, sensors, gains, thresholds | `zephyr/boards/shields/twist/twist_v<version>.overlay` and `sensors.dtsi`; the version is `board_shield_version` in `platformio.ini` |
| The bench as drawn: source, load, their values | `ownstudio/setup.yaml` (`canvas`) |
| Inductance and capacitance per leg | 33 µH and 14.1 µF on the Twist 1.4.2 (`hardware` of OwnStudio's board description) |
| The board's datasheet | https://docs.owntech.org/latest/twist/1.4.1/getting_started/ |

## Ports

- **HIGH**: the high-voltage side. A DC source goes here. Measured by `V_HIGH` and `I_HIGH`.
- **LOW1**: leg 1's low side. A load goes here. Measured by `V1_LOW` and `I1_LOW`.
- **LOW2**: leg 2's low side. Measured by `V2_LOW` and `I2_LOW`.

In buck mode power flows from HIGH to LOW; in boost, from LOW to HIGH.

## Ratings and safety

- The ratings come from the thresholds of the sensors that measure each port, in the overlay. Read them there.
- OwnStudio's teaching profile caps HIGH at **60 V**: indicative, not a certification.
- The power side and the control side are isolated. Never connect their grounds.
- The **safety envelope** of `ownstudio/setup.yaml` bounds every run: firmware trips, instrument limits, simulator checks. Never widen it; ask the person.

## Wiring

OwnStudio draws the wiring from the canvas (Lab › Wiring diagram). If a change needs another wire, a load on another port or another source, say so: the person rewires the bench, then the canvas.
