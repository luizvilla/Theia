// SPDX-License-Identifier: LGPL-2.1-only
// A board run next to its simulation: requirement bands, both waveforms on one
// time axis, and each case on both targets (records linked by "twin").

import { eng } from './units.js';
import { Waveform } from './waveform.js';

export interface RecordCase {
    id: string;
    title: string;
    criterion?: string;
    reason?: string;
    measured?: number | string | null;
    expected?: number | string | null;
    unit?: string;
    passed?: boolean;
    verdict?: string;
    /** Time span of the waveform this case judges, in seconds on the waveform's t axis. */
    window_s?: [number, number];
}

export interface TestRecord {
    procedure: string;
    level?: string;
    target: string;
    verdict: string;
    date?: string;
    conditions?: Record<string, number | string>;
    twin?: string;
    report?: string;
    board?: { serial_number?: string; commit?: string };
    /** The setup's commit when the run was made, and whether its tree had changes. */
    mission?: { commit?: string; dirty?: boolean };
    cases: RecordCase[];
}

export interface Band {
    caseId: string;
    low: number;
    high: number;
    t0: number;
    t1: number;
    label: string;
}

export interface OverlayRow {
    id: string;
    title: string;
    criterion: string;
    unit: string;
    simulation?: number | string;
    board?: number | string;
    simulationVerdict?: string;
    boardVerdict?: string;
    /** board − simulation, when both are numbers. */
    difference?: number;
}

export function caseVerdict(c: RecordCase): string {
    return c.verdict ?? (c.passed === undefined ? '—' : c.passed ? 'PASS' : 'FAIL');
}

/** "within 2 %" → ±2 % around the expected value; "at least 95 %" → a floor at 95 % of it. */
export function tolerance(criterion: string | undefined): { kind: 'within' | 'at-least'; fraction: number } | undefined {
    const within = /within\s*±?\s*(\d+(?:\.\d+)?)\s*%/i.exec(criterion ?? '');
    if (within) {
        return { kind: 'within', fraction: Number(within[1]) / 100 };
    }
    const least = /at least\s*(\d+(?:\.\d+)?)\s*%/i.exec(criterion ?? '');
    if (least) {
        return { kind: 'at-least', fraction: Number(least[1]) / 100 };
    }
    return undefined;
}

/** Requirement bands of the voltage cases over [t0, t1] (each case's own window if it has one). */
export function bands(cases: RecordCase[], t0: number, t1: number): Band[] {
    const out: Band[] = [];
    for (const c of cases) {
        const expected = typeof c.expected === 'number' ? c.expected : undefined;
        const tol = tolerance(c.criterion);
        if (expected === undefined || !tol || c.unit !== 'V') {
            continue;
        }
        const [a, b] = c.window_s ?? [t0, t1];
        const low = tol.kind === 'within' ? expected * (1 - tol.fraction) : expected * tol.fraction;
        const high = tol.kind === 'within' ? expected * (1 + tol.fraction) : expected;
        out.push({ caseId: c.id, low, high, t0: Math.max(a, t0), t1: Math.min(b, t1), label: `${c.id}: ${c.criterion}` });
    }
    return out.filter(b => b.t1 > b.t0);
}

/** Each case of the board record next to the same case of its simulation. */
export function compareCases(board: TestRecord, simulation: TestRecord | undefined): OverlayRow[] {
    const sim = new Map((simulation?.cases ?? []).map(c => [c.id, c]));
    return board.cases.map(b => {
        const s = sim.get(b.id);
        const value = (c: RecordCase | undefined) => c?.measured ?? (c ? c.reason ?? '—' : undefined);
        const row: OverlayRow = {
            id: b.id, title: b.title, criterion: b.criterion ?? '', unit: b.unit ?? s?.unit ?? '',
            board: value(b) ?? undefined, simulation: value(s) ?? undefined,
            boardVerdict: caseVerdict(b), simulationVerdict: s ? caseVerdict(s) : undefined,
        };
        if (typeof b.measured === 'number' && typeof s?.measured === 'number') {
            row.difference = b.measured - s.measured;
        }
        return row;
    });
}

/** The samples of w with t0 ≤ t ≤ t1. */
export function clip(w: Waveform, t0: number, t1: number): Waveform {
    const t: number[] = [];
    const v: number[] = [];
    w.t.forEach((x, i) => {
        if (x >= t0 && x <= t1) {
            t.push(x);
            v.push(w.v[i]);
        }
    });
    return { t, v };
}

/** Folder of a record's twin: "twin" is relative to the campaign, the record's parent folder. */
export function twinPath(recordPath: string, twin: string): string {
    return `${recordPath.replace(/[\\/][^\\/]*[\\/]?$/, '')}/${twin}`;
}

/** Names and units of the conditions a run records; any other "<name>_<unit>" key keeps its name. */
const CONDITION_NAMES: Record<string, [string, string]> = {
    v_high_V: ['source', 'V'], source_limit_A: ['limit', 'A'], load_ohm: ['load', 'Ω'],
    inductance_H: ['L', 'H'], capacitance_F: ['C', 'F'], kp: ['Kp', ''], ti_s: ['Ti', 's'], sample_period_s: ['sample period', 's'],
};
const UNIT_SUFFIXES: Record<string, string> = { V: 'V', A: 'A', ohm: 'Ω', H: 'H', F: 'F', s: 's', Hz: 'Hz', W: 'W' };

function conditionText(key: string, value: number | string): string {
    let [name, unit] = CONDITION_NAMES[key] ?? [key, undefined];
    if (unit === undefined) {
        const m = /^(.+)_([A-Za-z]+)$/.exec(key);
        [name, unit] = m && UNIT_SUFFIXES[m[2]] ? [m[1], UNIT_SUFFIXES[m[2]]] : [key, ''];
    }
    if (typeof value !== 'number') {
        return `${name} ${value}`;
    }
    return `${name} ${unit ? eng(value, unit) : Number(value.toPrecision(3))}`;
}

/** The conditions a record was run at, for display: "source 29.4 V · load 33 Ω · L 33 µH". The what-if
 *  sentence is not a condition: the result says it first (whatIfNotice). */
export function formatConditions(conditions: TestRecord['conditions']): string {
    const { what_if: _sentence, reference_from_V: from, reference_to_V: to, ...rest } = conditions ?? {};
    const parts = Object.entries(rest).map(([k, v]) => conditionText(k, v));
    if (typeof from === 'number' && typeof to === 'number') {
        parts.push(`step ${eng(from, 'V')} → ${eng(to, 'V')}`);
    } else {
        parts.push(...Object.entries({ reference_from_V: from, reference_to_V: to }).filter(([, v]) => v !== undefined).map(([k, v]) => conditionText(k, v!)));
    }
    return parts.join(' · ');
}

/** V3 (Q256): what a result made with a what-if says first. A board record overlaid with its prediction or
 *  twin names the what-if those were made with; the measurement itself is always the board's own. */
export function whatIfNotice(record: Pick<TestRecord, 'target' | 'conditions'>, shown: { predicted: boolean; simulated: boolean },
    twin?: Pick<TestRecord, 'conditions'>): string | undefined {
    const sentence = record.conditions?.what_if ?? twin?.conditions?.what_if;
    if (typeof sentence !== 'string' || !sentence) {
        return undefined;
    }
    if (record.target !== 'board') {
        return `Simulated with a what-if: ${sentence}.`;
    }
    const what = shown.simulated && shown.predicted && record.conditions?.what_if ? 'Simulated and predicted'
        : shown.simulated ? 'Simulated' : shown.predicted && record.conditions?.what_if ? 'Predicted' : undefined;
    return what ? `${what} with a what-if: ${sentence}. The measurement is the board's own.` : undefined;
}
