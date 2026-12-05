// SPDX-License-Identifier: LGPL-2.1-only
// V11 (frame 23, Q261): one table, Predicted / Simulated / Measured, by level before, final error, rise 10–90 %, overshoot,
// settling to 2 %, peak current and output ripple; a sentence only where a difference is larger than the noise of
// both curves. No pass or fail without a requirement. A cell a target cannot give says so.
// Pure: the result view gives the curves (the predicted step, the simulated and measured waveforms) and the records' cases.

export interface StepCurve { t: number[]; v: number[]; i?: number[] }
export type Column = 'predicted' | 'simulated' | 'measured';
export const COLUMNS: Column[] = ['predicted', 'simulated', 'measured'];
export type MetricId = 'before' | 'finalError' | 'rise' | 'overshoot' | 'settling' | 'peakCurrent' | 'ripple';

/** A metric of one curve: its value, how far its noise lets it move, or why there is none. */
export interface Cell { value?: number; noise?: number; text?: string }
export interface Row { id: MetricId; label: string; unit: string; cells: Partial<Record<Column, Cell>> }
export interface StepTable { columns: Column[]; rows: Row[]; sentences: string[] }

const ROWS: { id: MetricId; label: string; unit: string; digits: number }[] = [
    { id: 'before', label: 'Level before', unit: 'V', digits: 2 },
    { id: 'finalError', label: 'Final error', unit: 'mV', digits: 0 },
    { id: 'rise', label: 'Rise 10–90 %', unit: 'ms', digits: 1 },
    { id: 'overshoot', label: 'Overshoot', unit: '%', digits: 1 },
    { id: 'settling', label: 'Settling 2 %', unit: 'ms', digits: 1 },
    { id: 'peakCurrent', label: 'Peak current', unit: 'A', digits: 2 },
    { id: 'ripple', label: 'Ripple', unit: 'mV', digits: 0 },
];
/** Noise is this many standard deviations of a settled stretch: a difference within it is not one. */
const SIGMAS = 3;

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const std = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

/** A centred moving average over `n` samples, as the capture smooths a noisy trace before reading times on it. */
function smooth(v: number[], n: number): number[] {
    if (n <= 1) {
        return v;
    }
    const half = Math.floor(n / 2);
    return v.map((_, k) => mean(v.slice(Math.max(0, k - half), Math.min(v.length, k + half + 1))));
}

/** When `y` first reaches `level` after index `from`, interpolated between samples; undefined if never. */
function crossing(t: number[], y: number[], level: number, up: boolean, from: number): number | undefined {
    for (let k = Math.max(1, from); k < y.length; k++) {
        if (up ? y[k] >= level : y[k] <= level) {
            const a = y[k - 1], b = y[k];
            return b === a || k === from ? t[k] : t[k - 1] + (level - a) / (b - a) * (t[k] - t[k - 1]);
        }
    }
    return undefined;
}

/**
 * The metrics of one step made at t = 0, each with its noise. `to` is the reference after the step.
 * The noise of a level is SIGMAS standard deviations of the settled stretch before the step; of a time, one sample
 * period plus the time that noise takes on the step's slope.
 */
export function stepMetrics(curve: StepCurve, to: number): Record<Exclude<MetricId, 'ripple'>, Cell> {
    const { t, v } = curve;
    const pre = v.filter((_, k) => t[k] < 0);
    const after = t.findIndex(x => x >= 0);
    const dt = t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : 0;
    const sigma = pre.length > 3 ? std(pre) : 0;
    const level = SIGMAS * sigma;
    const sv = smooth(v, sigma > 0 ? 5 : 1);
    const tail = sv.slice(-Math.max(2, Math.floor(sv.length / 5)));
    const before = pre.length ? mean(pre) : NaN;
    const final = mean(tail);
    const moved = final - before;
    const up = moved >= 0;
    const out: Record<Exclude<MetricId, 'ripple'>, Cell> = {
        before: pre.length ? { value: before, noise: level } : { text: 'no samples before the step' },
        finalError: { value: (final - to) * 1e3, noise: level * 1e3 },
        rise: { text: 'not reached' }, overshoot: { value: 0, noise: 0 }, settling: { text: 'not settled' },
        peakCurrent: curve.i?.length ? (() => {
            const ia = curve.i!.filter((_, k) => t[k] >= 0), ip = curve.i!.filter((_, k) => t[k] < 0);
            return { value: Math.max(...ia.map(Math.abs)), noise: SIGMAS * (ip.length > 3 ? std(ip) : 0) };
        })() : { text: 'not recorded' },
    };
    if (!pre.length || after < 0 || Math.abs(moved) < 1e-9) {
        return out;
    }
    const t10 = crossing(t, sv, before + 0.1 * moved, up, after), t90 = crossing(t, sv, before + 0.9 * moved, up, after);
    const rise = t10 !== undefined && t90 !== undefined ? t90 - t10 : undefined;
    // A time's noise: one sample, plus how long the noise lasts on the slope of the rise.
    const timeNoise = dt + (rise ? level / (0.8 * Math.abs(moved) / rise) : 0);
    if (rise !== undefined) {
        out.rise = { value: rise * 1e3, noise: timeNoise * 1e3 };
    }
    const peak = up ? Math.max(...sv.slice(after)) - final : final - Math.min(...sv.slice(after));
    const overshootNoise = level / Math.abs(moved) * 100;
    out.overshoot = { value: peak > level ? Math.max(0, peak / Math.abs(moved) * 100) : 0, noise: overshootNoise };
    // #84: the 2 % band is read on the smoothed curve; where that curve's own noise is as wide as the band, the time it
    // enters the band is set by the noise and the smoothing, not by the converter, so there is no settling time to show.
    const band = 0.02 * Math.abs(moved);
    const smoothedPre = sv.filter((_, k) => t[k] < 0);
    if (SIGMAS * (smoothedPre.length > 3 ? std(smoothedPre) : 0) >= band) {
        out.settling = { text: 'not resolved' };
        return out;
    }
    let last = -1;
    for (let k = after; k < sv.length; k++) {
        if (Math.abs(sv[k] - final) > band) {
            last = k;
        }
    }
    if (last < 0) {
        out.settling = { value: 0, noise: timeNoise * 1e3 };
    } else if (last + 1 < sv.length - tail.length) {
        out.settling = { value: t[last + 1] * 1e3, noise: timeNoise * 1e3 };
    }
    return out;
}

/** A record's ripple case (V11, capture.py): its value in mV, or the reason it has none. */
export interface RippleCase { measured?: number; reason?: string }

export interface StepTableInput {
    to: number;
    predicted?: StepCurve;
    simulated?: StepCurve;
    measured?: StepCurve;
    ripple?: Partial<Record<Column, RippleCase>>;
}

const VERBS: Partial<Record<MetricId, [string, string, string]>> = {
    // [verb, more, less]
    before: ['starts', 'higher', 'lower'], finalError: ['ends', 'higher', 'lower'], rise: ['rises', 'later', 'sooner'],
    overshoot: ['overshoots', 'more', 'less'], settling: ['settles', 'later', 'sooner'], peakCurrent: ['peaks', 'higher', 'lower'],
};
const NAME: Record<Column, string> = { predicted: 'Predicted', simulated: 'Simulated', measured: 'Measured' };

export function formatNumber(value: number, digits: number): string {
    const text = value.toFixed(digits);
    return /^-0(\.0+)?$/.test(text) ? text.slice(1) : text;
}

/** The table, and a sentence for each difference larger than the noise: measured against simulated, or else predicted. */
export function stepTable(input: StepTableInput): StepTable {
    const metrics = Object.fromEntries(COLUMNS.filter(c => input[c]).map(c => [c, stepMetrics(input[c]!, input.to)])) as
        Partial<Record<Column, ReturnType<typeof stepMetrics>>>;
    const columns = COLUMNS.filter(c => input[c] || input.ripple?.[c]);
    const rows: Row[] = ROWS.map(({ id, label, unit }) => ({
        id, label, unit, cells: Object.fromEntries(columns.map(c => {
            if (id === 'ripple') {
                const r = input.ripple?.[c];
                // The predicted step is the averaged model: it has no ripple.
                return [c, c === 'predicted' ? { text: '–' } : r?.measured !== undefined ? { value: r.measured } : { text: r?.reason?.split(':')[0] ?? '–' }];
            }
            return [c, metrics[c]?.[id] ?? { text: '–' }];
        })),
    }));
    const pair: [Column, Column] | undefined = metrics.measured && metrics.simulated ? ['measured', 'simulated']
        : metrics.measured && metrics.predicted ? ['measured', 'predicted'] : metrics.simulated && metrics.predicted ? ['simulated', 'predicted'] : undefined;
    const sentences: string[] = [];
    if (pair) {
        for (const row of rows) {
            const verbs = VERBS[row.id];
            const [a, b] = [row.cells[pair[0]], row.cells[pair[1]]];
            if (!verbs || a?.value === undefined || b?.value === undefined) {
                continue;
            }
            const digits = ROWS.find(r => r.id === row.id)!.digits;
            // Within the noise of both curves, or within the table's last digit (a noiseless curve still has it), nothing to say.
            const difference = a.value - b.value, noise = Math.max((a.noise ?? 0) + (b.noise ?? 0), 10 ** -digits);
            if (Math.abs(difference) > noise) {
                const shown = (x: number) => formatNumber(x, row.unit === 'V' ? 2 : Math.max(digits, 1));
                sentences.push(`${NAME[pair[0]]} ${verbs[0]} ${shown(Math.abs(difference))} ${row.unit === 'V' ? 'V' : row.unit} `
                    + `${difference > 0 ? verbs[1] : verbs[2]} than ${pair[1]} (noise ±${shown(noise)} ${row.unit}).`);
            }
        }
    }
    return { columns, rows, sentences };
}

/** A cell as the table shows it: the row's first number with its unit, the others as numbers (frame 23); the noise of an overshoot within it. */
export function cellText(row: Row, column: Column, first: boolean): string {
    const cell = row.cells[column];
    if (!cell || cell.value === undefined) {
        return cell?.text ?? '–';
    }
    const digits = ROWS.find(r => r.id === row.id)!.digits;
    const text = formatNumber(cell.value, digits) + (first ? ` ${row.unit}` : '');
    return row.id === 'overshoot' && cell.noise !== undefined && cell.noise >= 0.05 && cell.value === 0
        ? `${text} (±${formatNumber(cell.noise, 1)})` : text;
}
