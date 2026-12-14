// SPDX-License-Identifier: LGPL-2.1-only
// W4 (#90): the eleven blocks, their refusals and their Python, on the Twist's board description.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { dump, fromWorkspaceState, SequenceNode, toWorkspaceState, tokens } from './sequence.js';
import type { Canvas } from './canvas-model.js';
import { canvasInstruments } from './instruments.js';
import {
    CAPTURE_SEQUENCE, SEQUENCE_PALETTE, SequenceBoard, block, chipFields, editedPython, quantity, sequenceProblems,
    sequencePython, sequencePythonMap, withField
} from './sequence-steps.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const description = yaml.load(fs.readFileSync(path.join(repo, 'boards/twist/board.yaml'), 'utf8')) as { sequence: Omit<SequenceBoard, 'ratings' | 'instruments'> };
// Twist 1.4.2's port ratings, from the devicetree thresholds (board_definition on tests/data/core).
// W5: the instruments are the canvas's: a DC source on HIGH, an electronic load on each LOW port.
const BENCH: Canvas = {
    nodes: [{ id: 'source', part: 'dc-source' }, { id: 'board', part: 'twist' }, { id: 'l1', part: 'electronic-load' },
        { id: 'l2', part: 'electronic-load' }],
    wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
        { from: { node: 'l1', port: 'in' }, to: { node: 'board', port: 'LOW1' } },
        { from: { node: 'l2', port: 'in' }, to: { node: 'board', port: 'LOW2' } }],
};
const TWIST: SequenceBoard = {
    ...description.sequence,
    instruments: canvasInstruments(BENCH),
    ratings: {
        HIGH: { voltage: { sensor: 'V_HIGH', low: 10, high: 100 }, current: { sensor: 'I_HIGH', low: -7, high: 7 } },
        LOW1: { voltage: { sensor: 'V1_LOW', low: -10, high: 70 }, current: { sensor: 'I1_LOW', low: -7, high: 7 } },
        LOW2: { voltage: { sensor: 'V2_LOW', low: -10, high: 70 }, current: { sensor: 'I2_LOW', low: -7, high: 7 } },
    },
};
const GOLDEN = path.join(repo, 'app/python/tests/data/capture_sequence.py');

const seq = (...kids: SequenceNode[]): SequenceNode => block('seq', { record: 'steps' }, kids);
/** #119: a check, so a sequence has something to file. */
const CHECKED = block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '2 %' });
/** The sentences a lone step (followed by a wait, so a capture has its step, and a check) is refused with. */
const refusals = (step: SequenceNode, around: (s: SequenceNode) => SequenceNode = s => seq(s, block('wait', { time: '1 ms' }), CHECKED)) =>
    sequenceProblems(around(step), TWIST).map(p => p.sentence);

test('quantities: units and prefixes, never another unit', () => {
    assert.equal(quantity('200 ms', 's'), 0.2);
    assert.equal(quantity('12 V', 'V'), 12);
    assert.equal(quantity('2,5', 'V'), 2.5);
    assert.equal(quantity('500 mA', 'A'), 0.5);
    assert.equal(quantity('12 A', 'V'), undefined);
    assert.equal(quantity('twelve', 'V'), undefined);
});

test('the capture sequence reads as the capture procedure', () => {
    assert.equal(dump(CAPTURE_SEQUENCE), `▼ Setup check
  · Set reference to 10 V
  ▼ With the power on
    · Wait 80 ms
    · Capture V_LOW1 I_LOW1 around the next step
    · Set reference to 12 V
  ▲ Power off
▲ Report: capture
`);
    assert.deepEqual(sequenceProblems(CAPTURE_SEQUENCE, TWIST), []);
});

test('the fields survive the .blockly file', () => {
    assert.deepEqual(fromWorkspaceState(JSON.parse(JSON.stringify(toWorkspaceState(CAPTURE_SEQUENCE)))), CAPTURE_SEQUENCE);
});

test('the capture sequence generates the Python the runner is tested with', () => {
    const python = sequencePython(CAPTURE_SEQUENCE, TWIST, 'capture.blockly', 'Capture: reference step');
    if (process.env.OWNSTUDIO_WRITE_GOLDEN) {
        fs.writeFileSync(GOLDEN, python);
    }
    assert.equal(python, fs.readFileSync(GOLDEN, 'utf8'));
});

test('every block refuses a bad value with its sentence', () => {
    const cases: [SequenceNode, string][] = [
        [block('set', { name: 'duty', value: '0.5' }), 'This board has no setting named duty: reference.'],
        [block('set', { name: 'reference', value: '12 A' }), 'Type a number in V, for example 12 V.'],
        [block('set', { name: 'reference', value: '80 V' }), "The reference must be between 0 and 70 V (LOW1's rating)."],
        [block('wait', { time: '0 ms' }), 'A wait lasts more than 0 ms and at most 1 h, for example 200 ms.'],
        [block('loop', { count: '0' }, [block('wait', { time: '1 ms' })]), 'Repeat 1 to 1000 times.'],
        [block('loop', { var: 'I load', values: '2 A' }, []), 'Name the variable with letters, digits and _, for example I_load.'],
        [block('loop', { var: 'I_load', values: 'two' }, []), 'Give one or more values separated by commas, for example 2 A, 4 A.'],
        [block('instr', { instrument: 'Electronic load on LOW1', setting: 'voltage', value: '3 V' }),
            'No such instrument setting: DC source on HIGH (voltage, limit); Electronic load on LOW1 (current); Electronic load on LOW2 (current).'],
        [block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: '9 A' }),
            "The Electronic load on LOW1's current must be between 0 and 7 A (LOW1's rating)."],
        [block('cap', { signals: 'TEMP1' }), 'Capture only what the firmware scope records: V_LOW1, I_LOW1, V_HIGH, DUTY.'],
        [block('mon', { signals: 'TEMP1' }), 'Monitor a value the board publishes: V_HIGH, I_HIGH, V_LOW1, I_LOW1, V_LOW2, I_LOW2, DUTY.'],
        [block('ask', { question: ' ' }), 'Type the question the person answers Yes or No.'],
        [block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '0 %' }), 'Type a tolerance above 0, in % or V, for example 2 %.'],
        [block('check', { signal: 'V_LOW1', value: '12 A', tolerance: '2 %' }), 'Type the expected value in V, for example 12 V.'],
    ];
    for (const [step, sentence] of cases) {
        assert.deepEqual(refusals(step), [sentence], step.text);
    }
    // a good value of each is accepted
    for (const step of [block('set', { name: 'reference', value: '12 V' }), block('wait', { time: '200 ms' }),
        block('instr', { instrument: 'DC source on HIGH', setting: 'voltage', value: '30 V' }), block('cap', { signals: 'V_LOW1 I_LOW1' }),
        block('mon', { signals: 'V_HIGH' }), block('ask', { question: 'Probe on?' }),
        block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '0.2 V' })]) {
        assert.deepEqual(refusals(step), [], step.text);
    }
});

test('a capture needs a step after it; power never inside power; the report names its record', () => {
    assert.deepEqual(refusals(block('cap', { signals: 'V_LOW1' }), s => seq(s)),
        ['A capture needs a step after it, in the same level: it captures around that step.']);
    assert.deepEqual(sequenceProblems(seq(block('power', {}, [block('power', {}, [])]), CHECKED), TWIST).map(p => [p.path, p.sentence]),
        [[[0, 0], 'Power is already on here.']]);
    assert.deepEqual(sequenceProblems(block('seq', { record: 'My Record' }, [CHECKED]), TWIST).map(p => p.field), ['record']);
});

test('#119: a sequence with nothing to capture or check is refused before any power', () => {
    const idle = seq(block('set', { name: 'reference', value: '10 V' }), block('power', {}, [block('wait', { time: '3 s' })]));
    assert.deepEqual(sequenceProblems(idle, TWIST).map(p => [p.path, p.sentence]),
        [[[], 'captures and checks nothing: add a Capture or a Check, or the run has nothing to file.']]);
    assert.deepEqual(sequenceProblems(CAPTURE_SEQUENCE, TWIST), []);
    assert.deepEqual(sequenceProblems(seq(block('power', {}, [CHECKED])), TWIST), []);
});

test("a loop's variable is checked as each of its values", () => {
    const loop = (values: string) => seq(block('loop', { var: 'I_load', values }, [
        block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: 'I_load' }),
        block('wait', { time: '10 ms' }),
    ]), CHECKED);
    assert.deepEqual(sequenceProblems(loop('2 A, 4 A'), TWIST), []);
    assert.deepEqual(sequenceProblems(loop('2 A, 8 A'), TWIST).map(p => [p.path, p.sentence]),
        [[[0, 0], "The Electronic load on LOW1's current must be between 0 and 7 A (LOW1's rating)."]]);
});

test('loops, instruments, monitor, ask and check in Python', () => {
    const python = sequencePython(seq(
        block('mon', { signals: 'V_HIGH' }),
        block('power', {}, [
            block('loop', { var: 'I_load', values: '2 A, 500 mA' }, [
                block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: 'I_load' }),
                block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '2 %' }),
            ]),
            block('loop', { count: '3' }, []),
            block('ask', { question: 'Load back to 2 A?' }),
        ]),
    ), TWIST, 'steps.blockly', 'Load steps');
    assert.match(python, /\n {4}seq\.monitor\("V_HIGH"\)\n {4}with seq\.power\(\):\n {8}for I_load in \[2\.0, 0\.5\]:\n/);
    assert.match(python, /\n {12}seq\.instrument\("Electronic load on LOW1", "current", I_load\)\n {12}seq\.check\("V_LOW1", 12\.0, 2\.0, relative=True\)\n/);
    assert.match(python, /\n {8}for _ in range\(3\):\n {12}pass\n {8}seq\.ask\("Load back to 2 A\?"\)\n {4}seq\.report\("steps"\)\n$/);
});

test('each chip edits a field; a changed field makes the sentence again', () => {
    for (const node of [...SEQUENCE_PALETTE, ...CAPTURE_SEQUENCE.kids!]) {
        const chips = tokens(node.text).filter(t => t.chip).length;
        assert.equal(chipFields(node.kind, node.fields ?? {}).length, chips, node.text);
    }
    const set = withField(block('set', { name: 'reference', value: '12 V' }), 'value', '80 V');
    assert.equal(set.text, 'Set {v:reference} to {v:80 V}');
    assert.deepEqual(sequenceProblems(seq(set, CHECKED), TWIST).map(p => p.field), ['value']);
    assert.equal(withField(block('cap', { signals: 'V_LOW1' }), 'signals', 'V_LOW1 V_HIGH').text,
        'Capture {c:V_LOW1} {c:V_HIGH} around the next step');
});

test('the palette offers the eleven blocks, each accepted as it comes', () => {
    const kinds = new Set(['seq', ...SEQUENCE_PALETTE.map(n => n.kind)]);
    assert.deepEqual([...kinds].sort(), ['ask', 'cap', 'check', 'instr', 'loop', 'mon', 'power', 'seq', 'set', 'wait']);
    for (const node of SEQUENCE_PALETTE.filter(n => !n.kids)) {
        assert.deepEqual(refusals(node), [], node.text);
    }
});

test('"Edit as Python" keeps the code and says the file is now yours', () => {
    const python = sequencePython(CAPTURE_SEQUENCE, TWIST, 'capture.blockly', 'Capture: reference step');
    const edited = editedPython(python, 'capture.blockly');
    assert.match(edited, /^# Made from capture\.blockly with "Edit as Python": this file is yours/);
    assert.equal(edited.split('\n').slice(1).join('\n'), python.split('\n').slice(1).join('\n'));
});

test('each line of the Python names the block it comes from, so a run lights its block (frame 34)', () => {
    const { text, paths } = sequencePythonMap(CAPTURE_SEQUENCE, TWIST, 'capture.blockly', 'Capture: reference step');
    const lines = text.split('\n');
    assert.equal(paths.length, lines.length);
    const of = (code: string) => paths[lines.findIndex(l => l.trim() === code)];
    assert.deepEqual([of('seq.setup_check()'), of('seq.set("reference", 10.0)'), of('with seq.power():'), of('seq.wait(0.08)'),
        of('with seq.capture("V_LOW1", "I_LOW1"):'), of('seq.set("reference", 12.0)'), of('seq.report("capture")'), of('def run(target, ctx):')],
        ['', '0', '1', '1.0', '1.1', '1.2', '', undefined]);
});
