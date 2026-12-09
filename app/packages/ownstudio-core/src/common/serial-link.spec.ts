// SPDX-License-Identifier: LGPL-2.1-only
import * as assert from 'assert';
import { test } from 'node:test';
import { Canvas } from './canvas-model.js';
import { SerialCommand } from './board-protocol.js';
import { commandLabel, markQuestion, markSentence, moved, powerConditions, powerQuestion } from './serial-link.js';

const canvas: Canvas = {
    nodes: [
        { id: 'source', part: 'dc-source', values: { voltage: 30, limit: 1 } },
        { id: 'board', part: 'twist' },
        { id: 'load', part: 'resistor', values: { ohm: 10 } },
    ],
    wires: [
        { from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
        { from: { node: 'board', port: 'LOW1' }, to: { node: 'load', port: 'in' } },
    ],
};
const p: SerialCommand = { send: 'p', text: 'power mode', kind: 'power', marked_by: 'list' };

test('a power command names the bench on the canvas, and asks', () => {
    const conditions = powerConditions(canvas, 1);
    assert.deepEqual(conditions, { blocker: undefined, conditions: '30 V on HIGH, 10 Ω on LOW1' });
    const question = powerQuestion(p, conditions);
    assert.equal(question.title, 'Send "p"? It switches the converter on.');
    assert.equal(question.msg, 'The bench on the canvas: 30 V on HIGH, 10 Ω on LOW1. Check it is wired so before sending. '
        + 'The example says: "power mode". Agents of the AI tab never send characters.');
    assert.equal(question.ok, 'Send p');
});

test('no board, several boards, no source or no load blocks a power command', () => {
    assert.equal(powerConditions(canvas, 0).blocker, 'No board is plugged in.');
    assert.match(powerConditions(canvas, 2).blocker!, /Several boards/);
    assert.match(powerConditions({ ...canvas, wires: canvas.wires.slice(1) }, 1).blocker!, /no DC source on HIGH/);
    assert.match(powerConditions({ ...canvas, wires: canvas.wires.slice(0, 1) }, 1).blocker!, /no load on LOW1 or LOW2/);
});

test('marks: the question asked once, the button\'s sentence, the label, the order after a drag', () => {
    const x: SerialCommand = { send: 'x', text: '', kind: 'unmarked', marked_by: null };
    assert.equal(markQuestion(x).title, 'Does "x" switch the converter on?');
    assert.equal(markSentence(p), 'Switches the converter on (OwnStudio\'s list): asks every time');
    assert.equal(markSentence({ ...p, kind: 'safe', marked_by: 'person' }), 'Does not switch the converter on (your mark): sent at once');
    assert.equal(markSentence(x), 'Not marked yet: asks once whether it switches the converter on');
    assert.equal(commandLabel(p), 'p · power mode');
    assert.deepEqual(moved(['h', 'i', 'p', 'u'], 2, 0), ['p', 'h', 'i', 'u']);
    assert.deepEqual(moved(['h', 'i', 'p', 'u'], 0, 4), ['i', 'p', 'u', 'h']);
    assert.deepEqual(moved(['h', 'i', 'p', 'u'], 1, 3), ['h', 'p', 'i', 'u']);
});
