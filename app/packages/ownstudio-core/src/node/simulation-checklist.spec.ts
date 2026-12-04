// SPDX-License-Identifier: LGPL-2.1-only
// V10 (frame 22): each line of the Simulation checklist turns red for its own cause, and only that line; the chips say
// how the simulator models each block of the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Canvas } from '../common/canvas-model.js';
import { SimulationChecklistInput, fidelityChips, simulationChecklist } from '../common/simulation-checklist.js';
import { readSetup } from './setup-reader.js';

const main = (...body: string[]) => ['void loop_critical_task() {}', 'void setup_routine()', '{', ...body.map(b => `    ${b}`), '}', ''].join('\n');
const BUCK = main('shield.power.initBuck(ALL);', 'task.createCritical(loop_critical_task, 100);');
const canvas = (both = false): Canvas => ({
    nodes: [{ id: 'source', part: 'dc-source', values: { voltage: 30, limit: 1 } }, { id: 'board', part: 'twist' },
        { id: 'load', part: 'resistor', values: { ohm: 10 } }],
    wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
        { from: { node: 'board', port: 'LOW1' }, to: { node: 'load', port: 'in' } },
        ...(both ? [{ from: { node: 'board', port: 'LOW2' }, to: { node: 'load', port: 'in' } }] : [])],
});
const input = async (over: Partial<SimulationChecklistInput> = {}, text = BUCK): Promise<SimulationChecklistInput> => ({
    canvas: canvas(), reading: await readSetup(text), defaults: { frequencyHz: 200000, deadTimeNs: [100, 100] },
    control: { ok: true }, procedure: { title: 'Capture: reference step', valid: true }, ...over,
});
/** The red lines, each as "Label: sentence". */
const red = async (over: Partial<SimulationChecklistInput> = {}, text = BUCK) =>
    simulationChecklist(await input(over, text)).filter(c => !c.ok).map(c => `${c.label}: ${c.sentence}`);

test('the buck example on the trial bench: the five lines of frame 22, all green', async () => {
    const checks = simulationChecklist(await input({ canvas: canvas(true) }));
    assert.deepEqual(checks.map(c => [c.label, c.ok, c.sentence]), [
        ['Circuit', true, '30 V on HIGH, 10 Ω on LOW1 and LOW2'],
        ['Control code', true, 'control.cpp compiles'],
        ['Settings', true, '200 kHz, 100 ns, 100 µs'],
        ['Coverage', true, 'all the code uses is simulated'],
        ['Procedure', true, 'Capture: reference step · ready'],
    ]);
});

test('each line turns red for its own cause, and only that line', async () => {
    const bare: Canvas = { nodes: [{ id: 'board', part: 'twist' }], wires: [] };
    assert.deepEqual(await red({ canvas: bare }), ['Circuit: Add a source on HIGH and a load on LOW1 to simulate.']);
    assert.deepEqual(await red({ control: { ok: false, file: 'src/control.cpp', line: 38, message: '‘retrun’ was not declared in this scope' } }),
        ['Control code: src/control.cpp:38: ‘retrun’ was not declared in this scope']);
    assert.deepEqual(await red({ control: undefined }), ['Control code: checking that control.cpp compiles…']);
    assert.deepEqual(await red({}, main('shield.power.initBuck(ALL);', 'task.createCritical(loop_critical_task, 1000000 / f);')),
        ['Settings: main.cpp:5 calculates the control period (1000000 / f): not simulated yet; write it as a number to simulate.']);
    assert.deepEqual(await red({}, main('shield.power.initBoost(ALL);', 'task.createCritical(loop_critical_task, 100);')),
        ['Coverage: main.cpp:4 sets boost: not simulated yet. Buck, one leg or both, is.']);
    assert.deepEqual(await red({ canvas: canvas(true) }, main('shield.power.initBuck(LEG1);', 'task.createCritical(loop_critical_task, 100);')),
        ['Coverage: The load on LOW2 is on LEG2, which setup_routine() does not set up in buck: set it up in the Driver, or move the load.']);
    assert.deepEqual(await red({ procedure: undefined }), ['Procedure: Choose a capture that runs on the simulator.']);
});

test('the settings line says what the simulator runs at: the code first, the board\'s default for the rest', async () => {
    const checks = simulationChecklist(await input({}, main('shield.power.initBuck(ALL);', 'shield.power.setFrequency(100000);',
        'shield.power.setDeadTime(LEG1, 300, 200);', 'task.createCritical(loop_critical_task, 200);')));
    assert.equal(checks.find(c => c.id === 'settings')?.sentence, '100 kHz, 300/200 ns, 200 µs');
});

test('the chips: green as on the board, yellow simplified, grey not simulated, each with its rows for the Inspector', async () => {
    const chips = fidelityChips(canvas(true), await readSetup(BUCK), { frequencyHz: 200000, deadTimeNs: [100, 100] });
    assert.deepEqual(Object.fromEntries(Object.entries(chips).map(([k, c]) => [k, [c.text, c.fidelity]])), {
        power: ['both legs', 'same'], measurement: ['ideal', 'simplified'], feeder: ['not simulated', 'not'],
        driver: ['simplified', 'simplified'], controller: ['control.cpp', 'same'],
    });
    assert.deepEqual(chips.measurement.rows, [['In simulation', 'simplified'], ['V_LOW1, I_LOW1, V_HIGH', 'ideal, 100 µs'],
        ['Not simulated', 'gain, offset, 12 bits']]);
    assert.equal(fidelityChips(canvas(false), await readSetup(BUCK)).power.text, 'LEG1');
    assert.deepEqual(chips.driver.rows[1], ['PWM', '200 kHz, dead time 100 ns, as setup_routine() sets']);
});
