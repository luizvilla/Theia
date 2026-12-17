// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, frame 73): the names an agent points at, and where the bubble goes.
import * as assert from 'assert';
import { test } from 'node:test';
import { bubbleAt, findTarget, pointerTargets, unknownName } from './pointer.js';

const parts = {
    checks: [{ id: 'bench', label: 'Bench' }, { id: 'firmware', label: 'Firmware' }],
    simulation: [{ id: 'plant', label: 'Plant' }],
    blocks: [{ id: 'source', label: 'DC source' }, { id: 'board', label: 'Twist 1.4.2' }, { id: 'r1', label: 'Resistor' }, { id: 'r2', label: 'Resistor' }],
};

test('K3: the fixed kinds: panels, the timeline, Run, checklist lines, canvas blocks', () => {
    const names = pointerTargets(parts).map(t => t.name);
    assert.deepStrictEqual(names, ['Design', 'Code', 'Lab', 'Parts', 'Inspector', 'AI', 'Canvas', 'Terminal', 'Build output', 'Timing', 'Timeline',
        'Run on the board', 'Run on the simulator', 'Bench', 'Firmware', 'Simulation Plant', 'DC source', 'Twist 1.4.2', 'Resistor', 'Resistor 2']);
});

test('K3: a name in any case, trailing punctuation ignored; "Run" is the board\'s', () => {
    const targets = pointerTargets(parts);
    assert.deepStrictEqual(findTarget(targets, 'firmware.'), { name: 'Firmware', kind: 'check', list: 'experiment', id: 'firmware' });
    assert.deepStrictEqual(findTarget(targets, ' resistor  2 '), { name: 'Resistor 2', kind: 'block', id: 'r2' });
    assert.deepStrictEqual(findTarget(targets, 'Run'), { name: 'Run on the board', kind: 'run', list: 'experiment' });
    assert.deepStrictEqual(findTarget(targets, 'ai'), { name: 'AI', kind: 'panel', widgetId: 'chat-view-widget' });
    assert.strictEqual(findTarget(targets, 'the power switch'), undefined);
    assert.match(unknownName(targets, 'the power switch'), /^No "the power switch" in the window\. Names: Design, Code, .*Resistor 2\.$/);
});

test('K3: a block named like a panel does not hide the panel', () => {
    const targets = pointerTargets({ checks: [], simulation: [], blocks: [{ id: 'x', label: 'Lab' }] });
    assert.strictEqual(targets.filter(t => t.name === 'Lab').length, 1);
    assert.strictEqual(findTarget(targets, 'Lab')?.kind, 'workbench');
});

test('K3: the bubble goes right of the part, else left, else below, inside the window', () => {
    const view = { width: 1280, height: 720 };
    const bubble = { width: 230, height: 40 };
    assert.deepStrictEqual(bubbleAt({ left: 50, top: 110, width: 160, height: 20 }, bubble, view), { left: 220, top: 110 });
    assert.deepStrictEqual(bubbleAt({ left: 1040, top: 100, width: 230, height: 30 }, bubble, view), { left: 800, top: 100 });
    assert.deepStrictEqual(bubbleAt({ left: 0, top: 690, width: 1280, height: 24 }, bubble, view), { left: 4, top: 640 });
    assert.deepStrictEqual(bubbleAt({ left: 0, top: 100, width: 1280, height: 30 }, bubble, view), { left: 4, top: 140 });
});
