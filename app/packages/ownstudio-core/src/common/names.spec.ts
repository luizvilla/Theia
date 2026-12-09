// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { CodeReading } from './code-reading.js';
import { emptyReading } from './setup-reading.js';
import { codeNames, nameChanges, nameState, renameInSequence, renameProbes, renameQuestion, stateSentence } from './names.js';

const reading = (columns: string[], channels: string[], objects?: string[]): CodeReading => ({
    from: ['main.cpp', ...(objects ? ['data_objects.yaml'] : [])], found: true, setup: emptyReading(true),
    serial: { layouts: [columns], commands: [] },
    scope: channels.length ? { name: 'scope', line: 1, sizeText: '2048', size: 2048, channels: channels.map((name, i) => ({ name, line: i + 1 })),
        dumpFunctions: [], retrieve: ['r'], restart: [] } : undefined,
    dataObjects: objects ?? [],
});

test('three states worded apart: no longer in the code, not on the board yet, not published', () => {
    const names = codeNames(reading(['mode', 'V1_low_value'], ['duty']));
    assert.equal(nameState('Serial/V1_low_value', names, true, true), 'shown');
    assert.equal(nameState('Serial/V1_low', names, false, true), 'gone');
    assert.equal(nameState('Serial/V1_low', names, true, true), 'gone', 'the code is the source, even while old values arrive');
    assert.equal(nameState('Serial/mode', names, false, false), 'not-flashed');
    assert.equal(nameState('Serial/mode', names, false, true), 'not-published');
    assert.equal(nameState('Measurements/rNope_V', names, false, true), 'not-published', 'without data_objects.yaml the code says nothing about ThingSet');
    assert.equal(nameState('Measurements/rNope_V', names, false, false), 'not-published', 'nor would a build be known to bring it');
    assert.equal(nameState('Measurements/V_high', codeNames(reading([], [], ['Measurements/V_high'])), false, false), 'not-flashed');
    assert.equal(nameState('Measurements/rNope_V', codeNames(reading([], [], ['Measurements/V_high'])), false, true), 'gone');
    assert.match(stateSentence('not-flashed', 'duty'), /not on the board yet: build and flash/);
});

test('one save that removes and adds as many names offers renames, by kind, in the code\'s order', () => {
    const before = reading(['mode', 'V1_low_value', 'V_high'], ['I1_low', 'duty_cycle']);
    const after = reading(['mode', 'V1_low', 'V_high'], ['I1_low', 'duty']);
    const changes = nameChanges(before, after);
    assert.deepEqual(changes.renames, [{ kind: 'column', from: 'V1_low_value', to: 'V1_low' }, { kind: 'channel', from: 'duty_cycle', to: 'duty' }]);
    assert.equal(renameQuestion(changes.renames),
        'main.cpp saved: V1_low_value gone, V1_low new (printed column); duty_cycle gone, duty new (scope channel). Were they renamed?');
    const uneven = nameChanges(before, reading(['mode', 'V_high'], ['I1_low', 'duty', 'I_high']));
    assert.deepEqual(uneven.renames, []);
    assert.deepEqual(uneven.gone, [{ kind: 'column', name: 'V1_low_value' }, { kind: 'channel', name: 'duty_cycle' }]);
    assert.deepEqual(uneven.added, [{ kind: 'channel', name: 'duty' }, { kind: 'channel', name: 'I_high' }]);
    assert.deepEqual(nameChanges(before, before), { renames: [], gone: [], added: [] });
});

test('a rename moves probes and the labels that were the old name\'s', () => {
    const probes = [{ kind: 'monitor' as const, label: 'V1_LOW_VALUE', object: 'Serial/V1_low_value' },
        { kind: 'monitor' as const, label: 'my label', object: 'Serial/V1_low_value' },
        { kind: 'monitor' as const, label: 'V_HIGH', object: 'Serial/V_high' }];
    // liveLabel drops a unit-like suffix: V1_low_value reads V1_LOW, so the first label is the person's own here
    const moved = renameProbes(probes, [{ from: 'Serial/V1_low_value', to: 'Serial/Vout' }]);
    assert.deepEqual(moved.map(p => p.object), ['Serial/Vout', 'Serial/Vout', 'Serial/V_high']);
    assert.equal(moved[1].label, 'my label');
    const own = renameProbes([{ kind: 'monitor', label: 'V1_LOW', object: 'Serial/V1_low_value' }], [{ from: 'Serial/V1_low_value', to: 'Serial/Vout' }]);
    assert.equal(own[0].label, 'VOUT');
});

test('a rename moves the signals of a sequence, and nothing else', () => {
    const block = (type: string, fields: Record<string, string>, text: string) => ({ type, extraState: { text, fields } });
    const check = { block: block('ownstudio_check', { signal: 'V1_LOW', value: '12 V' }, 'Check {v:V1_LOW} is {v:12 V}') };
    const monitor = { ...block('ownstudio_mon', { signals: 'V_HIGH V1_LOW' }, 'Monitor {m:V_HIGH} {m:V1_LOW}'), next: check };
    const file = JSON.stringify({ blocks: { blocks: [{ type: 'ownstudio_seq', inputs: { STEPS: { block: monitor } } }] } }, undefined, 1);
    const out = renameInSequence(file, [{ from: 'Serial/V1_low_value', to: 'Serial/Vout' }]);
    assert.ok(out);
    const steps = JSON.parse(out!).blocks.blocks[0].inputs.STEPS.block;
    assert.equal(steps.extraState.fields.signals, 'V_HIGH VOUT');
    assert.equal(steps.extraState.text, 'Monitor {m:V_HIGH} {m:VOUT}');
    assert.equal(steps.next.block.extraState.fields.signal, 'VOUT');
    assert.equal(steps.next.block.extraState.text, 'Check {v:V1_LOW} is {v:12 V}', 'a value chip is not a signal');
    assert.equal(renameInSequence(file, [{ from: 'Serial/I_high', to: 'Serial/I_hi' }]), undefined);
});
