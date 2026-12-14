// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W6 (#92, frames 35-39): calibrate sensors. The board keeps its calibration (Q266) and publishes it in
// its Sensors group, one sub-group per devicetree sensor (W9, decision log note on Q296); the procedure is
// ownstudio_lab/calibration.py, in two runs on the board, each asked with the power dialog; between them the
// correction is stored with the power off, read back, and the board restarted.
import type { ProcedureInfo } from './procedure-protocol.js';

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
    /** Why it cannot be calibrated now. */
    reason?: string;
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

/** W9 (Q296): a sensor's line in the measurement block's Inspector: the calibration in use, where it comes from, and
 *  the board's status when it adds something (a store waiting for the restart). */
export function calibrationLine(node: SensorNode): string {
    const origin = originSentence(node);
    const status = node.rStatus && !node.rStatus.startsWith('in use') && node.rStatus !== origin
        && !node.rStatus.startsWith('none stored') ? ` · ${node.rStatus}` : '';
    return `gain ${number(node.rGain)} · offset ${number(node.rOffset)} · ${origin}${status}`;
}

export function shortDate(iso: string): string {
    const date = new Date(`${iso}T12:00:00`);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export const number = (value: number, digits = 4): string => Number(value.toPrecision(digits)).toString().replace('-', '−');

/** Frame 36: the power dialog, asked for the points and again for the witness point (frame 39). */
export function powerDialog(row: CalibrationRow, phase: 'points' | 'witness', checklist: string): { title: string; msg: string; ok: string } {
    const points = phase === 'points' ? (row.points ?? []) : [row.witness ?? 0];
    const volts = points.map(v => `${number(v)}`).join(points.length > 2 ? ', ' : ' and ').replace(/, (?=[^,]*$)/, ' and ');
    return {
        title: phase === 'points' ? `Switch the converter on to calibrate ${row.label}?` : `Switch the converter on for the witness point of ${row.label}?`,
        msg: `${checklist} It makes ${volts} V on ${row.port}${phase === 'points' ? ', one after the other,' : ''} with the control loop off: `
            + 'the duty is set directly, so the board\'s own error cannot correct itself. '
            + `${row.load ? `${row.load}. ` : ''}Stop switches it off at any time; it goes off on its own after the last point.`,
        ok: 'Switch on',
    };
}

/** Frame 38: the store dialog. */
export function storeDialog(row: CalibrationRow): { title: string; msg: string; ok: string; cancel: string } {
    return {
        title: 'Store the correction on the board?',
        msg: `The converter is already off: the board never writes its memory while it switches. Keep the USB cable in for 2 s. `
            + `The old values of ${row.label} are kept in the record, so they can be restored. The board uses the new ones after a restart, `
            + 'which the witness check does next.',
        ok: 'Store on the board',
        cancel: 'Not now',
    };
}

/** The three checks of frame 39, each with what was expected and what was found. */
export interface WitnessCheck { name: string; expected: string; found: string; ok?: boolean }

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const pair = (gain: number, offset: number) => `${number(gain)} · ${number(offset)}`;

export function readBackCheck(gain: number, offset: number, node: SensorNode): WitnessCheck {
    return { name: 'Read back from the board\'s memory', expected: pair(gain, offset), found: pair(node.wGain, node.wOffset),
        ok: close(node.wGain, gain) && close(node.wOffset, offset) };
}

export function restartCheck(gain: number, offset: number, node: SensorNode): WitnessCheck {
    return { name: 'Board restarted, values in use', expected: pair(gain, offset), found: pair(node.rGain, node.rOffset),
        ok: close(node.rGain, gain) && close(node.rOffset, offset) };
}

export function witnessCheck(volts: number, point?: CalibrationPoint, ok?: boolean, tolerance = LINE_TOLERANCE_V): WitnessCheck {
    return {
        name: `A new point, ${number(volts)} V: your meter / the board within ${tolerance.toFixed(2)} V`,
        expected: `within ${tolerance.toFixed(2)} V`,
        found: point ? `${number(point.meter)} / ${point.board.toFixed(2)} V · ${Math.abs(point.board - point.meter).toFixed(2)} V` : '—',
        ok,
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
