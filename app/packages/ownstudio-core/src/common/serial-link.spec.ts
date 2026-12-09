// SPDX-License-Identifier: LGPL-2.1-only
import * as assert from 'assert';
import { test } from 'node:test';
import { Canvas } from './canvas-model.js';
import { SerialDescription } from './board-protocol.js';
import { commandLabel, serialChecklist, serialQuestion } from './serial-link.js';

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
const buck: SerialDescription = {
    example: 'TWIST/DC_DC/buck_current_mode', listed: true, baud: 115200,
    commands: [{ char: 'i', text: 'idle mode', kind: 'safe' }, { char: 'p', text: 'power mode', kind: 'power' }],
    layouts: [['mode', 'Vref', 'V1_low_value', 'V2_low_value', 'PeakRef']],
};
const boost: SerialDescription = { ...buck, example: 'TWIST/DC_DC/boost_voltage_mode',
    layouts: [['mode', 'I1_low_value', 'V1_low_value', 'I_high', 'V_high', 'voltage_reference']] };
const input = { canvas, boardProduct: 'TWIST_V1_4_2', firmware: 'unknown' as const };
const ratings = { LOW1: { voltageMax: 70, currentMax: 7 } };

test('an example that does not print HIGH: the line is named, not measured, and does not block', () => {
    const checks = serialChecklist(input, buck, { 'Serial/V1_low_value': 0.01 }, ratings);
    assert.deepEqual(checks.map(c => c.id), ['board', 'firmware', 'high', 'outputs', 'load']);
    assert.ok(checks.every(c => c.ok), checks.map(c => c.sentence).join('\n'));
    const high = checks.find(c => c.id === 'high')!;
    assert.equal(high.unmeasured, true);
    assert.equal(high.sentence, 'Not printed by this example: check 30 V on the bench.');
    assert.equal(checks.find(c => c.id === 'firmware')!.sentence, 'Not readable over the serial link: upload this setup before sending power.');
});

test('an example that prints HIGH is held to it, as the Lab checklist is', () => {
    let checks = serialChecklist(input, boost, { 'Serial/V_high': 0.2, 'Serial/V1_low_value': 0, 'Serial/I1_low_value': 0 }, ratings);
    assert.equal(checks.find(c => c.id === 'high')!.ok, false);
    checks = serialChecklist(input, boost, { 'Serial/V_high': 29.9, 'Serial/V1_low_value': 0, 'Serial/I1_low_value': 0 }, ratings);
    assert.ok(checks.every(c => c.ok), checks.map(c => c.sentence).join('\n'));
    assert.equal(checks.find(c => c.id === 'high')!.unmeasured, undefined);
});

test('no board plugged in, or no load on the canvas, blocks a power character', () => {
    assert.equal(serialChecklist({ ...input, boardProduct: undefined }, buck, {}, ratings).find(c => c.id === 'board')!.ok, false);
    const empty = { ...canvas, wires: canvas.wires.slice(0, 1) };
    assert.equal(serialChecklist({ ...input, canvas: empty }, buck, {}, ratings).find(c => c.id === 'load')!.ok, false);
});

test('the dialog says what switches the converter on and what is not measured (frame 28)', () => {
    const checks = serialChecklist(input, buck, { 'Serial/V1_low_value': 0 }, ratings);
    const question = serialQuestion(buck.commands[1], 'p', 'power', checks);
    assert.equal(question.title, 'Send "p"? It switches the converter on.');
    assert.match(question.msg, /^The checklist holds\. LOW1 0 V \(inside 70 V\)\. Not printed: LOW1 current\. 10 Ω on LOW1\./);
    assert.match(question.msg, /Not measured over the serial link: Firmware, HIGH; check them on the bench\./);
    assert.match(question.msg, /Agents of the AI tab never send characters\.$/);
    assert.equal(question.ok, 'Send p');
    assert.match(serialQuestion(undefined, 'x', 'possible', checks).title, /^Send "x"\? It may switch the converter on\.$/);
    assert.equal(commandLabel(buck.commands[1]), 'p · power mode');
});
