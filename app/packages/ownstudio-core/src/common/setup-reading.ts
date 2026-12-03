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
}

const hz = (v: number): string => v >= 1000 ? `${Number((v / 1000).toPrecision(4))} kHz` : `${v} Hz`;
const us = (v: number): string => `${v} µs`;

function row<T>(label: string, s: Setting<T>, format: (v: T) => string, fallback: string): SettingRow {
    const o = s.origin;
    if (o.from === 'computed') {
        return { label, value: 'set by your code', origin: 'computed', line: o.line, note: `main.cpp:${o.line} computes it: ${o.expr}. Edit it there.`,
            expr: o.expr };
    }
    if (o.from === 'code') {
        return { label, value: format(s.value as T), origin: 'code', line: o.line,
            note: o.via ? `${o.via.name}, main.cpp:${o.via.line}` : undefined };
    }
    return { label, value: fallback, origin: 'default' };
}

const legsOf = (reading: SetupReading, board?: BoardDefinition): LegName[] =>
    board ? LEGS.filter(leg => board.legs.some(l => l.name.toUpperCase() === leg)) : ['LEG1', 'LEG2'];

/** The Driver's settings: legs and their mode, frequency, dead time, phase shift, slope compensation. */
export function driverRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    const rows: SettingRow[] = [];
    const legDef = (leg: LegName) => board?.legs.find(l => l.name.toUpperCase() === leg);
    const freq = board ? hz(board.default_frequency_hz) : 'the board\'s';
    for (const leg of legsOf(reading, board)) {
        const r = reading.legs[leg];
        rows.push(row(`${leg}`, r.mode, m => `${m}${r.control.value === 'current' ? ', current mode' : ''}`, 'not set up'));
    }
    rows.push(row('Frequency', reading.frequency, hz, freq));
    for (const leg of legsOf(reading, board)) {
        const r = reading.legs[leg];
        const dt = legDef(leg)?.dead_time_ns;
        rows.push(row(`Dead time ${leg}`, r.deadTime, ([a, b]) => a === b ? `${a} ns` : `${a} / ${b} ns`,
            dt ? (dt[0] === dt[1] ? `${dt[0]} ns` : `${dt[0]} / ${dt[1]} ns`) : 'the board\'s'));
        rows.push(row(`Phase shift ${leg}`, r.phaseShift, d => `${d}°`, '0°'));
        if (r.slope.origin.from !== 'default') {
            rows.push(row(`Slope compensation ${leg}`, r.slope, ([a, b]) => `${a} V → ${b} V`, 'none'));
        }
    }
    return rows;
}

/** The Controller's settings: the control task's period, what it runs, and the switching frequency. */
export function controllerRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    return [
        row('Control period', reading.period, us, 'no control task'),
        row('Runs', reading.task, t => `${t}()`, '—'),
        row('Frequency', reading.frequency, hz, board ? hz(board.default_frequency_hz) : 'the board\'s'),
        row('Sensors', reading.sensors, v => v ? 'Twist defaults enabled' : 'off', 'not enabled'),
    ];
}

/** The power stage: what the code does with each leg's electrolytic capacitor. */
export function powerRows(reading: SetupReading, board?: BoardDefinition): SettingRow[] {
    return legsOf(reading, board).map(leg => row(`Capacitor ${leg}`, reading.legs[leg].capacitor, c => c, 'the board\'s state'));
}
