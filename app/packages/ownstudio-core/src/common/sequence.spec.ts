// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
    PROTOTYPE_PALETTE, PROTOTYPE_SEQUENCE, dump, fromWorkspaceState, hasPower, tokens, toWorkspaceState
} from './sequence.js';

// As the prototype's state panel prints it (docs/design/prototype-blockly-levels.html, dump()).
const PROTOTYPE_TREE = `▼ Setup check
  ▼ With the power on
    · Set reference to 12 V
    · Wait 200 ms
    ▼ For each I_load in 2 A, 4 A
      · Load on LOW1: set current to I_load
      · Capture V_LOW1 I_LOW1
    ▲ End of the loop
    · Monitor V_HIGH while it runs
    · Ask: "Load back to 2 A?"
  ▲ Power off
▲ Report: three curves per step
`;

test('the tree prints as the prototype prints it', () => {
    assert.equal(dump(PROTOTYPE_SEQUENCE), PROTOTYPE_TREE);
});

test('a sentence is words and chips', () => {
    assert.deepEqual(tokens('For each {x:I_load} in {v:2 A, 4 A}'),
        [{ text: 'For each' }, { chip: 'x', text: 'I_load' }, { text: 'in' }, { chip: 'v', text: '2 A, 4 A' }]);
    assert.deepEqual(tokens('Capture {c:V_LOW1} {c:I_LOW1}'),
        [{ text: 'Capture' }, { chip: 'c', text: 'V_LOW1' }, { chip: 'c', text: 'I_LOW1' }]);
    assert.deepEqual(tokens('Ask: {v:"Probe on?"}'), [{ text: 'Ask:' }, { chip: 'v', text: '"Probe on?"' }]);
});

test('the .blockly file gives back the same tree', () => {
    const state = toWorkspaceState(PROTOTYPE_SEQUENCE);
    const top = state.blocks!.blocks[0];
    assert.equal(top.type, 'ownstudio_seq');
    assert.equal(top.deletable, false);
    assert.equal(top.movable, false);
    assert.equal(dump(fromWorkspaceState(JSON.parse(JSON.stringify(state)))), PROTOTYPE_TREE);
});

test('blocks left beside the sequence are not part of it', () => {
    const state = toWorkspaceState(PROTOTYPE_SEQUENCE);
    state.blocks!.blocks.unshift({ type: 'ownstudio_wait', extraState: { text: 'Wait {v:1 s}' }, x: 400, y: 0 });
    assert.equal(dump(fromWorkspaceState(state)), PROTOTYPE_TREE);
    assert.throws(() => fromWorkspaceState({ blocks: { languageVersion: 0, blocks: [] } }), /no sequence/);
    assert.throws(() => fromWorkspaceState({ blocks: { languageVersion: 0, blocks: [{ type: 'controls_if' }] } }), /not a sequence block/);
});

test('power: the palette has one, the sequence holds one', () => {
    assert.equal(hasPower(PROTOTYPE_SEQUENCE), true);
    assert.deepEqual(PROTOTYPE_PALETTE.filter(hasPower).map(n => n.text), ['With the power on']);
});
