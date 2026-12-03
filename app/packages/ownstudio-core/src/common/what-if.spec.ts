// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { boardHardware, whatIfs, whatIfSentence } from './what-if.js';

const own = boardHardware({ hardware: { inductance_H: 33e-6, capacitance_F: 14.1e-6 } });

test('V3: the board\'s own values are no what-if', () => {
    assert.deepEqual(own, { inductance_H: 33e-6, capacitance_F: 14.1e-6 });
    assert.deepEqual(whatIfs(undefined, own), []);
    assert.deepEqual(whatIfs({ inductance_H: 33e-6, capacitance_F: 14.1e-6 }, own), []);
    assert.deepEqual(whatIfs({ inductance_H: 33.0000001e-6 }, own), []);
});

test('V3: another value is a what-if, named with the board\'s', () => {
    const found = whatIfs({ inductance_H: 83.1e-6, capacitance_F: 14.1e-6 }, own);
    assert.deepEqual(found.map(w => [w.key, w.value, w.board]), [['inductance_H', 83.1e-6, 33e-6]]);
    assert.equal(whatIfSentence(found), 'L 83.1 µH (the board has 33 µH)');
    assert.equal(whatIfSentence(whatIfs({ inductance_H: 47e-6, capacitance_F: 22e-6 }, own)),
        'L 47 µH (the board has 33 µH), C 22 µF (the board has 14.1 µF)');
});

test('V3: a board without hardware values has no what-if', () => {
    assert.deepEqual(boardHardware(undefined), {});
    assert.deepEqual(boardHardware({ hardware: { inductance_H: 'x' } }), {});
    assert.deepEqual(whatIfs({ inductance_H: 83.1e-6 }, {}), []);
});
