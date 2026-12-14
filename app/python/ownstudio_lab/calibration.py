# SPDX-License-Identifier: LGPL-2.1
"""Calibrate sensors (slice 3a, W6, frames 35-39, Q266, Q291).

A calibration belongs to the board: Core stores it in the board's memory (NVS) and applies it
at boot. The board publishes it in its `Sensors` group, one sub-group per devicetree sensor
under its sensor-name (W9's interface, decision log note on Q296):

    Sensors/V1_LOW  {"rGain", "rOffset"}                 the calibration in use
                    {"rDefaultGain", "rDefaultOffset"}   the devicetree's (the sanity reference)
                    {"rOrigin", "rDate", "rStatus"}      devicetree | factory | user; ISO date; status
                    {"wGain", "wOffset", "wDate"}        what the board's memory holds; written, then
    !Sensors/V1_LOW/xStore                               stores them (refused while the converter switches)
    !Sensors/V1_LOW/xForget                              erases the stored one: the devicetree's from the restart
    !Device/xReset                                       restarts the board: a stored calibration is used from then on

These item names are OwnStudio's proposal to W9's Core pull request (#95), and the fake board
answers with them; the bench session checks them on a Twist.

The procedure, in two runs on the board, each asked with the power dialog (ADR 0010):

    phase=points    three points with the control loop off (the duty set directly); the person types
                    the meter's value, the board's reading is taken at the same moment; the power goes
                    off; the correction is computed and refused when a point falls off the line by more
                    than 0.05 V or the new gain or offset is more than 25 % from the devicetree's
                    (Core2 #44: the Safety API would refuse to arm)
    phase=witness   after the store and a restart: one point not used for the fit, which must agree
                    with the meter within 0.05 V

Between the two runs OwnStudio stores the correction with the power off, reads it back, restarts
the board and reads it again (the bridge's sensor_store and board_restart).
"""
from __future__ import annotations

import json
import math
import pathlib
import time

import yaml

PROCEDURE = {
    "title": "Calibrate sensors",
    "targets": ["board"],
    "tests": [],
    "level": "L1",
    # The duty set directly, the control loop off (frame 36): the board's own error cannot correct itself.
    "power_on": {"group": "Converter", "name": "Mode", "value": 2},
    # ADR 0039: what the experiment needs, read by the Lab's checklist. "{port}" is the chosen sensor's port, and
    # "{meter}" its meter (a voltmeter across it, an ammeter in series): needs_for(sensor) fills them in.
    "needs": {
        "sources": [{"port": "HIGH"}],
        "loads": [{"port": "{port}", "kind": "resistor"}],
        "instruments": [{"kind": "{meter}", "port": "{port}"}],
    },
}

OPEN_LOOP = 2               # Converter/Mode: 0 off, 1 the control loop, 2 the duty set directly (wDuty)
LINE_TOLERANCE_V = 0.05     # the least tolerance: a point off the fitted line, or a witness point from the meter
TOLERANCE_COUNTS = 2        # W10's bench: the tolerance is 2 ADC counts of the sensor (V_LOW1: 0.045 V per count)
MIN_SPAN_COUNTS = 100       # points closer than this (V_LOW: about 4.5 V) cannot fix a gain: only the offset is corrected
DEVICETREE_LIMIT = 0.25     # Core2 #44: more than 25 % from the devicetree's (or of the other sign) is refused
TYPED_LIMIT = 0.20          # frame 37: a typed value this far from the board's is questioned
STEADY_S = 2.0              # steady: over the last 2 s, the first second's average and the second's
STEADY_V = 0.02             # differ by 0.02 V at most (W10's bench: a real reading moves by hundredths each read)
STEADY_TIMEOUT_S = 20.0
READ_PERIOD_S = 0.1
ASSUMED_LOAD_W = 5.0        # a resistor on the canvas has no rating: a bench resistor's usual 5 W, said so

# The sensors a person can calibrate in this round: the voltages on LOW, which the converter itself sets.
# The others need the source changed (V_HIGH) or an ammeter in series (currents): listed, not yet offered.
SENSORS = {
    "V1_LOW": {"label": "V_LOW1", "object": "Measurements/rV1Low_V", "port": "LOW1", "kind": "voltage",
               "meter": "a voltmeter across LOW1", "offered": True},
    "V2_LOW": {"label": "V_LOW2", "object": "Measurements/rV2Low_V", "port": "LOW2", "kind": "voltage",
               "meter": "a voltmeter across LOW2", "offered": True},
    "I1_LOW": {"label": "I_LOW1", "object": "Measurements/rI1Low_A", "port": "LOW1", "kind": "current",
               "meter": "an ammeter in series with the load on LOW1", "offered": False},
    "I2_LOW": {"label": "I_LOW2", "object": "Measurements/rI2Low_A", "port": "LOW2", "kind": "current",
               "meter": "an ammeter in series with the load on LOW2", "offered": False},
    "V_HIGH": {"label": "V_HIGH", "object": "Measurements/rVHigh_V", "port": "HIGH", "kind": "voltage",
               "meter": "a voltmeter across HIGH", "offered": False},
    "I_HIGH": {"label": "I_HIGH", "object": "Measurements/rIHigh_A", "port": "HIGH", "kind": "current",
               "meter": "an ammeter in series with the source", "offered": False},
}
NOT_OFFERED = {"current": "an ammeter and the load's current set: a later round",
               "voltage": "the source set to each value, not the converter: a later round"}


class CalibrationError(ValueError):
    pass


def needs_for(sensor: str) -> dict:
    """PROCEDURE["needs"] for one sensor: its port and its meter in place of "{port}" and "{meter}" (ADR 0039)."""
    meta = SENSORS[sensor]
    meter = "voltmeter" if meta["kind"] == "voltage" else "ammeter"
    fill = lambda value: value.replace("{port}", meta["port"]).replace("{meter}", meter) if isinstance(value, str) else value
    return {kind: [{key: fill(value) for key, value in need.items()} for need in needs]
            for kind, needs in PROCEDURE["needs"].items()}


# The plan: what each sensor needs, from the canvas ------------------------------------------------

def _canvas(mission: pathlib.Path) -> dict:
    setup = yaml.safe_load((pathlib.Path(mission) / "ownstudio" / "setup.yaml").read_text()) or {}
    return setup.get("canvas") or {}


def _across(canvas: dict, port: str):
    """The node wired to the board's port, if any."""
    nodes = {n.get("id"): n for n in canvas.get("nodes") or []}
    board = next((n for n in nodes.values() if n.get("part") == "twist"), None)
    if board is None:
        return None
    for wire in canvas.get("wires") or []:
        ends = (wire.get("from") or {}, wire.get("to") or {})
        for here, other in (ends, ends[::-1]):
            if here.get("node") == board.get("id") and here.get("port") == port:
                return nodes.get(other.get("node"))
    return None


def _round(value, step=0.5):
    return round(value / step) * step


def points_for(canvas: dict, port: str) -> dict:
    """Three points and a witness point for a voltage sensor on LOW, or the reason there are none.

    The highest voltage is the lower of 80 % of HIGH and what the load takes at its rating (a resistor
    without one: 5 W assumed), rounded down to a volt; the points are its quarters (frame 35: 33 Ω,
    3, 6 and 9 V, never 12 V); the witness point lies between the last two (7.5 V)."""
    source, load = _across(canvas, "HIGH"), _across(canvas, port)
    high = ((source or {}).get("values") or {}).get("voltage") if (source or {}).get("part") == "dc-source" else None
    if not high:
        return {"reason": "the canvas has no DC source on HIGH: draw the bench first"}
    if (load or {}).get("part") != "resistor":
        return {"reason": f"the canvas has no resistor on {port}: the points come from its value"}
    ohm = (load.get("values") or {}).get("ohm") or 33
    watt = (load.get("values") or {}).get("watt")
    rating = float(watt) if watt else ASSUMED_LOAD_W
    top = math.floor(min(0.8 * float(high), math.sqrt(rating * float(ohm))))
    if top < 2:
        return {"reason": f"{ohm:g} Ω takes too little power for three points"}
    points = [_round(top * k / 4) for k in (1, 2, 3)]
    return {"points": points, "witness": _round((points[1] + points[2]) / 2, 0.5),
            "high_V": float(high), "load_ohm": float(ohm), "load_W": rating,
            "load": f"{ohm:g} Ω on {port}, {max(points) ** 2 / float(ohm):.1f} W at most"
                    + ("" if watt else f" (a {ASSUMED_LOAD_W:g} W resistor assumed: the canvas does not say)")}


def plan(mission: pathlib.Path, sensors: dict | None = None) -> dict:
    """Frame 35: every sensor the board publishes, what it needs, its points; and what the board says of it."""
    canvas = _canvas(mission)
    rows = []
    for name, meta in SENSORS.items():
        row = {"sensor": name, **{k: meta[k] for k in ("label", "object", "port", "kind", "meter")}, "needs": needs_for(name)}
        if meta["offered"]:
            row.update(points_for(canvas, meta["port"]))
        else:
            row["reason"] = NOT_OFFERED[meta["kind"]]
        if sensors and name in sensors:
            row["board"] = sensors[name]
        rows.append(row)
    return {"sensors": rows}


# The correction ------------------------------------------------------------------------------------

def tolerance_V(gain: float) -> float:
    """How far a point may fall off the line, or a witness point from the meter: 2 ADC counts of the sensor, at least
    0.05 V (W10's bench session: 0.05 V was one count of V_LOW1, so noise alone failed it)."""
    return max(LINE_TOLERANCE_V, TOLERANCE_COUNTS * abs(gain))


def fit(points, gain, offset) -> dict:
    """Least squares over (meter, board) pairs read with the calibration (gain, offset) in use.

    The board's raw value is (board - offset) / gain; the new calibration maps it onto the meter.
    Three points for two numbers: the residuals show whether the sensor is straight (frame 38).
    Points spanning fewer than MIN_SPAN_COUNTS counts cannot fix a gain (W10's bench session: a 50-count
    span moved the gain by 5 % between runs): the gain in use is kept and only the offset corrected."""
    if len(points) < 2:
        raise CalibrationError("at least two points")
    raws = [(p["board"] - offset) / gain for p in points]
    meters = [p["meter"] for p in points]
    n = len(points)
    mean_r, mean_m = sum(raws) / n, sum(meters) / n
    spread = sum((r - mean_r) ** 2 for r in raws)
    if spread == 0:
        raise CalibrationError("the points are all the same: no line through them")
    span = max(raws) - min(raws)
    offset_only = span < MIN_SPAN_COUNTS
    if offset_only:
        new_gain = gain
        new_offset = sum(m - gain * r for r, m in zip(raws, meters)) / n
    else:
        new_gain = sum((r - mean_r) * (m - mean_m) for r, m in zip(raws, meters)) / spread
        new_offset = mean_m - new_gain * mean_r
    after = [new_gain * r + new_offset for r in raws]
    residuals = [a - m for a, m in zip(after, meters)]
    return {"gain": new_gain, "offset": new_offset, "after": after, "residuals": residuals,
            "worst_V": max(abs(r) for r in residuals), "span_counts": span, "offset_only": offset_only,
            "tolerance_V": tolerance_V(gain)}


def refusal(correction: dict, default_gain: float, default_offset: float) -> str | None:
    """Why this correction must not be stored, or None (frame 38, Core2 #44)."""
    tolerance = correction.get("tolerance_V", LINE_TOLERANCE_V)
    if correction["worst_V"] > tolerance:
        return (f"a point falls {correction['worst_V']:.2f} V off the line (more than {tolerance:.2f} V): "
                "check the meter's range and its probes, then calibrate again")
    for what, new, default in (("gain", correction["gain"], default_gain), ("offset", correction["offset"], default_offset)):
        if not default:
            continue
        if (new > 0) != (default > 0) or abs(new / default - 1) > DEVICETREE_LIMIT:
            return (f"the new {what} {new:.4g} is more than {DEVICETREE_LIMIT * 100:.0f} % from the devicetree's {default:.4g}: "
                    "the board's protection would refuse to arm with it (Core2 #44). Nothing stored")
    return None


def questioned(meter: float, board: float) -> bool:
    """Frame 37: a typed value far from the board's (more than 20 %): a wrong range or probe is more likely."""
    return abs(meter - board) > TYPED_LIMIT * max(abs(board), 0.5)


def witness_ok(meter: float, board: float, tolerance: float = LINE_TOLERANCE_V) -> bool:
    return abs(meter - board) <= tolerance


# The runs ------------------------------------------------------------------------------------------

def _emit(ctx, message):
    emit = getattr(ctx.io, "emit", None)
    if emit is not None:
        emit({"event": "calibration", **message})


def _read(target, ctx, path):
    """The sensor's value; the live bar's values (--watch) read in the same groups and sent with it, so the live
    bar keeps reading while the run holds the link, the sensor outlined (frame 34)."""
    paths = list(dict.fromkeys([path, *getattr(ctx, "watch", [])]))
    groups, values, missing, failed = {}, {}, [], 0
    for p in paths:
        groups.setdefault(p.partition("/")[0], []).append(p)
    for group, members in groups.items():
        try:
            read = target.get(group)
        except Exception:  # noqa: BLE001 - a live value that fails is skipped and counted (W1); the sensor's is not
            if group == path.partition("/")[0]:
                raise
            failed += 1
            continue
        for p in members:
            name = p.partition("/")[2]
            if name in read:
                values[p] = read[name]
            else:
                missing.append(p)
    emit = getattr(ctx.io, "emit", None)
    if emit is not None:
        emit({"event": "values", "t": time.time(), "values": values, "failed": failed, "missing": missing})
    return float(values[path])


def _steady(target, path, ctx, point):
    """Wait until the value's average stops moving: over the last 2 s, the first second's average and the
    second's differ by 0.02 V at most. Gives the 2 s average, the board's reading, as a meter averages too.
    (Frame 37 asked for 2 s within 0.01 V; a real sensor's noise never allows it: W10's bench session.)"""
    window, start = [], target.now()
    drift = None
    while True:
        value = _read(target, ctx, path)
        now = target.now()
        window = [(t, v) for t, v in window if now - t <= STEADY_S] + [(now, value)]
        if now - window[0][0] >= STEADY_S - READ_PERIOD_S / 2:
            middle = window[0][0] + (now - window[0][0]) / 2
            first = [v for t, v in window if t < middle]
            second = [v for t, v in window if t >= middle]
            drift = abs(sum(second) / len(second) - sum(first) / len(first))
            if drift <= STEADY_V:
                return round(sum(v for _, v in window) / len(window), 4)
        if now - start > STEADY_TIMEOUT_S:
            moved = f": its average still moved {drift:.2f} V in a second" if drift is not None else ""
            raise CalibrationError(f"point {point}: the value did not settle within {STEADY_TIMEOUT_S:.0f} s{moved}")
        target.wait(READ_PERIOD_S)


def _duty(volts, high):
    return round(min(max(volts / high, 0.0), 0.9), 3)


# W6 at the bench (2026-12-14): duty 0.5 set at once on an empty capacitor tripped Core's 7 A comparator.
RAMP_STEP = 0.02            # the duty moves by this much at most ...
RAMP_PERIOD_S = 0.05        # ... every 50 ms: 0 to 0.5 in 1.25 s
REACHED_FRACTION = 0.5      # below half the voltage asked, the converter did not switch


def _ramp(target, duty):
    """The duty brought to its value in small steps, from the one the board has (0 when not in open loop)."""
    conv = target.get("Converter")
    now = float(conv.get("wDuty", 0.0)) if int(conv.get("Mode", 0)) == OPEN_LOOP else None
    if now is None:
        now = 0.0
        target.update("Converter", {"wDuty": 0.0, "Mode": OPEN_LOOP})
    while abs(duty - now) > 1e-9:
        now = duty if abs(duty - now) <= RAMP_STEP else now + (RAMP_STEP if duty > now else -RAMP_STEP)
        target.wait(RAMP_PERIOD_S)
        target.update("Converter", {"wDuty": round(now, 4)})


def _measure(target, ctx, path, port, volts, high, index, count):
    """One point: the duty ramped, steady, the meter typed (questioned when far from the board's)."""
    duty = _duty(volts, high)
    _emit(ctx, {"stage": "settling", "point": index, "of": count, "duty": duty, "volts": volts})
    _ramp(target, duty)
    board = _steady(target, path, ctx, index)
    if volts >= 2.0 and board < REACHED_FRACTION * volts:
        raise CalibrationError(
            f"Point {index}: the board reads {board:.2f} V for about {volts:g} V.\n"
            "The converter did not switch.\n"
            "A safety fault may be latched: switch the supply off and unplug the board's USB, then start again.")
    _emit(ctx, {"stage": "asking", "point": index, "of": count, "duty": duty, "volts": volts, "board": board})
    while True:
        meter = ctx.ask_number(f"Point {index} of {count} · about {volts:g} V: what does your meter show across "
                               f"{port}?")
        if not questioned(meter, board) or ctx.confirm(
                f"You typed {meter:g} V; the board reads {board:.2f} V. That is far: a wrong range or probe is more "
                "likely than a sensor that bad. Keep it?"):
            return {"volts": volts, "duty": duty, "meter": meter, "board": board}


def run(target, ctx):
    sensor = str(ctx.options.get("sensor", "V1_LOW"))
    meta = SENSORS.get(sensor)
    if not meta or not meta["offered"]:
        raise CalibrationError(f"{sensor} cannot be calibrated in this round")
    phase = str(ctx.options.get("phase", "points"))
    info = target.get(f"Sensors/{sensor}")
    gain, offset = float(info["rGain"]), float(info["rOffset"])
    planned = points_for(_canvas(ctx.mission), meta["port"])
    if "reason" in planned:
        raise CalibrationError(planned["reason"])
    high = planned["high_V"]
    path, label = meta["object"], meta["label"]
    conditions = {"v_high_V": high, "load_ohm": planned["load_ohm"]}
    if phase == "points":
        volts = planned["points"]
    elif phase == "witness":
        volts = [float(ctx.options.get("witness", planned["witness"]))]
    else:
        raise CalibrationError(f"unknown phase {phase!r}: points or witness")
    measured = []
    try:
        for index, v in enumerate(volts, 1):
            measured.append(_measure(target, ctx, path, meta["port"], v, high, index, len(volts)))
    finally:
        target.update("Converter", {"Mode": 0})      # the power off on its own after the last point (frame 38)
        _emit(ctx, {"stage": "off"})
    if phase == "points":
        correction = fit(measured, gain, offset)
        refused = refusal(correction, float(info["rDefaultGain"]), float(info["rDefaultOffset"]))
        result = {"stage": "correction", "sensor": sensor, "points": measured, "before": {"gain": gain, "offset": offset},
                  "gain": correction["gain"], "offset": correction["offset"], "after": correction["after"],
                  "worst_V": correction["worst_V"], "refused": refused, "tolerance_V": correction["tolerance_V"],
                  "span_counts": round(correction["span_counts"], 1), "offset_only": correction["offset_only"]}
        cases = [{"id": f"CAL.point{i + 1}", "title": f"Point {i + 1}: {p['meter']:g} V on the meter, {p['board']:.3f} V "
                  "on the board, off the corrected line by", "measured": round(correction["residuals"][i], 4), "unit": "V",
                  "criterion": f"within {correction['tolerance_V']:.2f} V",
                  "passed": abs(correction["residuals"][i]) <= correction["tolerance_V"]}
                 for i, p in enumerate(measured)]
        cases.append({"id": "CAL.devicetree", "title": "The correction within 25 % of the devicetree's (Core2 #44)",
                      "measured": f"gain {correction['gain']:.5g}, offset {correction['offset']:.5g}",
                      "criterion": refused or "gain and offset within 25 %", "passed": refused is None})
        name = f"calibration-{sensor}"
    else:
        p = measured[0]
        tolerance = tolerance_V(gain)
        ok = witness_ok(p["meter"], p["board"], tolerance)
        result = {"stage": "witness", "sensor": sensor, "point": p, "ok": ok, "difference_V": p["board"] - p["meter"],
                  "tolerance_V": tolerance}
        cases = [{"id": "CAL.witness", "title": f"Witness point {p['volts']:g} V: the board minus your meter",
                  "measured": round(p["board"] - p["meter"], 4), "unit": "V", "criterion": f"within {tolerance:.2f} V",
                  "passed": ok}]
        name = f"calibration-{sensor}-witness"
    # the record keeps the points and both calibrations, so old values can be put back (frame 38)
    ctx.record(name, f"Calibrate sensors · {label} ({phase})", "L1", cases, conditions=conditions,
               files={"calibration.json": json.dumps({k: v for k, v in result.items() if k != "stage"}, indent=1) + "\n"})
    _emit(ctx, result)
