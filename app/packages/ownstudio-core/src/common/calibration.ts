// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W6 (#92, frames 35-39): calibrate sensors. The board keeps its calibration (Q266) and publishes it in
// its Sensors group, one sub-group per devicetree sensor (W9, decision log note on Q296); the procedure is
// ownstudio_lab/calibration.py, in two runs on the board, each asked with the power dialog; between them the
// correction is stored with the power off, read back, and the board restarted.
import type { ProcedureInfo, ProcedureNeeds } from './procedure-protocol.js';

/** The runner's name for the board's calibration procedure (procedure.py CALIBRATE_SENSORS). */
export const CALIBRATE_SENSORS = 'calibrate-sensors';
/** A witness point further from the meter than this fails; so does a point off the fitted line (frame 38). */
export const LINE_TOLERANCE_V = 0.05;

/** Sensors/<name> as the board publishes it (W9's interface, as OwnStudio proposes it). */
export interface SensorNode {
    rGain: number;
    rOffset: number;
    rDefaultGain: number;
    rDefaultOffset: number;
    /** devicetree | factory | user | unknown (stored before calibration metadata, W9) */
    rOrigin: string;
    rDate: string;
    rStatus: string;
    /** What the board's memory holds (read back after a store). */
    wGain: number;
    wOffset: number;
    wDate: string;
}

export interface CalibrationRow {
    sensor: string;          // the devicetree's sensor-name: V1_LOW
    label: string;           // as the live bar writes it: V_LOW1
    object: string;          // Measurements/rV1Low_V
    port: string;
    kind: 'voltage' | 'current';
    meter: string;           // "a voltmeter across LOW1"
    points?: number[];
    witness?: number;
    load?: string;
    high_V?: number;
    load_ohm?: number;
    /** The resistor's rating, or the 5 W assumed when the canvas does not say. */
    load_W?: number;
    /** Why it cannot be calibrated now. */
    reason?: string;
    /** W15, ADR 0039: calibration.py's PROCEDURE["needs"] for this sensor (its port, its meter). */
    needs?: ProcedureNeeds;
    board?: SensorNode;
}

export interface CalibrationPlan {
    sensors: CalibrationRow[];
    problem?: string;
}

export interface CalibrationPoint { volts: number; duty: number; meter: number; board: number }

export type CalibrationEvent =
    | { stage: 'settling'; point: number; of: number; duty: number; volts: number }
    | { stage: 'asking'; point: number; of: number; duty: number; volts: number; board: number }
    | { stage: 'off' }
    | { stage: 'correction'; sensor: string; points: CalibrationPoint[]; before: { gain: number; offset: number };
        gain: number; offset: number; after: number[]; worst_V: number; refused: string | null;
        tolerance_V?: number; span_counts?: number; offset_only?: boolean }
    | { stage: 'witness'; sensor: string; point: CalibrationPoint; ok: boolean; difference_V: number; tolerance_V?: number };

/** The procedure as the Lab runs it: one ProcedureInfo per sensor (the checklist and the power dialog use it). */
export function calibrationInfo(row: CalibrationRow): ProcedureInfo {
    return {
        path: CALIBRATE_SENSORS, title: `Calibrate ${row.label}`, targets: ['board'], tests: [], level: 'L1', power_on: true,
        ...(row.needs ? { needs: row.needs } : {}),
        doc: `Three points on ${row.port} with the control loop off, your meter typed at each.`,
    };
}

/** "Core defaults, never calibrated" or "calibrated 09 Dec" (frames 35 and 39). W9: a calibration stored before the
 *  metadata existed has no origin ("unknown"); with the devicetree's in use for another reason (a calibration made for
 *  another sensor, another Core version), the board's status says why. */
export function originSentence(node: SensorNode | undefined): string {
    if (!node) {
        return 'not read from the board';
    }
    if (node.rOrigin === 'devicetree') {
        return !node.rStatus || node.rStatus.startsWith('none stored') ? 'Core defaults, never calibrated' : node.rStatus;
    }
    if (node.rOrigin === 'unknown') {
        return "stored before calibration metadata: probably the factory's";
    }
    const date = node.rDate ? ` ${shortDate(node.rDate)}` : '';
    return node.rOrigin === 'factory' ? `calibrated at the factory${date}` : `calibrated${date}`;
}

/** W18 (#122, frame 66): a sensor's tile in the measurement block's Inspector: four cases (gain, offset, origin, date),
 *  each a word or two, its value or sentence on hover. core: the Core's defaults (grey); board: a calibration stored on
 *  the board (green); off: the board does not publish this sensor (dashed). */
export interface SensorTile {
    name: string;
    state: 'core' | 'board' | 'off';
    origin: string;
    date: string;
    hovers: { tile: string; gain: string; offset: string; origin: string; date: string };
}

/** `devicetree`: the sensor's gain and offset in the setup's devicetree; `node`: what the board publishes; `linked`:
 *  a board's calibration was read (a sensor missing from it is not published). */
export function sensorTile(name: string, devicetree: { gain: number; offset: number }, node: SensorNode | undefined,
    linked: boolean, unlinked = "the devicetree's defaults: no board linked"): SensorTile {
    const tile = `Click: calibrate ${name} with Calibrate sensors`;
    if (!node) {
        return linked
            ? { name, state: 'off', origin: '—', date: '--/--', hovers: { tile: 'Not published by the board', gain: `gain ${number(devicetree.gain)}: not published by the board`,
                offset: `offset ${number(devicetree.offset)}: not published by the board`, origin: 'The board does not publish this sensor', date: 'Not published' } }
            : { name, state: 'core', origin: 'Core', date: '--/--', hovers: { tile, gain: `gain ${number(devicetree.gain)} · Core default`,
                offset: `offset ${number(devicetree.offset)} · Core default`, origin: capital(unlinked), date: 'Not read from a board' } };
    }
    const origin = originSentence(node);
    const status = node.rStatus && !node.rStatus.startsWith('in use') && node.rStatus !== origin && !node.rStatus.startsWith('none stored')
        ? `\n${capital(node.rStatus)}` : '';
    if (node.rOrigin === 'devicetree') {
        return { name, state: 'core', origin: 'Core', date: '--/--', hovers: { tile, gain: `gain ${number(node.rGain)} · Core default`,
            offset: `offset ${number(node.rOffset)} · Core default`, origin: capital(origin) + status, date: 'Never calibrated' } };
    }
    const date = node.rDate ? dayMonth(node.rDate) : '--/--';
    return { name, state: 'board', origin: node.rOrigin === 'factory' ? 'Factory' : 'Board', date, hovers: { tile,
        gain: `gain ${number(node.rGain)} · Core default ${number(node.rDefaultGain)}`,
        offset: `offset ${number(node.rOffset)} · Core default ${number(node.rDefaultOffset)}`,
        origin: (node.rOrigin === 'unknown' ? capital(origin) : `Stored on this board, ${origin}`) + status, date: node.rDate ? capital(origin) : 'No date stored' } };
}

/** "09/12" */
function dayMonth(iso: string): string {
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
    return m ? `${m[2]}/${m[1]}` : iso;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function shortDate(iso: string): string {
    const date = new Date(`${iso}T12:00:00`);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export const number = (value: number, digits = 4): string => Number(value.toPrecision(digits)).toString().replace('-', '−');

/** "3, 6 and 9" */
const volts = (values: number[]): string => values.map(v => number(v)).join(', ').replace(/, (?=[^,]*$)/, ' and ');

/**
 * Frame 36 (W15): the power dialog in four short lines, asked for the points and again for the witness point (frame 39):
 * the live readings and the load, which the checklist has passed (✓), the points, and Stop.
 */
export function powerDialog(row: CalibrationRow, phase: 'points' | 'witness', readings: string): { title: string; msg: string; ok: string } {
    const points = phase === 'points' ? (row.points ?? []) : [row.witness ?? 0];
    const load = row.load_ohm !== undefined ? `${number(row.load_ohm)} Ω on ${row.port}${row.load_W !== undefined ? `, rated ${number(row.load_W)} W` : ''} ✓` : '';
    return {
        title: phase === 'points' ? `Switch on to calibrate ${row.label}?` : `Switch on for the witness point of ${row.label}?`,
        msg: [readings && `${readings} ✓`, load, phase === 'points' ? `Points ${volts(points)} V.` : `Point ${volts(points)} V.`,
            'Stop works at any time.'].filter(Boolean).join('\n'),
        ok: 'Switch on',
    };
}

/** Frame 38 (W15): the store dialog in three lines; what happens after (the restart) is step 5's. */
export function storeDialog(_row: CalibrationRow): { title: string; msg: string; ok: string; cancel: string } {
    return {
        title: 'Store on the board?',
        msg: ['The converter is off.', 'Keep the USB cable in for 2 s.', 'The old values stay in the record.'].join('\n'),
        ok: 'Store',
        cancel: 'Not now',
    };
}

/** One number of frame 39's cases: green when it passes, red when not, grey while not measured. */
export interface CheckCase { value: string; ok?: boolean }

/** The three checks of frame 39, each with what was expected and what was found, and its two cases (W15). */
export interface WitnessCheck { name: string; expected: string; found: string; ok?: boolean; cases: [CheckCase, CheckCase] }

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const pair = (gain: number, offset: number) => `${number(gain)} · ${number(offset)}`;

export function readBackCheck(gain: number, offset: number, node: SensorNode): WitnessCheck {
    return { name: 'Read back from the board\'s memory', expected: pair(gain, offset), found: pair(node.wGain, node.wOffset),
        ok: close(node.wGain, gain) && close(node.wOffset, offset),
        cases: [{ value: number(node.wGain), ok: close(node.wGain, gain) }, { value: number(node.wOffset), ok: close(node.wOffset, offset) }] };
}

export function restartCheck(gain: number, offset: number, node: SensorNode): WitnessCheck {
    return { name: 'Board restarted, values in use', expected: pair(gain, offset), found: pair(node.rGain, node.rOffset),
        ok: close(node.rGain, gain) && close(node.rOffset, offset),
        cases: [{ value: number(node.rGain), ok: close(node.rGain, gain) }, { value: number(node.rOffset), ok: close(node.rOffset, offset) }] };
}

export function witnessCheck(volts: number, point?: CalibrationPoint, ok?: boolean, tolerance = LINE_TOLERANCE_V): WitnessCheck {
    return {
        name: `A new point, ${number(volts)} V: your meter / the board within ${tolerance.toFixed(2)} V`,
        expected: `within ${tolerance.toFixed(2)} V`,
        found: point ? `${number(point.meter)} / ${point.board.toFixed(2)} V · ${Math.abs(point.board - point.meter).toFixed(2)} V` : '—',
        ok,
        cases: point ? [{ value: `${point.meter.toFixed(2)} V`, ok }, { value: `${point.board.toFixed(2)} V`, ok }] : [{ value: '—' }, { value: '—' }],
    };
}

/** W10's bench session: points too close in ADC counts set only the offset; the person learns why and what helps. */
export function offsetOnlyLines(spanCounts: number): string[] {
    return [`The points span ${Math.round(spanCounts)} counts: too close to set the gain.`, 'Only the offset is corrected.',
        'A higher rating on the resistor lets the points go higher.'];
}

/** The sentence after a failed check (frame 39). */
export function failedSentence(check: WitnessCheck, label: string): string {
    return `The check "${check.name}" failed (expected ${check.expected}, found ${check.found}). The old values of ${label} are back on `
        + 'the board, used from its restart; the record keeps both.';
}
