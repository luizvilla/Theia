// SPDX-License-Identifier: LGPL-2.1-only
// W6 (#92, frames 35-39): the calibration's sentences and the witness checks.
import * as assert from 'assert';
import { test } from 'node:test';
import { CalibrationRow, SensorNode, calibrationInfo, calibrationLine, originSentence, offsetOnlyLines, powerDialog, readBackCheck, restartCheck, storeDialog, witnessCheck } from './calibration.js';

const row: CalibrationRow = { sensor: 'V1_LOW', label: 'V_LOW1', object: 'Measurements/rV1Low_V', port: 'LOW1', kind: 'voltage',
    meter: 'a voltmeter across LOW1', points: [3, 6, 9], witness: 7.5, load: '33 Ω on LOW1, 2.5 W at most', load_ohm: 33, load_W: 5,
    needs: { sources: [{ port: 'HIGH' }], loads: [{ port: 'LOW1', kind: 'resistor' }], instruments: [{ kind: 'voltmeter', port: 'LOW1' }] } };
const node = (over: Partial<SensorNode> = {}): SensorNode => ({ rGain: 0.045, rOffset: -92.203, rDefaultGain: 0.045, rDefaultOffset: -92.203,
    rOrigin: 'devicetree', rDate: '', rStatus: 'none stored', wGain: 0.045, wOffset: -92.203, wDate: '', ...over });

test('frame 36 (W15): the power dialog in four short lines; asked again for the witness point', () => {
    const points = powerDialog(row, 'points', 'HIGH 29.9 V, LOW1 −0.4 V');
    assert.strictEqual(points.title, 'Switch on to calibrate V_LOW1?');
    assert.deepStrictEqual(points.msg.split('\n'), ['HIGH 29.9 V, LOW1 −0.4 V ✓', '33 Ω on LOW1, rated 5 W ✓', 'Points 3, 6 and 9 V.', 'Stop works at any time.']);
    assert.strictEqual(points.ok, 'Switch on');
    const witness = powerDialog(row, 'witness', '');
    assert.strictEqual(witness.title, 'Switch on for the witness point of V_LOW1?');
    assert.deepStrictEqual(witness.msg.split('\n'), ['33 Ω on LOW1, rated 5 W ✓', 'Point 7.5 V.', 'Stop works at any time.']);
});

test('frame 38 (W15): the store dialog in three lines, no marks', () => {
    const d = storeDialog(row);
    assert.strictEqual(d.title, 'Store on the board?');
    assert.deepStrictEqual(d.msg.split('\n'), ['The converter is off.', 'Keep the USB cable in for 2 s.', 'The old values stay in the record.']);
    assert.doesNotMatch(d.msg, /✓/);
    assert.deepStrictEqual([d.cancel, d.ok], ['Not now', 'Store']);
});

test('W15 (ADR 0039): the calibration of one sensor carries its needs to the checklist', () => {
    assert.deepStrictEqual(calibrationInfo(row).needs, row.needs);
});

test('frames 35 and 39: where a calibration comes from', () => {
    assert.strictEqual(originSentence(node()), 'Core defaults, never calibrated');
    assert.match(originSentence(node({ rOrigin: 'user', rDate: '2026-12-08' })), /^calibrated 08 Dec/);
    assert.strictEqual(originSentence(undefined), 'not read from the board');
});

test('frame 39: read back, restarted, a new point within 0.05 V', () => {
    assert.strictEqual(readBackCheck(0.0437, -89.1, node({ wGain: 0.0437, wOffset: -89.1 })).ok, true);
    assert.strictEqual(restartCheck(0.0437, -89.1, node()).ok, false);      // still the devicetree's in use: not restarted
    assert.strictEqual(witnessCheck(7.5, { volts: 7.5, duty: 0.251, meter: 7.53, board: 7.52 }, true).found, '7.53 / 7.52 V · 0.01 V');
    assert.strictEqual(witnessCheck(7.5).found, '—');
    // W15: each check as two cases, green when it passes, red when not
    assert.deepStrictEqual(readBackCheck(0.0437, -89.1, node({ wGain: 0.0437, wOffset: -89 })).cases,
        [{ value: '0.0437', ok: true }, { value: '−89', ok: false }]);
    assert.deepStrictEqual(witnessCheck(7.5, { volts: 7.5, duty: 0.251, meter: 7.5, board: 7.48 }, true).cases,
        [{ value: '7.50 V', ok: true }, { value: '7.48 V', ok: true }]);
});

test('W9: a calibration stored before the metadata, and one made for another sensor, are said as such', () => {
    assert.strictEqual(originSentence(node({ rOrigin: 'unknown', rStatus: "in use, no metadata: probably the factory's" })),
        "stored before calibration metadata: probably the factory's");
    assert.strictEqual(originSentence(node({ rStatus: "made for another sensor: the devicetree's in use" })),
        "made for another sensor: the devicetree's in use");
    assert.strictEqual(originSentence(node({ rOrigin: 'factory', rDate: '' })), 'calibrated at the factory');
});

test('W9 (Q296): the Inspector line of a sensor from its Sensors node', () => {
    assert.strictEqual(calibrationLine(node({ rGain: 0.044219, rOffset: -87.9264, rOrigin: 'user', rDate: '2026-12-11', rStatus: 'in use' })),
        'gain 0.04422 · offset −87.93 · calibrated 11 Dec');
    assert.strictEqual(calibrationLine(node()), 'gain 0.045 · offset −92.2 · Core defaults, never calibrated');
    assert.strictEqual(calibrationLine(node({ rStatus: "made for another sensor: the devicetree's in use" })),
        "gain 0.045 · offset −92.2 · made for another sensor: the devicetree's in use");
    // A store waits for the restart: the status says so.
    assert.strictEqual(calibrationLine(node({ rOrigin: 'unknown', rStatus: 'stored: in use after a restart' })),
        "gain 0.045 · offset −92.2 · stored before calibration metadata: probably the factory's · stored: in use after a restart");
});

test('W10 bench session: the witness check names the tolerance the board gave (2 counts), and an offset-only correction says why', () => {
    assert.strictEqual(witnessCheck(4, { volts: 4, duty: 0.167, meter: 3.369, board: 3.3658 }, true, 0.09).expected, 'within 0.09 V');
    assert.strictEqual(witnessCheck(4).expected, 'within 0.05 V');
    assert.deepStrictEqual(offsetOnlyLines(52.4), ['The points span 52 counts: too close to set the gain.', 'Only the offset is corrected.',
        'A higher rating on the resistor lets the points go higher.']);
});
