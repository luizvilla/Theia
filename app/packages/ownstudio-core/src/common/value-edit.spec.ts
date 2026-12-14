// SPDX-License-Identifier: LGPL-2.1-only
// V4 (frame 17, Q257): a value typed in the Inspector or on a node: units understood, the board's
// ratings enforced with a reason, an unusual value accepted with a remark.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { Canvas } from './canvas-model.js';
import { checkValue, loadPower, parseValue, valueSummary } from './value-edit.js';

const ratings = {
    HIGH: { voltage: { sensor: 'V_HIGH', low: 10, high: 100 }, current: { sensor: 'I_HIGH', low: -7, high: 7 } },
    LOW1: { voltage: { sensor: 'V1_LOW', low: -10, high: 70 }, current: { sensor: 'I1_LOW', low: -7, high: 7 } },
    LOW2: { voltage: { sensor: 'V2_LOW', low: -10, high: 70 }, current: { sensor: 'I2_LOW', low: -7, high: 7 } },
};
const canvas: Canvas = {
    nodes: [
        { id: 'board', part: 'twist' },
        { id: 'dc-source', part: 'dc-source', values: { voltage: 30, limit: 1 } },
        { id: 'resistor', part: 'resistor', values: { ohm: 10 } },
        { id: 'resistor-2', part: 'resistor', values: { ohm: 33 } },
        { id: 'resistor-3', part: 'resistor', values: { ohm: 33 } },
    ],
    wires: [
        { from: { node: 'dc-source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
        { from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } },
        { from: { node: 'resistor-2', port: 'in' }, to: { node: 'board', port: 'LOW2' } },
    ],
};
const check = (node: string, key: string, text: string) => checkValue(canvas, node, key, text, { ratings, boardLabel: 'Twist' });

test('units are understood: 8k2, 4R7, 33u, 100n, with or without the unit', () => {
    for (const [text, unit, value] of [
        ['8k2', 'Ω', 8200], ['8.2k', 'Ω', 8200], ['8.2 kΩ', 'Ω', 8200], ['4R7', 'Ω', 4.7], ['4r7', 'Ω', 4.7], ['2M2', 'Ω', 2.2e6],
        ['10', 'Ω', 10], ['10 ohm', 'Ω', 10], ['1e3', 'Ω', 1000], ['30', 'V', 30], ['30 V', 'V', 30], ['29,5', 'V', 29.5],
        ['1.5A', 'A', 1.5], ['500m', 'A', 0.5], ['33u', 'H', 33e-6], ['33 µH', 'H', 33e-6], ['100n', 'F', 100e-9],
    ] as const) {
        const got = parseValue(text, unit);
        assert.ok(typeof got === 'number' && Math.abs(got - value) <= value * 1e-9, `${text} → ${JSON.stringify(got)}, expected ${value}`);
    }
});

test('what is not a value is refused, with what to type', () => {
    assert.deepEqual(parseValue('abc', 'Ω'), { reason: '"abc" is not a value. Type a number such as 33, 8k2 or 4R7.' });
    assert.deepEqual(parseValue('', 'V'), { reason: 'Type a value, such as 30 or 29.5.' });
    assert.deepEqual(parseValue('30 A', 'V'), { reason: '30 A is a current; this value is in volts.' });
    assert.deepEqual(parseValue('8k2 V', 'Ω'), { reason: '8k2 V is a voltage; this value is in ohms.' });
});

test('frame 17: 120 V is above the HIGH rating and is refused; the value stays', () => {
    assert.deepEqual(check('dc-source', 'voltage', '120'),
        { ok: false, reason: '120 V is above the Twist\'s HIGH rating of 100 V. The value stays 30 V.' });
    assert.deepEqual(check('dc-source', 'voltage', '5'),
        { ok: false, reason: '5 V is below the 10 V the Twist needs on HIGH to run. The value stays 30 V.' });
    assert.deepEqual(check('dc-source', 'voltage', '0'), { ok: false, reason: 'The source needs a voltage above 0 V. The value stays 30 V.' });
    assert.deepEqual(check('dc-source', 'voltage', '-3'), { ok: false, reason: 'The source needs a voltage above 0 V. The value stays 30 V.' });
});

test('a source in range is accepted; below the 12 V output, with a remark', () => {
    assert.deepEqual(check('dc-source', 'voltage', '48'), { ok: true, value: 48 });
    assert.deepEqual(check('dc-source', 'voltage', '11'),
        { ok: true, value: 11, remark: '11 V: accepted. Below 12 V the buck cannot reach its 12 V output.' });
});

test('the source limit: above HIGH\'s current rating refused, zero refused, very small accepted with a remark', () => {
    assert.deepEqual(check('dc-source', 'limit', '10'), { ok: false, reason: '10 A is above the Twist\'s HIGH rating of 7 A. The value stays 1 A.' });
    assert.deepEqual(check('dc-source', 'limit', '0'), { ok: false, reason: 'The source needs a current limit above 0 A. The value stays 1 A.' });
    assert.deepEqual(check('dc-source', 'limit', '2.5'), { ok: true, value: 2.5 });
    assert.deepEqual(check('dc-source', 'limit', '50m'),
        { ok: true, value: 0.05, remark: '50 mA: accepted. A limit this low may stop the source before the output reaches 12 V.' });
});

test('frame 17: a resistor is checked against its port\'s rating at 12 V; a light load is accepted with a remark', () => {
    assert.deepEqual(check('resistor', 'ohm', '8k2'),
        { ok: true, value: 8200, remark: '8.2 kΩ: the load would take 17.6 mW. Accepted; a load this light may not discharge LOW1.' });
    assert.deepEqual(check('resistor', 'ohm', '1'),
        { ok: false, reason: '1 Ω would draw 12 A from LOW1 at 12 V, above its 7 A rating. The value stays 10 Ω.' });
    assert.deepEqual(check('resistor-2', 'ohm', '1R5'),
        { ok: false, reason: '1.5 Ω would draw 8 A from LOW2 at 12 V, above its 7 A rating. The value stays 33 Ω.' });
    assert.deepEqual(check('resistor', 'ohm', '0'), { ok: false, reason: 'A resistor needs a value above 0 Ω. The value stays 10 Ω.' });
    assert.deepEqual(check('resistor', 'ohm', '4R7'), { ok: true, value: 4.7 });
    // A spare resistor, wired to nothing yet, is held to the LOW rating it would get.
    assert.deepEqual(check('resistor-3', 'ohm', '1'),
        { ok: false, reason: '1 Ω would draw 12 A from LOW1 or LOW2 at 12 V, above its 7 A rating. The value stays 33 Ω.' });
});

test('without ratings (no board definition yet) only the sign is checked', () => {
    assert.deepEqual(checkValue(canvas, 'dc-source', 'voltage', '120', {}), { ok: true, value: 120 });
    assert.deepEqual(checkValue(canvas, 'resistor', 'ohm', '-1', {}).ok, false);
});

test('the power a load takes at 12 V, and what the timeline says', () => {
    assert.equal(loadPower(8200), 12 * 12 / 8200);
    assert.equal(valueSummary(canvas, 'resistor', 'ohm', 8200), 'Resistor 10 Ω → 8.2 kΩ');
    assert.equal(valueSummary(canvas, 'dc-source', 'voltage', 48), 'DC source voltage 30 V → 48 V');
});

test('W6 (W10 bench session): a resistor has a power rating, in watts; a rating below what it takes at 12 V is accepted with a remark', () => {
    assert.deepEqual(check('resistor', 'watt', '80 W'), { ok: true, value: 80 });
    assert.deepEqual(check('resistor', 'watt', '80'), { ok: true, value: 80 });
    assert.equal(check('resistor', 'watt', '0').ok, false);
    const low = check('resistor', 'watt', '5');
    assert.ok(low.ok && /14\.4 W/.test(low.remark ?? '') && /5 W/.test(low.remark ?? ''), JSON.stringify(low));
    assert.equal(check('resistor', 'watt', '12 V').ok, false);
});
