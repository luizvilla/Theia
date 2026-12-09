// SPDX-License-Identifier: LGPL-2.1-only
// W6 (#92, frames 35-39): the calibration's sentences and the witness checks.
import * as assert from 'assert';
import { test } from 'node:test';
import { CalibrationRow, SensorNode, originSentence, powerDialog, readBackCheck, restartCheck, witnessCheck } from './calibration.js';

const row: CalibrationRow = { sensor: 'V1_LOW', label: 'V_LOW1', object: 'Measurements/rV1Low_V', port: 'LOW1', kind: 'voltage',
    meter: 'a voltmeter across LOW1', points: [3, 6, 9], witness: 7.5, load: '33 Ω on LOW1, 2.5 W at most' };
const node = (over: Partial<SensorNode> = {}): SensorNode => ({ rGain: 0.045, rOffset: -92.203, rDefaultGain: 0.045, rDefaultOffset: -92.203,
    rOrigin: 'devicetree', rDate: '', rStatus: 'none stored', wGain: 0.045, wOffset: -92.203, wDate: '', ...over });

test('frame 36: the power dialog names the points, the loop off and the load; asked again for the witness point', () => {
    const points = powerDialog(row, 'points', 'Board TWIST.');
    assert.strictEqual(points.title, 'Switch the converter on to calibrate V_LOW1?');
    assert.match(points.msg, /^Board TWIST\. It makes 3, 6 and 9 V on LOW1, one after the other, with the control loop off/);
    assert.match(points.msg, /33 Ω on LOW1, 2\.5 W at most\./);
    const witness = powerDialog(row, 'witness', '');
    assert.strictEqual(witness.title, 'Switch the converter on for the witness point of V_LOW1?');
    assert.match(witness.msg, /It makes 7\.5 V on LOW1 with the control loop off/);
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
});
