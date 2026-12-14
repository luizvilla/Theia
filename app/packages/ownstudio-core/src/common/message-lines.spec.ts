// SPDX-License-Identifier: LGPL-2.1-only
// Luiz, W10's bench session (2026-12-14): a message is read in short lines, one sentence each, never wider than a third of the window.
import * as assert from 'assert';
import { test } from 'node:test';
import { messageLines } from './message-lines.js';

test('one sentence per line: the power dialog of the bench session', () => {
    const msg = '23.8 V measured, canvas 24 V (within 10 %). LOW1 0.6 V, inside 70 V / 7 A. 10 Ω on LOW1. It makes 2, 3.5 and 5 V on LOW1, '
        + 'one after the other, with the control loop off: the duty is set directly, so the board\'s own error cannot correct itself. '
        + 'Stop switches it off at any time; it goes off on its own after the last point.';
    assert.deepStrictEqual(messageLines(msg), [
        '23.8 V measured, canvas 24 V (within 10 %).',
        'LOW1 0.6 V, inside 70 V / 7 A.',
        '10 Ω on LOW1.',
        'It makes 2, 3.5 and 5 V on LOW1, one after the other, with the control loop off: the duty is set directly, so the board\'s own error cannot correct itself.',
        'Stop switches it off at any time; it goes off on its own after the last point.',
    ]);
});

test('numbers, versions, file names and lower-case words after a full stop do not break a line', () => {
    assert.deepStrictEqual(messageLines('Duty 0.083 on Twist 1.4.2, see main.cpp. e.g. this stays.'), ['Duty 0.083 on Twist 1.4.2, see main.cpp. e.g. this stays.']);
    assert.deepStrictEqual(messageLines('Upload it? "Twist" restarts.'), ['Upload it?', '"Twist" restarts.']);
    assert.deepStrictEqual(messageLines('First line.\nSecond.'), ['First line.', 'Second.']);
    assert.deepStrictEqual(messageLines(''), []);
});
