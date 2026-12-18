// SPDX-License-Identifier: LGPL-2.1-only
import { strict as assert } from 'assert';
import { test } from 'node:test';
import { Canvas } from './canvas-model.js';
import { LabCheck } from './lab-checklist.js';
import {
    BENCH_SENTENCE, benchSignature, countdown, dialogRows, dialogTitle, endedAnswer, milestoneName, redLine,
    runLabel, takeoverPrompt
} from './takeover.js';

const bench: Canvas = {
    nodes: [
        { id: 'twist', part: 'twist', x: 200, y: 0 },
        { id: 'source', part: 'dc-source', x: 0, y: 0, values: { voltage_V: 30, limit_A: 1 } },
        { id: 'load', part: 'resistor', x: 400, y: 0, values: { resistance_ohm: 10 } },
    ],
    wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'twist', port: 'HIGH' } }],
    probes: [{ kind: 'monitor', label: 'V_HIGH', object: 'Measurements/rVHigh_V' }],
};

test('K5: the prompt starts takeover grilling and names the tools with their reasons', () => {
    const text = takeoverPrompt('Step response');
    assert.match(text, /"Step response"/);
    assert.match(text, /grilling skill/);
    assert.match(text, /recommended answer first/);
    assert.match(text, /ownstudio-takeover "<objective>"/);
    assert.match(text, /ownstudio-build --reason/);
    assert.match(text, /never ownstudio\/setup\.yaml's bench or limits/);
});

test('K5: the dialog of frame 70', () => {
    assert.equal(dialogTitle('Claude Code'), 'Hand the board to Claude Code?');
    assert.deepEqual(dialogRows({ sequence: 'ownstudio/procedures/step.blockly', title: 'Step response', objective: 'overshoot ≤ 5 %', agent: 'Claude Code' }), [
        { label: 'Sequence', value: 'Step response' },
        { label: 'Objective', value: 'overshoot ≤ 5 %' },
        { label: 'For', value: '30 minutes' },
        { label: 'May', value: 'edit the code, build, flash, run' },
    ]);
    assert.match(BENCH_SENTENCE, /stops mistakes, not programs/);
});

test('K5: the countdown and the Run label of frame 71', () => {
    assert.equal(countdown(24 * 60_000 + 12_000), '24:12 left');
    assert.equal(countdown(500), '0:01 left');
    assert.equal(countdown(-5), '0:00 left');
    assert.equal(runLabel(3), 'AI running: run 3');
    assert.equal(runLabel(0), 'AI running');
});

test('K5: the bench is the sources, loads, their values and wires; not probes, positions or the board', () => {
    const base = benchSignature(bench);
    const moved: Canvas = { ...bench, nodes: bench.nodes.map(n => ({ ...n, x: (n.x ?? 0) + 50 })), probes: [] };
    assert.equal(benchSignature(moved), base);
    const limit: Canvas = { ...bench, nodes: bench.nodes.map(n => n.id === 'source' ? { ...n, values: { voltage_V: 30, limit_A: 2 } } : n) };
    assert.notEqual(benchSignature(limit), base);
    const load: Canvas = { ...bench, nodes: bench.nodes.map(n => n.id === 'load' ? { ...n, values: { resistance_ohm: 33 } } : n) };
    assert.notEqual(benchSignature(load), base);
    assert.notEqual(benchSignature({ ...bench, wires: [] }), base);
});

test('K5: a red line revokes, except Firmware during the agent\'s own build or flash', () => {
    const check = (id: LabCheck['id'], ok: boolean): LabCheck => ({ id, label: id, ok, sentence: `${id} sentence`, items: [] });
    const firmwareRed = [check('board', true), check('firmware', false), check('safety', true)];
    assert.equal(redLine(firmwareRed, true), undefined);
    assert.equal(redLine(firmwareRed, false)?.id, 'firmware');
    assert.equal(redLine([check('firmware', false), check('safety', false)], true)?.id, 'safety');
});

test('K5: the milestone of frame 72 and the answer after the end', () => {
    const tally = { runs: 6, builds: 3, flashes: 3, startedMs: 0, endedMs: 11 * 60_000 };
    assert.equal(milestoneName({ kind: 'done', result: 'objective met, overshoot 4 %' }, tally),
        'AI takeover ended (objective met, overshoot 4 %) · 6 runs, 3 builds, 11 min');
    assert.equal(milestoneName({ kind: 'stop' }, { ...tally, runs: 1, builds: 1, endedMs: 20_000 }), 'AI takeover ended: stopped by the person · 1 run, 1 build, 1 min');
    assert.equal(milestoneName({ kind: 'time' }, tally), 'AI takeover ended: the 30 minutes ran out · 6 runs, 3 builds, 11 min');
    assert.match(endedAnswer({ kind: 'red', label: 'Safety', sentence: 'I_LOW1 trip.' }), /over: Safety turned red: I_LOW1 trip\./);
    assert.match(endedAnswer({ kind: 'bench' }), /the bench changed on the canvas/);
});
