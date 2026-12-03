// SPDX-License-Identifier: LGPL-2.1-only
// The Design workbench's sheets (plan U16, SPEC §6): live forms over the board's
// design scripts, which a setup keeps in ownstudio/design/. The scripts compute
// every number; this module only describes their JSON and the arguments sent.

export interface DesignSheetEntry { id: string; label: string }
export interface DesignSheets { directory: string; sheets: DesignSheetEntry[]; installed: boolean }

export interface SheetResult {
    id: string; title: string; value: number; unit: string; formula: string;
    setup: number | null; meets: boolean | null; note?: string;
}

export interface OutputFilterSheet {
    inputs: { v_in_V: number; v_out_V: number; load_ohm: number; f_sw_Hz: number; ripple_ratio: number;
        i_max_A: number; ripple_max_V: number; step_A: number };
    board: { inductance_H: number; capacitance_F: number };
    values: { inductance_H: number; capacitance_F: number; electrolytic_capacitance_F: number };
    curve: { inductance_H: number[]; ripple_V: number[] };
    results: SheetResult[];
}

export interface BodeCurve { mag_dB: number[]; phase_deg: number[] }
export interface ControlLoopSheet {
    inputs: { kp: number; ti_s: number; period_s: number; v_in_V: number; load_ohm: number;
        inductance_H: number; capacitance_F: number };
    resonance_Hz: number;
    f_Hz: number[];
    plant: BodeCurve; controller: BodeCurve; loop: BodeCurve;
    margins: { crossover_Hz: number | null; phase_margin_deg: number | null;
        phase_crossover_Hz: number | null; gain_margin_dB: number | null };
    gains_in_control_cpp: { kp: number; ti: number };
    /** V1: the predicted reference step; absent from a sheet copied into a setup before V1. */
    step?: PredictedStep;
    /** V2: the one comment Apply wrote above the gains; absent from a sheet copied into a setup before V2. */
    apply_comment?: ApplyComment;
}

/** V2 (Q264): "current" while control.cpp still has the gains it names; a hand edit makes it "out of date". */
export interface ApplyComment { state: 'none' | 'current' | 'out of date'; line: number | null; text: string | null }

/** V1 (Q260): the Control loop sheet's formulas stepped in time. Never control.cpp, never a verdict. */
export interface PredictedStep {
    t_s: number[]; v_out_V: number[]; i_L_A: number[]; duty: number[];
    metrics: { rise_ms: number | null; overshoot_pct: number; settling_ms: number | null; peak_current_A: number; final_V: number };
    from_V: number; to_V: number; v_in_V: number; load_ohm: number; kp: number; ti_s: number;
}

/**
 * The control_loop.py arguments that predict a capture record's step at its own conditions: its reference step,
 * source, load, L and C (V3: a what-if, or the board's own), and the gains it was built with: filed since V1; for an older record, control.cpp at its commit,
 * or today's when its tree was dirty.
 * Undefined for a record that is not a reference step.
 */
export function predictionArgs(conditions: Record<string, number | string> | undefined,
    mission?: { commit?: string; dirty?: boolean }): (string | number)[] | undefined {
    const n = (key: string) => typeof conditions?.[key] === 'number' ? conditions[key] as number : undefined;
    const from = n('reference_from_V'), to = n('reference_to_V');
    if (from === undefined || to === undefined) {
        return undefined;
    }
    const args: (string | number)[] = ['--step-from', from, '--step-to', to];
    for (const [flag, key] of [['--v-in', 'v_high_V'], ['--load', 'load_ohm'], ['--kp', 'kp'], ['--ti', 'ti_s'],
        ['--L', 'inductance_H'], ['--C', 'capacitance_F']]) {
        const value = n(key);
        if (value !== undefined) {
            args.push(flag, value);
        }
    }
    if (n('kp') === undefined && mission?.commit && !mission.dirty) {
        args.push('--gains-at', mission.commit);
    }
    return args;
}

/** The predicted output at each of the times t (linear between its points); NaN outside it, so no line is drawn there. */
export function predictedAt(step: Pick<PredictedStep, 't_s' | 'v_out_V'>, t: number[]): number[] {
    const xs = step.t_s, ys = step.v_out_V;
    let k = 1;
    return t.map(time => {
        if (!xs.length || time < xs[0] || time > xs[xs.length - 1]) {
            return NaN;
        }
        while (k < xs.length - 1 && xs[k] < time) {
            k++;
        }
        const a = Math.max(0, k - 1);
        if (xs[k] === xs[a]) {
            return ys[k];
        }
        return ys[a] + (time - xs[a]) / (xs[k] - xs[a]) * (ys[k] - ys[a]);
    });
}

/** What the user is trying on the output filter sheet; L and C undefined = the canvas's. */
export interface FilterTrial { L?: number; C?: number; vOut: number; stepA: number; rippleMax: number }

export function filterArgs(t: FilterTrial): (string | number)[] {
    const args: (string | number)[] = ['--v-out', t.vOut, '--step', t.stepA, '--ripple-max', t.rippleMax];
    if (t.L !== undefined) {
        args.push('--L', t.L);
    }
    if (t.C !== undefined) {
        args.push('--C', t.C);
    }
    return args;
}

export function loopArgs(kp: number | undefined, ti: number | undefined, apply = false): (string | number)[] {
    const args: (string | number)[] = [];
    if (kp !== undefined) {
        args.push('--kp', kp);
    }
    if (ti !== undefined) {
        args.push('--ti', ti);
    }
    if (apply) {
        args.push('--apply');
    }
    return args;
}

/** True when the gains on the sheet differ from those written in control.cpp (relative 1e-6). */
export function gainsDiffer(sheet: { kp: number; ti: number }, file: { kp: number; ti: number }): boolean {
    const differ = (a: number, b: number) => Math.abs(a - b) > 1e-6 * Math.max(Math.abs(a), Math.abs(b));
    return differ(sheet.kp, file.kp) || differ(sheet.ti, file.ti);
}

/** A log slider position (0…1000) ↔ a value between lo and hi. */
export function toSlider(value: number, lo: number, hi: number): number {
    const clamped = Math.min(hi, Math.max(lo, value));
    return Math.round(1000 * Math.log(clamped / lo) / Math.log(hi / lo));
}
export function fromSlider(position: number, lo: number, hi: number): number {
    return Number((lo * (hi / lo) ** (position / 1000)).toPrecision(3));
}

/**
 * F15: the ripple read off the sheet's curve at L, interpolated on its log-L axis, clamped to the
 * sweep. The dot on "Output ripple vs L" uses it, so it stays on the curve while L is dragged and
 * the next calculation is still on its way (the dot used to slide sideways at the old height).
 */
export function rippleOnCurve(curve: { inductance_H: number[]; ripple_V: number[] }, L: number): number {
    const xs = curve.inductance_H, ys = curve.ripple_V;
    if (!xs.length) {
        return NaN;
    }
    if (L <= xs[0]) {
        return ys[0];
    }
    for (let i = 1; i < xs.length; i++) {
        if (L <= xs[i]) {
            const k = Math.log(L / xs[i - 1]) / Math.log(xs[i] / xs[i - 1]);
            return ys[i - 1] + k * (ys[i] - ys[i - 1]);
        }
    }
    return ys[ys.length - 1];
}

/**
 * F11 (Q183): the 1-based lines of `static const float kp = …F;` and `static const float Ti = …F;`
 * in control.cpp (the lines the control_loop sheet reads and Apply writes), for links to them.
 */
export function gainLines(text: string): { kp?: number; ti?: number } {
    const lines: { kp?: number; ti?: number } = {};
    text.split('\n').forEach((line, i) => {
        const m = /static const float (kp|Ti)\s*=\s*[-+0-9.eE]+F?;/.exec(line);
        if (m) { lines[m[1] === 'kp' ? 'kp' : 'ti'] = i + 1; }
    });
    return lines;
}
