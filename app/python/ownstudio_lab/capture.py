# SPDX-License-Identifier: LGPL-2.1
"""The default capture shipped by a board description.

Examples do not need their own procedure: ``ownstudio/setup.yaml`` names the
board, and ``boards/<board>/board.yaml`` supplies the channels, reference step
and window. The procedure is deliberately a regular procedure module so the
same runner, power guard and record path are used as for authored procedures.
"""
from __future__ import annotations

import csv
import io
import os
import pathlib
import re

import numpy as np
import yaml

from ownstudio_lab import what_if


PROCEDURE = {
    "title": "Capture: reference step",
    "targets": ["board", "simulator"],
    "tests": [],
    "level": "L1",
    "power_on": {"group": "Converter", "name": "Mode", "value": 1},
    "twin": {"v_in": "v_high_V", "load_ohm": "load_ohm", "inductance_H": "inductance_H", "capacitance_F": "capacitance_F"},
    # ADR 0039: what the experiment needs, read by the Lab's checklist (Sources, Loads, Instruments): the canvas's
    # source on HIGH, measured within 10 % of its value, and a load on LOW1 or LOW2 (a list: one of them); no instrument.
    "needs": {
        "sources": [{"port": "HIGH"}],
        "loads": [{"port": ["LOW1", "LOW2"]}],
        "instruments": [],
    },
}


class CaptureError(ValueError):
    pass


NEED_KINDS = ("sources", "loads", "instruments")


def needs_of(meta: dict | None) -> dict:
    """A procedure's needs (ADR 0039), each kind a list; a procedure that says none needs what the capture needs
    (its source on HIGH and a load), as every board procedure did before the descriptor."""
    needs = (meta or {}).get("needs")
    if not isinstance(needs, dict):
        needs = PROCEDURE["needs"]
    return {kind: [dict(n) for n in needs.get(kind) or [] if isinstance(n, dict)] for kind in NEED_KINDS}


def _board_dirs() -> list[pathlib.Path]:
    configured = [pathlib.Path(p) for p in os.environ.get("OWNSTUDIO_BOARDS", "").split(os.pathsep) if p]
    source_tree = pathlib.Path(__file__).resolve().parents[3] / "boards"
    return configured + [source_tree]


def load_default_capture(mission: pathlib.Path) -> dict:
    """Read and minimally validate this setup's board capture description."""
    setup_path = mission / "ownstudio" / "setup.yaml"
    if not setup_path.is_file():
        raise CaptureError("the default capture is available in an OwnStudio setup")
    setup = yaml.safe_load(setup_path.read_text()) or {}
    board = setup.get("board")
    if not isinstance(board, str) or not board:
        raise CaptureError("ownstudio/setup.yaml does not name a board")
    description_path = next((d / board / "board.yaml" for d in _board_dirs() if (d / board / "board.yaml").is_file()), None)
    if description_path is None:
        raise CaptureError(f"no board description for {board}")
    description = yaml.safe_load(description_path.read_text()) or {}
    capture = description.get("default_capture")
    if not isinstance(capture, dict):
        raise CaptureError(f"the {board} board has no default_capture")
    required = ("channels", "reference", "power_on", "duration_s", "pretrigger_s", "sample_period_s")
    missing = [key for key in required if key not in capture]
    if missing:
        raise CaptureError(f"the {board} default capture is missing {', '.join(missing)}")
    capture = dict(capture)
    probes = (setup.get("canvas") or {}).get("probes") or []
    chosen = [{"label": probe.get("label", probe.get("object", "probe")), "object": probe.get("object"),
               "unit": probe.get("unit", "")}
              for probe in probes if probe.get("kind") == "capture" and probe.get("object")]
    if chosen:
        capture["channels"] = chosen
    return {"board": board, **capture}


def procedure_info(mission: pathlib.Path) -> dict | None:
    """ProcedureInfo for the bridge, or None when this is not a setup."""
    if not (mission / "ownstudio" / "setup.yaml").is_file():
        return None
    config = load_default_capture(mission)
    return {
        "path": str(pathlib.Path(__file__).resolve()),
        "title": config.get("title", PROCEDURE["title"]),
        "targets": ["board", "simulator"],
        "tests": [],
        "level": "L1",
        "power_on": True,
        "needs": PROCEDURE["needs"],
        "doc": "Arm the firmware scope, step the voltage reference, file the capture and switch power off.",
        "capture": {
            "channels": config["channels"],
            "reference": config["reference"],
            "duration_s": config["duration_s"],
            "pretrigger_s": config["pretrigger_s"],
            "sample_period_s": config["sample_period_s"],
        },
    }


def _canvas_conditions(mission: pathlib.Path) -> dict:
    setup = yaml.safe_load((mission / "ownstudio" / "setup.yaml").read_text()) or {}
    nodes = (setup.get("canvas") or {}).get("nodes") or []
    conditions = {}
    for node in nodes:
        values = node.get("values") or {}
        if node.get("part") == "dc-source":
            conditions.update(v_high_V=values.get("voltage"), source_limit_A=values.get("limit"))
        elif node.get("part") == "resistor" and "load_ohm" not in conditions:
            conditions["load_ohm"] = values.get("ohm")
    return {key: value for key, value in conditions.items() if value is not None}


_GAIN = re.compile(r"static const float (kp|Ti)\s*=\s*([-+0-9.eE]+)F?;")


def _gains(mission: pathlib.Path) -> dict:
    """V1: Kp and Ti as src/control.cpp has them for this run (the Control loop sheet's two numbers), so the
    Lab predicts the step with the gains that ran. Empty when the file does not have exactly one of each."""
    try:
        found = _GAIN.findall((mission / "src" / "control.cpp").read_text(encoding="utf-8"))
    except OSError:
        return {}
    if sorted(name for name, _ in found) != ["Ti", "kp"]:
        return {}
    values = dict(found)
    return {"kp": float(values["kp"]), "ti_s": float(values["Ti"])}


def waveform_csv(wave: dict, channels: list[dict]) -> str:
    """CSV with stable probe labels; unavailable requested channels are omitted."""
    chosen = [channel for channel in channels if channel.get("object") in wave]
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["t_s", *[f"{channel['label']}_{channel.get('unit', '')}".rstrip("_") for channel in chosen]])
    for index, t in enumerate(wave["t"]):
        writer.writerow([f"{float(t):.9g}", *[f"{float(wave[channel['object']][index]):.9g}" for channel in chosen]])
    return output.getvalue()


def _aligned_waveform(wave: dict, sample_period_s: float) -> dict:
    """Put the trigger at t=0 and limit a native simulation to scope-rate samples."""
    out = dict(wave)
    time = np.asarray(wave["t"], dtype=float)
    trigger = float(wave.get("t_trigger") or 0.0)
    time = time - trigger
    indices = np.arange(len(time))
    lo = hi = None
    if len(time) > 1 and sample_period_s > 0 and np.median(np.diff(time)) < sample_period_s * 0.75:
        wanted = np.arange(time[0], time[-1] + sample_period_s * 0.25, sample_period_s)
        indices = np.unique(np.searchsorted(time, wanted).clip(max=len(time) - 1))
        # F20: each scope sample is the mean over its own period, as the board's ADC averages. One
        # picked sample every 100 µs is always at the same point of the 200 kHz switching period
        # (20 periods apart), so the inductor current read its ripple's valley: a third low.
        lo = np.searchsorted(time, time[indices] - sample_period_s / 2)
        hi = np.maximum(np.searchsorted(time, time[indices] + sample_period_s / 2), lo + 1).clip(max=len(time))
    out["t"] = time[indices]
    for name, values in wave.items():
        if name in ("t", "t_trigger"):
            continue
        try:
            array = np.asarray(values)
        except (TypeError, ValueError):
            continue
        if array.ndim == 1 and len(array) == len(time):
            if lo is None or not np.issubdtype(array.dtype, np.number):
                out[name] = array[indices]
            else:
                total = np.concatenate([[0.0], np.cumsum(array, dtype=float)])
                out[name] = (total[hi] - total[lo]) / (hi - lo)
    out["t_trigger"] = 0.0
    return out


SMOOTH_S = 2e-3          # the metrics read a 2 ms moving mean: one noisy sample is not a peak (short against a 20 ms rise)
SETTLED_FRACTION = 0.05  # before the step, the output may drift by at most 5 % of the step
NOISE_SIGMAS = 5.0       # an overshoot under 5 sigma of the settled noise is not resolved (4 sigma: 0.6 % false peaks)
REACHED_FRACTION = 0.10  # #119: before the step, the output is within 10 % of its reference (of the step from 0 V)


def _start_case(start: float | None, before: float, after: float) -> dict:
    """#119: the one thing a step capture judges: the level before the step reached its reference.
    A converter that did not run (0.06 V for 10 V at the bench) fails, said in a sentence; a capture
    without a step (a sequence's Capture with no step after it) judges nothing."""
    case = {"id": "CAPTURE.start", "title": "Level before the step"}
    if start is None:
        return {**case, "criterion": "information only", "reason": "no samples before the step", "verdict": "INFO"}
    if after == before:
        return {**case, "criterion": "information only", "measured": start, "expected": before, "unit": "V", "verdict": "INFO"}
    allowed = REACHED_FRACTION * max(abs(before), abs(after - before))
    case.update(criterion=f"within ± {allowed:.2g} V of {before:g} V", measured=start, expected=before, unit="V",
                passed=abs(start - before) <= allowed)
    if not case["passed"]:
        shown = f"{round(start, 2):g}"
        if abs(start) < allowed and abs(before) >= allowed:
            case["reason"] = f"the output never reached {before:g} V ({shown} V): the converter did not run"
        elif abs(start) < abs(before):
            case["reason"] = f"the output never reached {before:g} V ({shown} V)"
        else:
            case["reason"] = f"the output was above {before:g} V before the step ({shown} V)"
    return case


def _smoothed(time: np.ndarray, values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Centred moving mean over SMOOTH_S; the time axis shrinks to the full windows."""
    period = float(np.median(np.diff(time))) if len(time) > 1 else 0.0
    width = max(1, int(round(SMOOTH_S / period))) if period > 0 else 1
    if width <= 1 or len(values) < width:
        return time, values
    kernel = np.ones(width) / width
    half = (width - 1) // 2
    return time[half:half + len(values) - width + 1], np.convolve(values, kernel, mode="valid")


def _window(wave: dict, pretrigger_s: float) -> dict:
    """The simulator's trace from pretrigger_s before the step: it keeps everything since power-on,
    settling included, where a board's scope keeps only its own window."""
    time = np.asarray(wave["t"], dtype=float)
    keep = time >= -pretrigger_s - 1e-9
    if keep.all():
        return wave
    out = dict(wave)
    for name, values in wave.items():
        try:
            array = np.asarray(values)
        except (TypeError, ValueError):
            continue
        if array.ndim == 1 and len(array) == len(time):
            out[name] = array[keep]
    return out


def _metrics(wave: dict, channel: str, before: float, after: float) -> list[dict]:
    """F20: the level before the step, then rise and overshoot from the measured levels on a smoothed trace.

    Rise and overshoot are only filed when the output had settled before the step (a simulation that
    is still starting up would compare a start-up with a step). The overshoot is the smoothed peak
    above the final level, and reads 0 when it is within the noise of the settled output."""
    values = np.asarray(wave[channel], dtype=float)
    time = np.asarray(wave["t"], dtype=float)
    tail = max(1, len(values) // 20)
    final = float(values[-tail:].mean())
    pre = values[time < 0.0]
    start = float(pre.mean()) if len(pre) else None
    span = after - before
    st, sv = _smoothed(time, values)
    # Settled: the two halves of the pre-step window agree (no drift), whatever the level it settled at.
    halves = np.array_split(pre, 2) if len(pre) > 3 else []
    settled = span != 0 and len(halves) == 2 and \
        abs(float(halves[1].mean() - halves[0].mean())) <= SETTLED_FRACTION * abs(span)
    cases = [
        _start_case(start, before, after),
        {"id": "CAPTURE.final", "title": "Final voltage", "criterion": "information only",
         "measured": final, "expected": after, "unit": "V", "verdict": "INFO"},
    ]
    if not settled:
        reason = "not settled before the step" if start is not None else "no samples before the step"
        cases += [{"id": "CAPTURE.rise", "title": "10–90 % rise time", "criterion": "information only",
                   "reason": reason, "verdict": "INFO"},
                  {"id": "CAPTURE.overshoot", "title": "Overshoot", "criterion": "information only",
                   "reason": reason, "verdict": "INFO"}]
        return cases
    moved = final - start
    after_step = st >= 0.0
    lo, hi = start + 0.1 * moved, start + 0.9 * moved
    up = moved >= 0
    crossed_lo = np.flatnonzero(after_step & ((sv >= lo) if up else (sv <= lo)))
    crossed_hi = np.flatnonzero(after_step & ((sv >= hi) if up else (sv <= hi)))
    rise_ms = float((st[crossed_hi[0]] - st[crossed_lo[0]]) * 1e3) if len(crossed_lo) and len(crossed_hi) else None
    # The noise of the smoothed trace, from both settled stretches: before the step and the last fifth.
    before_step, tail = sv[st < 0.0], sv[-max(2, len(sv) // 5):]
    residuals = np.concatenate([before_step - before_step.mean() if len(before_step) else [], tail - tail.mean()])
    noise = float(residuals.std()) * NOISE_SIGMAS
    level = float(tail.mean())                  # the settled level, over the last fifth: steadier than "final"
    peak = float(sv[after_step].max() - level) if up else float(level - sv[after_step].min())
    resolution = noise / abs(moved) * 100 if moved else 0.0
    overshoot = max(0.0, peak / abs(moved) * 100) if moved and peak > noise else 0.0
    criterion = "information only" + (f"; noise ±{resolution:.1f} %" if resolution >= 0.05 else "")
    cases += [
        {"id": "CAPTURE.rise", "title": "10–90 % rise time", "criterion": "information only",
         **({"measured": rise_ms, "unit": "ms"} if rise_ms is not None else {"reason": "thresholds not crossed"}),
         "verdict": "INFO"},
        {"id": "CAPTURE.overshoot", "title": "Overshoot", "criterion": criterion,
         "measured": overshoot, "unit": "%", "verdict": "INFO"},
    ]
    return cases


RIPPLE_WINDOW_S = 2e-4


def _ripple(raw: dict, channel: str, kind: str, sample_period_s: float) -> dict:
    """V11 (Q261): the output ripple, peak to peak at the end of the capture, where the simulation resolves it.

    The scope samples once per control period, slower than the switching: a board capture cannot see the ripple, and
    says so. The simulation's own trace, before it is reduced to the scope's samples, can: its last 0.2 ms."""
    case = {"id": "CAPTURE.ripple", "title": "Output ripple", "criterion": "information only", "verdict": "INFO"}
    time = np.asarray(raw.get("t", []), dtype=float)
    values = np.asarray(raw.get(channel, []), dtype=float)
    fine = len(time) > 2 and float(np.median(np.diff(time))) < sample_period_s / 10
    if kind != "simulator" or not fine or len(values) != len(time):
        return {**case, "reason": f"not resolved: the scope samples every {sample_period_s * 1e6:g} µs, slower than the switching"}
    last = values[time >= time[-1] - RIPPLE_WINDOW_S]
    return {**case, "measured": float(last.max() - last.min()) * 1e3, "unit": "mV"}


def capture_parts(target, ctx, config, raw, channels, before, after, suffix=""):
    """One capture's part of a record: its cases (level before, final, rise, overshoot, ripple), the run's
    conditions and its waveform file. The default capture and a sequence's Capture block (W4) both file it."""
    wave = _aligned_waveform(raw, float(config["sample_period_s"]))
    if target.kind == "simulator":
        wave = _window(wave, float(config["pretrigger_s"]))
    available = next((c["object"] for c in channels if c.get("object") in wave), None)
    if available is None:
        raise CaptureError("the firmware scope returned none of the configured probe channels")
    files = {f"waveform{suffix}.csv": waveform_csv(wave, channels)}
    # V3: the L and C the canvas had, and the what-if sentence when they are not the board's own.
    conditions = {**_canvas_conditions(ctx.mission), **_gains(ctx.mission), **what_if.conditions(ctx.mission),
                  "reference_from_V": before, "reference_to_V": after,
                  "sample_period_s": float(wave.get("period_s", config["sample_period_s"]))}
    if target.kind == "board" and "rVHigh_V" in wave:
        conditions["v_high_V"] = float(np.asarray(wave["rVHigh_V"], dtype=float)[-1])
    elif target.kind == "simulator":
        conditions["v_high_V"] = ctx.options.get("v_in", conditions.get("v_high_V"))
        conditions["load_ohm"] = ctx.options.get("load_ohm", conditions.get("load_ohm"))
        conditions.pop("what_if", None)
        conditions.update(what_if.conditions(ctx.mission, {k: ctx.options.get(k) for k in ("inductance_H", "capacitance_F")}))
    conditions = {key: value for key, value in conditions.items() if value is not None}
    cases = _metrics(wave, available, before, after) + [_ripple(raw, available, target.kind, float(config["sample_period_s"]))]
    if cases[0].get("passed") is False:
        ctx.log(cases[0]["reason"])
    if suffix:
        cases = [{**case, "id": case["id"] + suffix} for case in cases]
    return cases, conditions, files


def run(target, ctx):
    config = load_default_capture(ctx.mission)
    reference = config["reference"]
    power = config["power_on"]
    before, after = float(reference["from"]), float(reference["to"])
    ctx.log(f"Preparing {before:g} → {after:g} {reference.get('unit', '')} reference step…")
    target.update(reference["group"], {reference["name"]: before})
    target.update(power["group"], {power["name"]: power["value"]})
    # F20: run at the start level long enough to settle (settle_s), on the board and the simulator alike;
    # the simulator otherwise starts from 0 V and is still rising when the reference steps.
    settle = max(float(config.get("settle_s", 0.0)), float(config["pretrigger_s"]), 0.02)
    ctx.expect(settle + max(0.0, float(config["duration_s"]) - float(config["pretrigger_s"])))
    target.wait(settle)
    target.arm()
    target.update(reference["group"], {reference["name"]: after})
    target.wait(max(0.0, float(config["duration_s"]) - float(config["pretrigger_s"])))
    raw = target.capture()
    cases, conditions, files = capture_parts(target, ctx, config, raw, config["channels"], before, after)
    ctx.record(f"capture-{target.kind}", "CAPTURE", "L1", cases, conditions=conditions, files=files)
    ctx.log(f"Filed {len(files['waveform.csv'].splitlines()) - 1} samples; power is switching off.")
