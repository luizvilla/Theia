// SPDX-License-Identifier: LGPL-2.1-only
// W4 round 4 (#90): "Back to blocks". A procedure whose every line is a block call opens as blocks
// again; any other line is named with its number.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { SequenceNode } from './sequence.js';
import { CAPTURE_SEQUENCE, SequenceBoard, block, editedPython, sequencePython } from './sequence-steps.js';
import { pythonSequence, quantityText } from './sequence-from-python.js';
import { canvasInstruments } from './instruments.js';
import type { Canvas } from './canvas-model.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const description = yaml.load(fs.readFileSync(path.join(repo, 'boards/twist/board.yaml'), 'utf8')) as { sequence: Omit<SequenceBoard, 'ratings' | 'instruments'> };
const BENCH: Canvas = {
    nodes: [{ id: 'board', part: 'twist' }, { id: 'l1', part: 'electronic-load' }],
    wires: [{ from: { node: 'l1', port: 'in' }, to: { node: 'board', port: 'LOW1' } }],
};
const TWIST: SequenceBoard = { ...description.sequence, instruments: canvasInstruments(BENCH), ratings: {} };

const STEPS: SequenceNode = block('seq', { record: 'steps', title: 'Load steps' }, [
    block('mon', { signals: 'V_HIGH' }),
    block('set', { name: 'reference', value: '12 V' }),
    block('power', {}, [
        block('loop', { var: 'I_load', values: '2 A, 500 mA' }, [
            block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: 'I_load' }),
            block('wait', { time: '200 ms' }),
            block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '2 %' }),
            block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '300 mV' }),
        ]),
        block('loop', { count: '3' }, []),
        block('cap', { signals: 'V_LOW1 I_LOW1' }),
        block('set', { name: 'reference', value: '10 V' }),
        block('ask', { question: "Probe on? Say \"yes\" or 'no'" }),
    ]),
]);

const edited = (s: SequenceNode, title: string) => editedPython(sequencePython(s, TWIST, 'x.blockly', title), 'x.blockly');
const back = (text: string) => pythonSequence(text, TWIST);
const refusal = (text: string) => {
    const r = back(text);
    return 'line' in r ? [r.line, r.sentence] : 'went back to blocks';
};
/** The edited capture with one line changed (lines counted from 1). */
const change = (line: number, to: string | undefined) => {
    const lines = edited(CAPTURE_SEQUENCE, 'Capture: reference step').split('\n');
    lines.splice(line - 1, 1, ...(to === undefined ? [] : [to]));
    return lines.join('\n');
};

test('a chip reads as typed: 0.08 s is 80 ms, 12 V is 12 V', () => {
    assert.deepEqual([quantityText(0.08, 's'), quantityText(12, 'V'), quantityText(0.5, 'A'), quantityText(2e-5, 's'), quantityText(3, '')],
        ['80 ms', '12 V', '500 mA', '20 µs', '3']);
});

test('the capture, edited as Python and left as it was, comes back as the same blocks', () => {
    const r = back(edited(CAPTURE_SEQUENCE, 'Capture: reference step'));
    assert.ok('sequence' in r);
    assert.deepEqual(r.sequence, CAPTURE_SEQUENCE);
});

test('every block comes back, and the blocks write the same Python again', () => {
    const python = sequencePython(STEPS, TWIST, 'steps.blockly', 'Load steps');
    const r = back(python);
    assert.ok('sequence' in r, JSON.stringify(r));
    assert.equal(sequencePython(r.sequence, TWIST, 'steps.blockly', 'Load steps'), python);
    assert.equal(r.title, 'Load steps');
});

test('a value changed by hand comes back in the chip, in its unit', () => {
    const r = back(change(17, '        seq.wait(0.25)  # longer'));
    assert.ok('sequence' in r);
    assert.equal(r.sequence.kids![1].kids![0].text, 'Wait {v:250 ms}');
});

test('blank lines, comments and single quotes are fine; comments are not kept', () => {
    const r = back(change(15, "    seq.set('reference', 10.0)\n\n    # settle first"));
    assert.ok('sequence' in r);
    assert.deepEqual(r.sequence, CAPTURE_SEQUENCE);
});

test('a line that is not a block is named with its number', () => {
    assert.deepEqual(refusal(change(17, '        print("hello")')),
        [17, 'Line 17 is not a block: print("hello"). Only block calls (seq.set, seq.wait, seq.instrument, seq.monitor, '
            + 'seq.ask, seq.check, with seq.power(), with seq.capture(), for) go back to blocks.']);
    assert.deepEqual(refusal(change(17, '        seq.wait(settle * 2)')).slice(0, 1), [17]);
    assert.deepEqual(refusal(change(17, '        if True:\n            seq.wait(0.1)')).slice(0, 1), [17]);
    assert.deepEqual(refusal(change(2, 'import math\nfrom ownstudio_lab.sequence import TWIN, Sequence')),
        [2, 'Line 2 is not a line the blocks write: import math']);
});

test('the setup check opens run(), the report closes it, and a capture holds one step', () => {
    assert.deepEqual(refusal(change(14, undefined)), [14, 'Line 14: the blocks start run() with seq.setup_check().']);
    assert.deepEqual(refusal(change(20, undefined)), [19, 'Line 19: the blocks end run() with seq.report("<record>").']);
    assert.deepEqual(refusal(change(19, '            seq.set("reference", 12.0)\n            seq.wait(0.1)')),
        [18, 'Line 18: a capture holds one step, the one it captures around; it holds 2.']);
    assert.deepEqual(refusal(change(17, '      seq.wait(0.08)')), [17, 'Line 17 is not indented by four spaces as the blocks write it.']);
    assert.deepEqual(refusal(change(16, '    with seq.power():\n    pass')), [16, 'Line 16 opens a block with nothing in it: write pass inside.']);
});

test('the title is the one thing of the header to change; it must agree in both places', () => {
    const python = edited(CAPTURE_SEQUENCE, 'Capture: reference step').replaceAll('Capture: reference step', 'My step');
    const r = back(python);
    assert.ok('sequence' in r);
    assert.equal(r.sequence.fields?.title, 'My step');
    assert.deepEqual(refusal(change(5, '    "title": "Other",')).slice(0, 1), [13]);
});
