// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimingRecord } from './timing-protocol.js';
import { allBlocks, blockTimes, readCriticalTask, uncovered } from './critical-blocks.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const buck = fs.readFileSync(path.join(here, 'testdata', 'buck-main.cpp'), 'utf8');
const record = JSON.parse(fs.readFileSync(path.join(here, 'testdata', 'timing-record.json'), 'utf8')) as TimingRecord;
const observer = buck.replace('void loop_critical_task()\n{\n', 'void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n'
    + '        double x_hat[4] = {0};  // the estimate\n        x_hat[0] += 1.0;\n    }\n');

test('T9: on the trial example every line of the critical task is in a block (ADR 0036)', () => {
    const task = readCriticalTask(buck)!;
    assert.ok(task, 'the critical task is found');
    assert.deepEqual(uncovered(buck, task), []);
    const shape = task.blocks.map(b => b.kind === 'branch' ? `[${b.branches!.map(br => `${br.label}: ${br.blocks.map(x => x.label).join(', ')}`).join(' | ')}]` : b.label);
    assert.deepEqual(shape, [
        'Read I1_LOW → I1_low_value', 'Read V1_LOW → V1_low_value', 'Read V2_LOW → V2_low_value', 'Read I2_LOW → I2_low_value',
        'Read I_HIGH → I_high', 'Read V_HIGH → V_high',
        '[if (mode != POWERMODE): if (pwm_enable == true), C++ | else: C++, C++, C++, C++, Duty cycle LEG1, Duty cycle LEG2, if (!pwm_enable)]',
        'C++',
    ]);
    const branch = task.blocks[6];
    assert.equal(branch.from, buck.split('\n').findIndex(l => l.includes('if (mode != POWERMODE)')) + 1);
    assert.equal(branch.branches![1].blocks[0].text, 'Measurements m = {V1_low_value, I1_low_value, V2_low_value, I2_low_value, V_high, I_high};');
    assert.equal(task.blocks[7].text, 'scope_sample();');
    const inner = allBlocks(task.blocks);
    assert.ok(inner.some(b => b.label === 'Stop PWM ALL') && inner.some(b => b.label === 'Start PWM ALL'));
});

test('T9: an OWN_TIMING section holds its blocks; the times are the record\'s, and add up to its total', () => {
    const task = readCriticalTask(observer)!;
    assert.deepEqual(uncovered(observer, task), []);
    const section = task.blocks[0];
    assert.equal(section.kind, 'section');
    assert.equal(section.section, 'observer');
    assert.deepEqual(section.blocks!.map(b => b.text), ['double x_hat[4] = {0};', 'x_hat[0] += 1.0;']);
    const times = blockTimes(record)!;
    assert.equal(times.state, 'RUN');
    const sum = times.before.reduce((a, s) => a + s.mean_us, 0) + Object.values(times.sections).reduce((a, v) => a + v, 0) + times.rest
        + times.after.reduce((a, s) => a + s.mean_us, 0);
    assert.ok(Math.abs(sum - times.total) < 1e-9, `${sum} vs ${times.total}`);
    assert.ok(Math.abs(times.total - record.report.states.RUN.total.mean_us) < 0.01);
    assert.deepEqual(times.before.map(s => s.name), ['safety check', 'ADC dispatch', 'sensor reads']);
    assert.deepEqual(times.after.map(s => s.name), ['PWM writes', 'not probed']);
    assert.equal(times.sections.observer, 71.14);
    assert.equal(blockTimes(undefined), undefined);
});

test('T9: the view never refuses a file: switch, loops and unknown calls are blocks too', () => {
    const odd = 'void loop_critical_task()\n{\n    switch (mode) {\n    case 0: idle(); break;\n    default:\n        run(); break;\n    }\n'
        + '    for (int i = 0; i < 3; i++) acc += x[i];\n    while (busy) { spin.pwm.setDutyCycle(0.1); }\n}\n';
    const task = readCriticalTask(odd)!;
    assert.deepEqual(uncovered(odd, task), []);
    assert.deepEqual(task.blocks.map(b => b.label), ['switch (mode)', 'for (int i = 0; i < 3; i++)', 'while (busy)']);
    assert.deepEqual(task.blocks[0].branches!.map(b => b.label), ['case 0', 'default']);
    assert.equal(task.blocks[2].branches![0].blocks[0].label, 'PWM setDutyCycle');
    assert.equal(readCriticalTask('int main() { return 0; }'), undefined);
});
