# SPDX-License-Identifier: LGPL-2.1
"""Control loop sheet: the voltage loop of the buck on a Bode plot.

Everything here is a formula you can read. The plant is the averaged buck with
the setup's L, its LOW ceramics C, the electrolytic behind its ESR, and the
resistor wired on LOW1:

    G(s) = V_in · Z(s) / (s·L + Z(s)),   Z = R_load ∥ 1/(s·C) ∥ (R_esr + 1/(s·C_elec))

The controller is control_library's Pid as src/control.cpp uses it, sampled
every T (the C-Block's sample time in the plant, the firmware's control task):

    u[k] = Kp · (e[k] + (T/Ti) · Σ e[0..k])   →   C(z) = Kp · (1 + (T/Ti) · z/(z − 1))

The duty is held for one period (zero-order hold) and applied at the next PWM
period. The loop gain is evaluated at z = e^(jωT):

    L(jω) = C(e^(jωT)) · (1 − e^(−jωT)) / (jωT) · e^(−jω/f_sw) · G(jω)

It ignores aliasing, so trust it below about a tenth of the control rate.
``--apply`` changes only the two numbers in ``static const float kp = …F;``
and ``static const float Ti = …F;`` of src/control.cpp.

    python ownstudio/design/control_loop.py [--kp KP] [--ti TI] [--L H] [--C F] [--apply] [--json]
"""
from __future__ import annotations

import argparse
import datetime
import json
import math
import pathlib
import re
import subprocess
import sys

import numpy as np

sys.dont_write_bytecode = True  # no __pycache__ in the setup's tree
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import operating_point  # noqa: E402  (the sibling file, kept in the setup)

_GAIN = re.compile(r"static const float (kp|Ti)\s*=\s*([-+0-9.eE]+)F?;")

# The Twist's default capture (boards/twist/board.yaml): a 10 → 12 V reference step, shown from 20 ms before
# it to 80 ms after. The sheet predicts that step unless asked for another one.
STEP_FROM_V, STEP_TO_V = 10.0, 12.0
STEP_BEFORE_S, STEP_AFTER_S = 0.020, 0.080
STEP_POINTS = 1000          # about this many points per curve are returned (the metrics use them all)


def read_gains(path: pathlib.Path) -> dict:
    """@brief Reads Kp and Ti as written in control.cpp; each must appear exactly once.

    @param path  the setup's src/control.cpp
    @return {"kp": Kp in duty per V, "ti": Ti in s}
    """
    return gains_in(path.read_text(encoding="utf-8"), path.name)


def gains_in(text: str, name: str = "control.cpp") -> dict:
    """@brief Kp and Ti in the text of a control.cpp; each must appear exactly once.

    @param text  the file's content
    @param name  the file's name, for the error
    @return {"kp": Kp in duty per V, "ti": Ti in s}
    """
    found = _GAIN.findall(text)
    names = [n for n, _ in found]
    if sorted(names) != ["Ti", "kp"]:
        raise ValueError(f"{name} needs exactly one 'static const float kp = …F;' "
                         f"and one 'static const float Ti = …F;' (found {names or 'neither'})")
    values = dict(found)
    return {"kp": float(values["kp"]), "ti": float(values["Ti"])}


def gains_at(setup: pathlib.Path, commit: str) -> dict:
    """@brief Kp and Ti in src/control.cpp as committed at commit: the gains a run made there was built with.

    @param setup   the setup folder (a git repository)
    @param commit  the commit a record names
    @return {"kp": Kp in duty per V, "ti": Ti in s}
    """
    shown = subprocess.run(["git", "-C", str(setup), "show", f"{commit}:src/control.cpp"],
                           capture_output=True, text=True)
    if shown.returncode:
        raise ValueError(f"no src/control.cpp at {commit[:12]}")
    return gains_in(shown.stdout, f"control.cpp at {commit[:12]}")


APPLY_COMMENT = "// OwnStudio Apply"
_APPLIED = re.compile(r"Kp ([-+0-9.eE]+), Ti ([-+0-9.eE]+) s")


def apply_comment(kp: float, ti: float, result: dict, op: dict) -> str:
    """@brief The one comment line Apply writes above the gains (V2, Q264, frame 21): what they are and where from.

    @param kp      proportional gain Kp, in duty per V
    @param ti      integral time Ti, in s
    @param result  the sheet at these gains, as analyse() returns it
    @param op      operating point (SI units)
    @return the line, without its end of line
    """
    m = result["margins"]
    crossover = "no crossover" if m["crossover_Hz"] is None else f"crossover {m['crossover_Hz']:.0f} Hz"
    margin = "" if m["phase_margin_deg"] is None else f", phase margin {m['phase_margin_deg']:.0f}°"
    return (f"{APPLY_COMMENT}, {datetime.date.today().isoformat()}: Kp {kp:g}, Ti {ti:g} s from the Control loop sheet; "
            f"{crossover}{margin}, at {op['v_in_V']:g} V, {op['load_ohm']:g} Ω")


def apply_comment_state(text: str) -> dict:
    """@brief Whether control.cpp still has the gains its Apply comment names (a hand edit makes it out of date).

    @param text  control.cpp's content
    @return {"state": "none" | "current" | "out of date", "line": 1-based line of the comment or None, "text"}
    """
    lines = text.splitlines()
    k = next((i for i, l in enumerate(lines) if l.lstrip().startswith(APPLY_COMMENT)), None)
    if k is None:
        return {"state": "none", "line": None, "text": None}
    named = _APPLIED.search(lines[k])
    gains = gains_in(text)
    current = bool(named) and math.isclose(float(named.group(1)), gains["kp"], rel_tol=1e-5) \
        and math.isclose(float(named.group(2)), gains["ti"], rel_tol=1e-5)
    return {"state": "current" if current else "out of date", "line": k + 1, "text": lines[k].strip()}


def write_gains(path: pathlib.Path, kp: float, ti: float, comment: str | None = None) -> None:
    """@brief Changes only the two numbers in control.cpp and, with a comment, its one Apply comment line.

    Every earlier Apply comment is removed, wherever it was moved or copied, and the new one goes right above
    the kp line; the user's own comments and code stay as written. The file is replaced in one step, so a
    reader never sees it half written.

    @param path     the setup's src/control.cpp
    @param kp       proportional gain Kp, in duty per V
    @param ti       integral time Ti, in s
    @param comment  the Apply comment line (apply_comment()), or None to leave comments alone
    """
    if not (kp > 0 and ti > 0 and math.isfinite(kp) and math.isfinite(ti)):
        raise ValueError("Kp and Ti must be positive")
    read_gains(path)  # refuses a file it cannot change safely
    values = {"kp": kp, "Ti": ti}

    def replace(m):
        new = values[m.group(1)]
        if math.isclose(float(m.group(2)), new, rel_tol=1e-6):
            return m.group(0)  # unchanged: keep it exactly as written
        return f"static const float {m.group(1)} = {new:.6g}F;"
    # newline="": the file's own line endings (CRLF from a Windows checkout) are read and written as they are.
    with path.open(encoding="utf-8", newline="") as f:
        text = _GAIN.sub(replace, f.read())
    if comment is not None:
        lines = [l for l in text.split("\n") if not l.lstrip().startswith(APPLY_COMMENT)]
        k = next(i for i, l in enumerate(lines) if re.search(r"static const float kp\s*=", l))
        indent = lines[k][:len(lines[k]) - len(lines[k].lstrip())]
        lines.insert(k, indent + comment + ("\r" if lines[k].endswith("\r") else ""))
        text = "\n".join(lines)
    temporary = path.with_name(path.name + ".ownstudio-tmp")
    with temporary.open("w", encoding="utf-8", newline="") as f:
        f.write(text)
    temporary.replace(path)


def plant(s: np.ndarray, op: dict) -> np.ndarray:
    """@brief Averaged control-to-output transfer function G(s) = V_in·Z / (s·L + Z).

    Z is the load in parallel with the ceramics and with the electrolytic behind its ESR.

    @param s   complex frequencies jω, in rad/s
    @param op  operating point, as operating_point.read() returns it (SI units)
    @return G(s), in V per unit of duty
    """
    z = 1.0 / (1.0 / op["load_ohm"] + s * op["ceramic_capacitance_F"])
    z_elec = op["electrolytic_esr_ohm"] + 1.0 / (s * op["electrolytic_capacitance_F"])
    z = 1.0 / (1.0 / z + 1.0 / z_elec)
    return op["v_in_V"] * z / (s * op["inductance_H"] + z)


def controller(w: np.ndarray, kp: float, ti: float, period_s: float) -> np.ndarray:
    """@brief The sampled PI: C(z) = Kp·(1 + (T/Ti)·z/(z − 1)), on the unit circle z = e^(jωT).

    @param w         angular frequencies ω, in rad/s
    @param kp        proportional gain Kp, in duty per V
    @param ti        integral time Ti, in s
    @param period_s  control period T, in s
    @return C, in duty per V
    """
    z = np.exp(1j * w * period_s)
    return kp * (1.0 + (period_s / ti) * z / (z - 1.0))


def loop_gain(w: np.ndarray, op: dict, kp: float, ti: float) -> np.ndarray:
    """@brief Loop gain L(jω): controller, zero-order hold, one PWM period of delay, plant.

    @param w   angular frequencies ω, in rad/s
    @param op  operating point (SI units)
    @param kp  proportional gain Kp, in duty per V
    @param ti  integral time Ti, in s
    @return L(jω), without unit
    """
    T = op["control_period_s"]
    hold = (1.0 - np.exp(-1j * w * T)) / (1j * w * T)
    pwm_delay = np.exp(-1j * w / op["switching_freq_Hz"])
    return controller(w, kp, ti, T) * hold * pwm_delay * plant(1j * w, op)


def margins(f: np.ndarray, L: np.ndarray) -> dict:
    """@brief Crossover, phase margin and gain margin, read off the sampled curve (interpolated).

    Phase margin: 180° plus the phase where |L| falls through 1. Gain margin: how far |L| is below 1
    where the phase falls through −180°.

    @param f  frequencies, in Hz, increasing
    @param L  loop gain at these frequencies
    @return {crossover_Hz, phase_margin_deg, phase_crossover_Hz, gain_margin_dB}; None for one the curve never reaches
    """
    mag = np.abs(L)
    phase = np.unwrap(np.angle(L))
    out = {"crossover_Hz": None, "phase_margin_deg": None, "phase_crossover_Hz": None, "gain_margin_dB": None}
    below = np.where((mag[:-1] >= 1.0) & (mag[1:] < 1.0))[0]
    if len(below):
        i = below[0]
        t = math.log(mag[i]) / (math.log(mag[i]) - math.log(mag[i + 1]))
        out["crossover_Hz"] = math.exp(math.log(f[i]) + t * (math.log(f[i + 1]) - math.log(f[i])))
        out["phase_margin_deg"] = math.degrees(phase[i] + t * (phase[i + 1] - phase[i])) + 180.0
    cross = np.where((phase[:-1] > -math.pi) & (phase[1:] <= -math.pi))[0]
    if len(cross):
        i = cross[0]
        t = (phase[i] + math.pi) / (phase[i] - phase[i + 1])
        out["phase_crossover_Hz"] = math.exp(math.log(f[i]) + t * (math.log(f[i + 1]) - math.log(f[i])))
        m = math.exp(math.log(mag[i]) + t * (math.log(mag[i + 1]) - math.log(mag[i])))
        out["gain_margin_dB"] = -20.0 * math.log10(m)
    return out


def _expm(m: np.ndarray) -> np.ndarray:
    """@brief Matrix exponential e^M by scaling and squaring a Taylor series (numpy only, no scipy).

    @param m  a square matrix
    @return e^M
    """
    norm = float(np.abs(m).sum(axis=1).max())
    squarings = int(math.ceil(math.log2(norm / 0.5))) if norm > 0.5 else 0
    a = m / (2 ** squarings)
    term = np.eye(len(m))
    total = term.copy()
    for k in range(1, 20):
        term = term @ a / k
        total = total + term
    for _ in range(squarings):
        total = total @ total
    return total


def averaged_buck(op: dict) -> tuple:
    """@brief The averaged plant of G(s) as state equations x' = A·x + B·d, with x = (i_L, v_C, v_elec):

        L · di_L/dt   = V_in·d − v_C
        C · dv_C/dt   = i_L − v_C/R_load − (v_C − v_elec)/R_esr
        C_e · dv_e/dt = (v_C − v_elec)/R_esr          (the output is v_C)

    @param op  operating point (SI units)
    @return (A, B)
    """
    L, C, Ce = op["inductance_H"], op["ceramic_capacitance_F"], op["electrolytic_capacitance_F"]
    R, Resr = op["load_ohm"], op["electrolytic_esr_ohm"]
    A = np.array([[0.0, -1.0 / L, 0.0],
                  [1.0 / C, -1.0 / (R * C) - 1.0 / (Resr * C), 1.0 / (Resr * C)],
                  [0.0, 1.0 / (Resr * Ce), -1.0 / (Resr * Ce)]])
    B = np.array([op["v_in_V"] / L, 0.0, 0.0])
    return A, B


def held(A: np.ndarray, B: np.ndarray, h: float) -> tuple:
    """@brief The exact step of x' = A·x + B·d over h with d held: x(t + h) = Ad·x(t) + Bd·d.

    @param A  state matrix
    @param B  input vector
    @param h  step, in s
    @return (Ad, Bd)
    """
    n = len(A)
    m = np.zeros((n + 1, n + 1))
    m[:n, :n], m[:n, n] = A * h, B * h
    e = _expm(m)
    return e[:n, :n], e[:n, n]


def _cross(t: np.ndarray, y: np.ndarray, level: float, k: int) -> float:
    """@brief The time y reaches level between samples k − 1 and k, interpolated linearly.

    @param t      times, in s
    @param y      values at these times
    @param level  the level crossed
    @param k      first sample at or above the level
    @return the crossing time, in s
    """
    if k == 0 or y[k] == y[k - 1]:
        return float(t[k])
    return float(t[k - 1] + (level - y[k - 1]) / (y[k] - y[k - 1]) * (t[k] - t[k - 1]))


def step_metrics(t: list, v: list, i: list, v_from: float) -> dict:
    """@brief Rise 10–90 %, overshoot, 2 % settling and peak current of a step made at t = 0.

    Measured against where the curve ends, as the capture measures a record.

    @param t       times, in s (the step at 0)
    @param v       output voltage at these times, in V
    @param i       inductor current at these times, in A
    @param v_from  level before the step, in V
    @return {rise_ms, overshoot_pct, settling_ms, peak_current_A, final_V}; None for a time the curve never reaches
    """
    t, v, i = np.asarray(t), np.asarray(v), np.asarray(i)
    after = t >= 0
    ta, va = t[after], v[after]
    final = float(va[-1])
    moved = final - v_from
    out = {"rise_ms": None, "overshoot_pct": 0.0, "settling_ms": None,
           "peak_current_A": float(np.abs(i[after]).max()), "final_V": final}
    if abs(moved) < 1e-9:
        return out
    rel = (va - v_from) / moved                       # 0 before, 1 at the final level, up or down
    lo, hi = np.flatnonzero(rel >= 0.1), np.flatnonzero(rel >= 0.9)
    if len(lo) and len(hi):
        out["rise_ms"] = (_cross(ta, rel, 0.9, hi[0]) - _cross(ta, rel, 0.1, lo[0])) * 1e3
    out["overshoot_pct"] = max(0.0, (float(rel.max()) - 1.0) * 100.0)
    outside = np.flatnonzero(np.abs(rel - 1.0) > 0.02)
    if not len(outside):
        out["settling_ms"] = 0.0
    elif outside[-1] + 1 < len(ta):
        out["settling_ms"] = float(ta[outside[-1] + 1]) * 1e3
    return out


def predicted_step(op: dict, kp: float, ti: float, v_from: float, v_to: float,
                   before_s: float = STEP_BEFORE_S, after_s: float = STEP_AFTER_S) -> dict:
    """@brief The reference step v_from → v_to as this sheet's formulas predict it, stepped in time (V1, Q260).

    The averaged plant above, integrated exactly between duty changes; the PI of control_library as control.cpp
    uses it (same anti-windup), sampled every control period, its duty limited to 0–1 and applied one PWM period
    later. It does not run control.cpp, ignores the switching ripple, and is never a verdict.
    It starts settled at v_from: d = v_from/V_in, i_L = v_from/R_load, the integral holding that duty.

    @param op        operating point (SI units)
    @param kp        proportional gain Kp, in duty per V
    @param ti        integral time Ti, in s
    @param v_from    reference before the step, in V
    @param v_to      reference after the step, in V
    @param before_s  time shown before the step, in s
    @param after_s   time shown after the step, in s
    @return {t_s, v_out_V, i_L_A, duty, metrics, from_V, to_V, v_in_V, load_ohm, kp, ti_s}
    """
    T = op["control_period_s"]
    delay = min(T, 1.0 / op["switching_freq_Hz"])     # the new duty waits one PWM period
    A, B = averaged_buck(op)
    first_A, first_B = held(A, B, delay)              # [t, t + delay): the previous duty
    rest_A, rest_B = held(A, B, T - delay)            # [t + delay, t + T): the new one
    duty = min(1.0, max(0.0, v_from / op["v_in_V"]))
    x = np.array([v_from / op["load_ohm"], v_from, v_from])
    integral = ti * duty / kp                         # Pid::reset(duty): the integral that holds it
    ts, vs, iss, ds = [], [], [], []
    for k in range(-math.ceil(before_s / T - 1e-9), math.ceil(after_s / T - 1e-9)):
        error = (v_to if k >= 0 else v_from) - x[1]   # the output sampled at the start of the period
        integral += T * error
        raw = kp * (error + integral / ti)
        new = min(1.0, max(0.0, raw))
        if new != raw:                                # control_library's anti-windup
            integral = ti * (new / kp - error)
        ts.append(k * T)
        vs.append(float(x[1]))
        iss.append(float(x[0]))
        ds.append(duty)
        x = first_A @ x + first_B * duty
        duty = new
        ts.append(k * T + delay)
        vs.append(float(x[1]))
        iss.append(float(x[0]))
        ds.append(duty)
        x = rest_A @ x + rest_B * duty
    metrics = step_metrics(ts, vs, iss, v_from)      # on two points per period; the curves are thinned for drawing
    keep = max(1, len(ts) // STEP_POINTS)
    ts, vs, iss, ds = ts[::keep], vs[::keep], iss[::keep], ds[::keep]
    return {"t_s": ts, "v_out_V": vs, "i_L_A": iss, "duty": ds, "metrics": metrics,
            "from_V": v_from, "to_V": v_to, "v_in_V": op["v_in_V"], "load_ohm": op["load_ohm"], "kp": kp, "ti_s": ti}


def analyse(op: dict, kp: float, ti: float, f_min: float = 1.0, points: int = 300) -> dict:
    """@brief The whole sheet: Bode data up to the control's Nyquist frequency 1/(2T), and the margins.

    @param op      operating point (SI units)
    @param kp      proportional gain Kp, in duty per V
    @param ti      integral time Ti, in s
    @param f_min   first frequency of the plot, in Hz
    @param points  number of frequencies, spaced evenly on a log scale
    @return {inputs, resonance_Hz, f_Hz, plant, controller, loop, margins, source}; magnitudes in dB, phases in degrees
    """
    f = np.logspace(math.log10(f_min), math.log10(0.5 / op["control_period_s"]), points)
    w = 2 * math.pi * f

    def bode(H):
        return {"mag_dB": (20 * np.log10(np.abs(H))).tolist(), "phase_deg": np.degrees(np.unwrap(np.angle(H))).tolist()}
    L = loop_gain(w, op, kp, ti)
    c_all = op["ceramic_capacitance_F"] + op["electrolytic_capacitance_F"]
    return {"inputs": {"kp": kp, "ti_s": ti, "period_s": op["control_period_s"], "v_in_V": op["v_in_V"],
                       "load_ohm": op["load_ohm"], "inductance_H": op["inductance_H"],
                       "capacitance_F": op["ceramic_capacitance_F"]},
            "resonance_Hz": 1.0 / (2 * math.pi * math.sqrt(op["inductance_H"] * c_all)),
            "f_Hz": f.tolist(), "plant": bode(plant(1j * w, op)), "controller": bode(controller(w, kp, ti, op["control_period_s"])),
            "loop": bode(L), "margins": margins(f, L), "source": op["source"]}


def main(argv=None) -> int:
    """@brief The command line: what the Design workbench runs, and what you can run yourself.

    @param argv  arguments, without the program's name (default: the command line's)
    @return the exit status, 0 when the sheet was computed
    """
    parser = argparse.ArgumentParser(description="Bode plot and margins of the buck voltage loop")
    parser.add_argument("--setup", default=str(operating_point.SETUP), help="the setup folder")
    parser.add_argument("--kp", type=float, help="default: src/control.cpp")
    parser.add_argument("--ti", type=float, help="default: src/control.cpp")
    parser.add_argument("--L", type=float, help="inductance to try, in H (default: the canvas)")
    parser.add_argument("--C", type=float, help="ceramic capacitance to try, in F (default: the canvas)")
    parser.add_argument("--v-in", type=float, help="source voltage, in V (default: the canvas)")
    parser.add_argument("--load", type=float, help="load on LOW1, in Ω (default: the canvas)")
    parser.add_argument("--step-from", type=float, default=STEP_FROM_V, help="predicted step: reference before, in V")
    parser.add_argument("--step-to", type=float, default=STEP_TO_V, help="predicted step: reference after, in V")
    parser.add_argument("--gains-at", metavar="COMMIT", help="Kp and Ti as committed there (a record's run), not as today")
    parser.add_argument("--apply", action="store_true", help="write --kp and --ti into src/control.cpp")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    setup = pathlib.Path(args.setup)
    control = setup / "src" / "control.cpp"
    op = operating_point.read(setup)
    for key, value in (("inductance_H", args.L), ("ceramic_capacitance_F", args.C),
                       ("v_in_V", args.v_in), ("load_ohm", args.load)):
        if value is not None:
            op[key] = value
    gains = gains_at(setup, args.gains_at) if args.gains_at else read_gains(control)
    kp = gains["kp"] if args.kp is None else args.kp
    ti = gains["ti"] if args.ti is None else args.ti
    result = analyse(op, kp, ti)
    if args.apply:
        write_gains(control, kp, ti, apply_comment(kp, ti, result, op))
    result["step"] = predicted_step(op, kp, ti, args.step_from, args.step_to)
    result["gains_in_control_cpp"] = read_gains(control)
    result["apply_comment"] = apply_comment_state(control.read_text(encoding="utf-8"))
    if args.json:
        print(json.dumps(result))
        return 0
    m = result["margins"]

    def show(v, unit, fmt="{:.3g}"):
        return "none" if v is None else fmt.format(v) + f" {unit}"
    print(f"Kp {kp:g}, Ti {ti:g} s, control period {op['control_period_s'] * 1e6:g} µs; "
          f"filter resonance {result['resonance_Hz']:.0f} Hz")
    print(f"crossover {show(m['crossover_Hz'], 'Hz')}, phase margin {show(m['phase_margin_deg'], '°', '{:.1f}')}, "
          f"gain margin {show(m['gain_margin_dB'], 'dB', '{:.1f}')} at {show(m['phase_crossover_Hz'], 'Hz')}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(2)
