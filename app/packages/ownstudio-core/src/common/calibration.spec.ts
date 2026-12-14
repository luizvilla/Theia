// SPDX-License-Identifier: LGPL-2.1-only
// W6 (#92, frames 35-39): the calibration's sentences and the witness checks.
import * as assert from 'assert';
import { test } from 'node:test';
import { CalibrationRow, SensorNode, calibrationLine, originSentence, offsetOnlyLines, powerDialog, readBackCheck, restartCheck, witnessCheck } from './calibration.js';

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
