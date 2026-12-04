// SPDX-License-Identifier: LGPL-2.1-only
// V9 (frame 24): the Lab refuses, before a run, what the simulator cannot model, with the simulator's own sentence.
// test_setup_code.py compares these sentences with the simulator's on the 38 OwnTech examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulationRefusal } from '../common/simulation-coverage.js';
import { readSetup } from './setup-reader.js';

const main = (...body: string[]) => ['void loop_critical_task() {}', 'void setup_routine()', '{', ...body.map(b => `    ${b}`), '}', ''].join('\n');
const refusal = async (text: string, loaded: string[] = ['LOW1']) => simulationRefusal(await readSetup(text), loaded);
const TASK = 'task.createCritical(loop_critical_task, 100);';

test('buck on both legs with a control task is simulated', async () => {
    assert.equal(await refusal(main('shield.power.initBuck(ALL);', TASK), ['LOW1', 'LOW2']), undefined);
});

test('each mode the plant cannot model is refused with its sentence and its line', async () => {
    assert.deepEqual(await refusal(main('shield.power.initBoost(ALL);', TASK)),
        { kind: 'coverage', short: 'boost is not simulated yet', sentence: 'main.cpp:4 sets boost: not simulated yet. Buck, one leg or both, is.' });
    assert.deepEqual(await refusal(main('shield.power.initBuck(ALL, CURRENT_MODE);', TASK)),
        { kind: 'coverage', short: 'current mode is not simulated yet', sentence: 'main.cpp:4 sets current mode: not simulated yet. Buck, one leg or both, is.' });
    assert.equal((await refusal('void my_setup() {}\n'))?.sentence,
        'main.cpp has no setup_routine(): a custom setup is not simulated yet. Buck, one leg or both, is.');
    assert.equal((await refusal(main('shield.power.initBuck(ALL);')))?.short, 'no control task');
    assert.equal((await refusal(main('shield.power.initBuck(ALL);', 'task.createCritical(loop_critical_task, 1000000 / f);')))?.sentence,
        'main.cpp:5 calculates the control period (1000000 / f): not simulated yet; write it as a number to simulate.');
});

test('a load on a leg setup_routine() does not set up in buck is refused; the other leg alone is simulated', async () => {
    const leg1 = main('shield.power.initBuck(LEG1);', TASK);
    assert.equal(await refusal(leg1, ['LOW1']), undefined);
    assert.deepEqual(await refusal(leg1, ['LOW1', 'LOW2']), { kind: 'coverage', short: 'LEG2 is not set up',
        sentence: 'The load on LOW2 is on LEG2, which setup_routine() does not set up in buck: set it up in the Driver, or move the load.' });
});
