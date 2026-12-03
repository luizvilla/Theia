// SPDX-License-Identifier: LGPL-2.1-only
// V5 (frame 19, ADR 0027): what setup_routine() in main.cpp sets, setting by setting, each with its origin:
// a line of the code (a number, or a named constant followed one step), a calculation the code makes
// ("set by your code", left alone), or the board's default. The backend reads the code (node/setup-reader.ts);
// this file holds the shapes and how the canvas words them.
import type { BoardDefinition } from './setup-protocol.js';

export type Origin =
    | { from: 'default' }
    /** A number in the call, or a named constant whose declaration holds a number (`via`). */
    | { from: 'code'; line: number; via?: { name: string; line: number } }
    /** A calculation, a variable that is not a plain number, or a call under a condition: the code decides. */
    | { from: 'computed'; line: number; expr: string };

export interface Setting<T> { value?: T; origin: Origin }

/** ALL is every leg the board has: two on the Twist and the Spin, three on the Ownverter. */
export const LEGS = ['LEG1', 'LEG2', 'LEG3'] as const;
export type LegName = typeof LEGS[number];

export interface LegReading {
    mode: Setting<'buck' | 'boost'>;
    control: Setting<'voltage' | 'current'>;
    deadTime: Setting<[number, number]>;
    phaseShift: Setting<number>;
    capacitor: Setting<'connected' | 'disconnected'>;
    slope: Setting<[number, number]>;
}

export interface SetupReading {
    /** False: main.cpp has no setup_routine(); the canvas shows "custom setup", read-only. */
    found: boolean;
    /** The line of `void setup_routine()`. */
    line?: number;
    legs: Record<LegName, LegReading>;
    frequency: Setting<number>;
    /** The control task's period in µs (task.createCritical's second argument). */
    period: Setting<number>;
    /** The function the control task runs. */
    task: Setting<string>;
    sensors: Setting<boolean>;
    /** Statements of setup_routine() with no recognised call: shown, never touched. */
    custom: { line: number; text: string }[];
}

const DEFAULT: Origin = { from: 'default' };
const unset = <T>(): Setting<T> => ({ origin: DEFAULT });

export function emptyLeg(): LegReading {
    return { mode: unset(), control: unset(), deadTime: unset(), phaseShift: unset(), capacitor: unset(), slope: unset() };
}

export function emptyReading(found: boolean): SetupReading {
    return {
        found, legs: { LEG1: emptyLeg(), LEG2: emptyLeg(), LEG3: emptyLeg() }, frequency: unset(), period: unset(), task: unset(), sensors: unset(), custom: [],
    };
}

const where = (o: Origin): string => o.from === 'default' ? 'default'
    : o.from === 'computed' ? `computed @L${o.line}: ${o.expr}`
        : `@L${o.line}${o.via ? ` via ${o.via.name}@L${o.via.line}` : ''}`;

const shown = (v: unknown): string => Array.isArray(v) ? v.join('/') : String(v);

/**
 * One line per setting the code sets (defaults are left out), e.g. "LEG1.deadTime": "20/20 @L331".
 * The test table of the 38 OwnTech examples is written in this form.
 */
export function summarize(reading: SetupReading, legs: readonly LegName[] = ['LEG1', 'LEG2']): Record<string, string> {
    if (!reading.found) {
        return { setup: 'custom setup' };
    }
    const out: Record<string, string> = {};
    const add = (key: string, s: Setting<unknown>) => {
        if (s.origin.from !== 'default') {
            out[key] = s.origin.from === 'computed' ? where(s.origin) : `${shown(s.value)} ${where(s.origin)}`;
        }
    };
    for (const leg of legs) {
        for (const [key, s] of Object.entries(reading.legs[leg])) {
            add(`${leg}.${key}`, s as Setting<unknown>);
        }
    }
    add('frequency', reading.frequency);
    add('period', reading.period);
    add('task', reading.task);
    add('sensors', reading.sensors);
    return out;
}

// --- How the canvas words them (frames 18 and 19) ---

/** V6: what editing a row writes: the setting, its legs, and how its value is typed. */
export interface SettingEdit {
    key: SettingKey;
    legs?: 'ALL' | LegName;
    /** The value as it is typed in the field now (no unit), or the choice selected. */
    text: string;
    choices?: string[];
    /** "Use the board's default (100 ns)", when the code sets it and the board has a default. */
    reset?: string;
}

export interface SettingRow {
    label: string;
    value: string;
    /** "main.cpp:115", "default", or "set by your code". */
    origin: 'code' | 'computed' | 'default';
    line?: number;
    /** The sentence under the value: for a computed one, where and what the code computes. */
    note?: string;
    /** For a computed value: the expression, shown in the code's font. */
    expr?: string;
    /** V6: present when the canvas may change it (not for what the code computes). */
    edit?: SettingEdit;
}

const hz = (v: number): string => v >= 1000 ? `${Number((v / 1000).toPrecision(4))} kHz` : `${v} Hz`;
const us = (v: number): string => `${v} µs`;
const ns = ([a, b]: [number, number]): string => a === b ? `${a} ns` : `${a} / ${b} ns`;
const sameOrigin = (a: Origin, b: Origin): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameSetting = (a: Setting<unknown>, b: Setting<unknown>): boolean => sameOrigin(a.origin, b.origin) && JSON.stringify(a.value) === JSON.stringify(b.value);

function row<T>(label: string, s: Setting<T>, format: (v: T) => string, fallback: string, edit?: Omit<SettingEdit, 'reset'> & { reset?: string }): SettingRow {
    const o = s.origin;
    if (o.from === 'computed') {
        return { label, value: 'set by your code', origin: 'computed', line: o.line, note: `main.cpp:${o.line} computes it: ${o.expr}. Edit it there.`,
            expr: o.expr };
    }
    if (o.from === 'code') {
        return { label, value: format(s.value as T), origin: 'code', line: o.line,
            note: o.via ? `${o.via.name}, main.cpp:${o.via.line}` : undefined, ...(edit ? { edit } : {}) };
    }
    return { label, value: fallback, origin: 'default', ...(edit ? { edit: { ...edit, reset: undefined } } : {}) };
}

const legsOf = (board?: BoardDefinition): LegName[] =>
    board ? LEGS.filter(leg => board.legs.some(l => l.name.toUpperCase() === leg)) : ['LEG1', 'LEG2'];

export const MODE_CHOICES: ModeChoice[] = ['buck', 'buck, current mode', 'boost'];
const modeOf = (r: LegReading): ModeChoice | undefined =>
    r.mode.value === 'boost' ? 'boost' : r.mode.value === 'buck' ? (r.control.value === 'current' ? 'buck, current mode' : 'buck') : undefined;

/**
 * Per-leg rows: one row for all legs while they read the same from the same line (frame 18: "Legs",
 * "Dead time"), one per leg once they differ.
 */
function perLeg<T>(reading: SetupReading, legs: LegName[], pick: (r: LegReading) => Setting<T>,
    make: (label: string, s: Setting<T>, legs: 'ALL' | LegName) => SettingRow, label: string, single?: LegName[]): SettingRow[] {
    const [first, ...rest] = legs.map(l => pick(reading.legs[l]));
    if (!single && rest.every(s => sameSetting(s as Setting<unknown>, first as Setting<unknown>))) {
        return [make(label, first, 'ALL')];
    }
    return legs.filter(l => !single || single.includes(l) || pick(reading.legs[l]).origin.from !== 'default')
        .map(l => make(`${label} ${l}`, pick(reading.legs[l]), l));
}

/** The Driver's settings: legs and their mode, frequency, dead time, phase shift, slope compensation. */
export function driverRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    const legs = legsOf(board);
    const legDef = (leg: LegName) => board?.legs.find(l => l.name.toUpperCase() === leg);
    const freq = board ? hz(board.default_frequency_hz) : 'the board\'s';
    const rows: SettingRow[] = [];
    // Legs: "LEG1 + LEG2, buck"; a leg's mode is chosen from the list.
    const modes = legs.map(l => modeOf(reading.legs[l]));
    const together = legs.every(l => sameOrigin(reading.legs[l].mode.origin, reading.legs[legs[0]].mode.origin)) && modes.every(m => m === modes[0]);
    if (together) {
        const s = reading.legs[legs[0]].mode;
        const r = row('Legs', s, () => `${legs.join(' + ')}, ${modes[0]}`, 'not set up', { key: 'mode', legs: 'ALL', text: modes[0] ?? '', choices: MODE_CHOICES });
        rows.push(r.origin === 'default' ? { ...r, value: 'not set up', edit: { key: 'mode', legs: 'ALL', text: '', choices: MODE_CHOICES } } : r);
    } else {
        for (const leg of legs) {
            const s = reading.legs[leg].mode;
            const r = row(leg, s, () => modes[legs.indexOf(leg)]!, 'not set up', { key: 'mode', legs: leg, text: modes[legs.indexOf(leg)] ?? '', choices: MODE_CHOICES });
            rows.push(r.origin === 'default' ? { ...r, edit: { key: 'mode', legs: leg, text: '', choices: MODE_CHOICES } } : r);
        }
    }
    // A field shows the value as the row does, with its unit; what is typed may have one or not.
    rows.push(row('Frequency', reading.frequency, hz, freq,
        { key: 'frequency', text: reading.frequency.value !== undefined ? hz(reading.frequency.value) : freq, reset: `Use the board's default (${freq})` }));
    const dtDefault = (leg: LegName | 'ALL') => {
        const dt = legDef(leg === 'ALL' ? legs[0] : leg)?.dead_time_ns;
        return dt ? ns([dt[0], dt[1]]) : 'the board\'s';
    };
    rows.push(...perLeg(reading, legs, r => r.deadTime, (label, s, l) => row(label, s, ns, dtDefault(l),
        { key: 'deadTime', legs: l, text: s.value ? ns(s.value) : dtDefault(l),
            reset: `Use the board's default (${dtDefault(l)})` }), 'Dead time'));
    // LEG1 is the reference: its phase shift shows only when the code sets it.
    rows.push(...perLeg(reading, legs, r => r.phaseShift, (label, s, l) => row(label, s, d => `${d}°`, '0°',
        { key: 'phaseShift', legs: l, text: `${s.value ?? 0}°`, reset: 'Use the board\'s default (0°)' }), 'Phase shift', legs.slice(1)));
    for (const leg of legs) {
        const r = reading.legs[leg];
        if (r.slope.origin.from !== 'default') {
            rows.push(row(`Slope compensation ${leg}`, r.slope, ([a, b]) => `${a} V → ${b} V`, 'none'));
        }
    }
    return rows;
}

/** The Controller's settings: the control task's period, what it runs, and the switching frequency. */
export function controllerRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    return [
        row('Control period', reading.period, us, 'no control task',
            reading.period.origin.from === 'code' ? { key: 'period', text: us(reading.period.value!) } : undefined),
        row('Runs', reading.task, t => `${t}()`, '—'),
        row('Frequency', reading.frequency, hz, board ? hz(board.default_frequency_hz) : 'the board\'s'),
        row('Sensors', reading.sensors, v => v ? 'Twist defaults enabled' : 'off', 'not enabled'),
    ];
}

/** The power stage: what the code does with each leg's electrolytic capacitor. */
export function powerRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    return perLeg(reading, legsOf(board), r => r.capacitor, (label, s, l) => row(label, s, c => c, 'the board\'s state',
        { key: 'capacitor', legs: l, text: s.value ?? '', choices: ['connected', 'disconnected'], reset: 'Leave it to the board' }), 'Capacitor');
}

/** What the field's text means for `edit`: the change to write, or why it is not a value. */
export function settingChange(edit: SettingEdit, text: string, board?: BoardDefinition): SettingChange | { reason: string } {
    const t = text.trim().replace(',', '.');
    const number = (unitWords: RegExp, scale: Record<string, number>, bare: number): number | undefined => {
        const m = new RegExp(`^(-?\\d+(?:\\.\\d+)?)\\s*(${Object.keys(scale).map(k => k.replace('µ', 'µ')).join('|')})?\\s*(?:${unitWords.source})?$`).exec(t);
        if (!m) { return undefined; }
        return Number(m[1]) * (m[2] ? scale[m[2]] : bare);
    };
    const legs = edit.legs;
    switch (edit.key) {
        case 'mode':
            return MODE_CHOICES.includes(t as ModeChoice) ? { key: 'mode', legs, value: t as ModeChoice } : { reason: `Choose ${MODE_CHOICES.join(', ')}.` };
        case 'capacitor':
            return t === 'connected' || t === 'disconnected' ? { key: 'capacitor', legs, value: t } : { reason: 'Choose connected or disconnected.' };
        case 'frequency': {
            const v = number(/Hz/, { k: 1e3, K: 1e3, M: 1e6 }, 1);
            if (v === undefined || !Number.isInteger(v)) { return { reason: `"${text.trim()}" is not a frequency. Type it in Hz or kHz, such as 200k or 100 kHz.` }; }
            if (board && v < board.min_frequency_hz) {
                return { reason: `${hz(v)} is below the ${hz(board.min_frequency_hz)} the board's timer can make.` };
            }
            return { key: 'frequency', value: v };
        }
        case 'deadTime': {
            const pair = t.split(/\s*\/\s*/);
            const values = pair.map(p => /^(\d+)\s*(ns)?$/.exec(p)).map(m => m ? Number(m[1]) : NaN);
            if (pair.length > 2 || values.some(v => !Number.isInteger(v))) {
                return { reason: `"${text.trim()}" is not a dead time. Type it in ns, such as 200, or rising/falling such as 200/180.` };
            }
            if (values.some(v => v > 65535)) { return { reason: 'A dead time is at most 65535 ns.' }; }
            return { key: 'deadTime', legs, value: [values[0], values[1] ?? values[0]] };
        }
        case 'phaseShift': {
            const m = /^(-?\d+)\s*°?$/.exec(t);
            if (!m || Math.abs(Number(m[1])) > 360) { return { reason: `"${text.trim()}" is not a phase shift. Type whole degrees between -360 and 360.` }; }
            return { key: 'phaseShift', legs, value: Number(m[1]) };
        }
        case 'period': {
            const v = number(/s/, { µ: 1, u: 1, m: 1000 }, 1);
            if (v === undefined || !Number.isInteger(v) || v <= 0) { return { reason: `"${text.trim()}" is not a period. Type whole microseconds, such as 100.` }; }
            return { key: 'period', value: v };
        }
    }
}

// --- V6 (frame 18, Q254, Q268): a canvas edit written back into setup_routine() ---

/** The settings the canvas writes. Legs, mode and capacitors per leg (or ALL); the rest for the board. */
export type SettingKey = 'mode' | 'capacitor' | 'deadTime' | 'phaseShift' | 'frequency' | 'period';
export type ModeChoice = 'buck' | 'buck, current mode' | 'boost';
export interface SettingChange {
    key: SettingKey;
    /** For a leg's setting: ALL (every leg of the board) or one leg. */
    legs?: 'ALL' | LegName;
    /** The new value; 'default' removes the call (Q268: "Use the board's default"). */
    value: number | [number, number] | ModeChoice | 'connected' | 'disconnected' | 'default';
}

/** Lines `line`..`line + remove - 1` (1-based) replaced by `insert`. */
export interface LineEdit { line: number; remove: number; insert: string[] }
export type WriteResult = { ok: true; edits: LineEdit[]; summary: string } | { ok: false; reason: string };

/** Applies edits (each against the text as it was before any of them), from the bottom up. */
export function applyLineEdits(text: string, edits: LineEdit[]): string {
    const lines = text.split('\n');
    for (const e of [...edits].sort((a, b) => b.line - a.line)) {
        lines.splice(e.line - 1, e.remove, ...e.insert);
    }
    return lines.join('\n');
}

/** The edits that take `after` (the text with `edits` applied) back to the text before them. */
export function invertLineEdits(before: string, edits: LineEdit[]): LineEdit[] {
    const lines = before.split('\n');
    let shift = 0;
    return [...edits].sort((a, b) => a.line - b.line).map(e => {
        const inverse = { line: e.line + shift, remove: e.insert.length, insert: lines.slice(e.line - 1, e.line - 1 + e.remove) };
        shift += e.insert.length - e.remove;
        return inverse;
    });
}

/** True when each edit's lines to remove still read as `expected` says (the text was not changed there since). */
export function editsStillApply(text: string, edits: LineEdit[], expected: string[][]): boolean {
    const lines = text.split('\n');
    return edits.every((e, i) => lines.slice(e.line - 1, e.line - 1 + e.remove).join('\n') === expected[i].join('\n'));
}
