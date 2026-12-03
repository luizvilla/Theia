// SPDX-License-Identifier: LGPL-2.1-only
// V6 (frame 18, Q254, Q268): each setting makes the round trip canvas → code → canvas on all the power
// examples, changing only its own line; a half-written file is never damaged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SettingChange, applyLineEdits, editsStillApply, invertLineEdits, summarize } from '../common/setup-reading.js';
import { readSetup } from './setup-reader.js';
import { writeSetting } from './setup-writer.js';

const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code', 'examples');
const haveExamples = fs.existsSync(path.join(EXAMPLES, 'TWIST')) || !!process.env.OWNSTUDIO_REQUIRE_EXAMPLES;
const LEGS = ['LEG1', 'LEG2'] as const;

/** The Twist examples whose setup_routine() sets up a power leg. */
function powerExamples(): string[] {
    const out: string[] = [];
    (function walk(dir: string) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory() && e.name !== '.git' && e.name !== 'mission') {
                walk(path.join(dir, e.name));
            } else if (e.name === 'main.cpp' && /initBuck|initBoost/.test(fs.readFileSync(path.join(dir, e.name), 'utf8'))) {
                out.push(path.relative(EXAMPLES, dir));
            }
        }
    })(path.join(EXAMPLES, 'TWIST'));
    return out.sort();
}

const CHANGES: SettingChange[] = [
    { key: 'deadTime', legs: 'ALL', value: [150, 150] },
    { key: 'deadTime', legs: 'LEG2', value: [120, 90] },
    { key: 'phaseShift', legs: 'LEG2', value: 90 },
    { key: 'frequency', value: 100000 },
    { key: 'period', value: 200 },
    { key: 'capacitor', legs: 'ALL', value: 'disconnected' },
    { key: 'capacitor', legs: 'LEG1', value: 'connected' },
    { key: 'mode', legs: 'ALL', value: 'boost' },
    { key: 'mode', legs: 'LEG2', value: 'buck, current mode' },
];

/** What the reading must say for the changed setting, per leg, in summarize()'s words. */
function expectedOf(change: SettingChange): Record<string, string> {
    const legs = change.legs === 'ALL' ? LEGS : change.legs ? [change.legs] : [];
    const v = change.value;
    switch (change.key) {
        case 'deadTime': return Object.fromEntries(legs.map(l => [`${l}.deadTime`, (v as number[]).join('/')]));
        case 'phaseShift': return Object.fromEntries(legs.map(l => [`${l}.phaseShift`, String(v)]));
        case 'capacitor': return Object.fromEntries(legs.map(l => [`${l}.capacitor`, String(v)]));
        case 'mode': return Object.fromEntries(legs.flatMap(l => [[`${l}.mode`, v === 'boost' ? 'boost' : 'buck'],
            [`${l}.control`, v === 'buck, current mode' ? 'current' : 'voltage']]));
        default: return { [change.key]: String(v) };
    }
}

const valueOnly = (s: Record<string, string>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.split(' ')[0]]));

/** The lines that differ: changed in place, added, or removed (a plain line diff around one place). */
function changedLines(before: string, after: string): { changed: number; added: number; removed: number } {
    const a = before.split('\n');
    const b = after.split('\n');
    let top = 0;
    while (top < a.length && top < b.length && a[top] === b[top]) { top++; }
    let bottom = 0;
    while (bottom < a.length - top && bottom < b.length - top && a[a.length - 1 - bottom] === b[b.length - 1 - bottom]) { bottom++; }
    const left = a.length - top - bottom;
    const right = b.length - top - bottom;
    return { changed: Math.min(left, right), added: Math.max(0, right - left), removed: Math.max(0, left - right) };
}

test('every setting makes the round trip canvas → code → canvas on all the Twist power examples, changing only its own line',
    { skip: !haveExamples && `no examples at ${EXAMPLES}` }, async () => {
        const examples = powerExamples();
        assert.ok(examples.length >= 20, `the Twist power examples (${examples.length})`);
        const problems: string[] = [];
        let trips = 0;
        for (const example of examples) {
            const text = fs.readFileSync(path.join(EXAMPLES, example, 'main.cpp'), 'utf8');
            const before = valueOnly(summarize(await readSetup(text)));
            for (const change of CHANGES) {
                const label = `${example}: ${change.key} ${change.legs ?? ''} ${JSON.stringify(change.value)}`;
                const result = await writeSetting(text, change);
                if (!result.ok) {
                    problems.push(`${label}: refused: ${result.reason}`);
                    continue;
                }
                const after = applyLineEdits(text, result.edits);
                const read = valueOnly(summarize(await readSetup(after)));
                const want = expectedOf(change);
                for (const [k, v] of Object.entries(want)) {
                    if (read[k] !== v) { problems.push(`${label}: ${k} reads ${read[k]}, not ${v}`); }
                }
                for (const k of new Set([...Object.keys(before), ...Object.keys(read)])) {
                    if (!(k in want) && before[k] !== read[k]) { problems.push(`${label}: ${k} moved from ${before[k]} to ${read[k]}`); }
                }
                const d = changedLines(text, after);
                // One line: rewritten, or added; the mode of one leg set by initBuck(ALL) splits that line in two.
                const split = change.key === 'mode' && change.legs !== 'ALL' && d.changed === 1 && d.added === 1;
                // Asking for the value the code already has changes nothing.
                const already = Object.entries(want).every(([k, v]) => before[k] === v);
                if (!(d.changed + d.added + d.removed === 1 || split || already && d.changed + d.added + d.removed === 0)) {
                    problems.push(`${label}: ${JSON.stringify(d)} lines touched`);
                }
                // And back: the canvas's undo (the inverse edits) gives the file as it was.
                const inverse = invertLineEdits(text, result.edits);
                if (applyLineEdits(after, inverse) !== text) { problems.push(`${label}: undo does not give the file back`); }
                trips++;
            }
        }
        assert.deepEqual(problems, []);
        assert.ok(trips >= examples.length * CHANGES.length);
    });

const main = (body: string, before = '') => `#include "TaskAPI.h"\n${before}\nvoid setup_routine()\n{\n${body}\n}\n\nvoid loop_critical_task() {}\n`;

test('frame 18: a dead time not in the code is added after initBuck; a second edit changes that line; the default removes it', async () => {
    const text = main('    shield.power.initBuck(ALL);\n    shield.power.connectCapacitor(ALL);\n    task.createCritical(loop_critical_task, 100);');
    const first = await writeSetting(text, { key: 'deadTime', legs: 'ALL', value: [200, 200] });
    assert.ok(first.ok);
    assert.deepEqual(first.edits, [{ line: 6, remove: 0, insert: ['    shield.power.setDeadTime(ALL, 200, 200);'] }]);
    const added = applyLineEdits(text, first.edits);
    const second = await writeSetting(added, { key: 'deadTime', legs: 'ALL', value: [100, 100] });
    assert.ok(second.ok);
    assert.deepEqual(second.edits, [{ line: 6, remove: 1, insert: ['    shield.power.setDeadTime(ALL, 100, 100);'] }], 'typing the default keeps the line');
    const back = await writeSetting(applyLineEdits(added, second.edits), { key: 'deadTime', legs: 'ALL', value: 'default' });
    assert.ok(back.ok);
    assert.equal(applyLineEdits(applyLineEdits(added, second.edits), back.edits), text, 'Use the board\'s default removes it');
    assert.deepEqual(await writeSetting(text, { key: 'deadTime', legs: 'ALL', value: 'default' }),
        { ok: false, reason: 'The dead time is already the board\'s default.' });
});

test('a named constant is rewritten where it is declared; a calculation or a condition is left to the code', async () => {
    const text = main('    shield.power.initBuck(ALL);\n    task.createCritical(loop_critical_task, control_task_period);',
        'static uint32_t control_task_period = 100;\nstatic float Ts = control_task_period * 1e-6;');
    const r = await writeSetting(text, { key: 'period', value: 50 });
    assert.ok(r.ok);
    assert.deepEqual(r.edits, [{ line: 2, remove: 1, insert: ['static uint32_t control_task_period = 50;'] }], 'the period is written once, and Ts follows');
    const computed = main('    task.createCritical(loop_critical_task, 1000000 / f_ctrl);');
    assert.deepEqual(await writeSetting(computed, { key: 'period', value: 50 }),
        { ok: false, reason: 'The control period is set by your code at main.cpp:5 (1000000 / f_ctrl); change it there.' });
    const conditional = main('    shield.power.initBuck(ALL);\n    if (fast) {\n        shield.power.setDeadTime(ALL, 50, 50);\n    }');
    assert.deepEqual(await writeSetting(conditional, { key: 'deadTime', legs: 'ALL', value: [80, 80] }),
        { ok: false, reason: 'The dead time is set by your code at main.cpp:7, under a condition; change it there.' });
});

test('one leg set by a call for all legs: a call for that leg is added after it; its default cannot remove the shared call', async () => {
    const text = main('    shield.power.initBuck(ALL);\n    shield.power.setDeadTime(ALL, 200, 200);');
    const r = await writeSetting(text, { key: 'deadTime', legs: 'LEG2', value: [120, 120] });
    assert.ok(r.ok);
    assert.deepEqual(r.edits, [{ line: 7, remove: 0, insert: ['    shield.power.setDeadTime(LEG2, 120, 120);'] }]);
    assert.deepEqual(await writeSetting(text, { key: 'deadTime', legs: 'LEG2', value: 'default' }),
        { ok: false, reason: 'The dead time is set for all legs at main.cpp:6; change it there.' });
});

test('a half-written setup_routine() is never touched; a custom setup is read-only', async () => {
    const half = main('    shield.power.initBuck(ALL);\n    shield.power.setDeadTime(ALL, 200, \n    task.createCritical(loop_critical_task, 100);');
    for (const change of CHANGES) {
        const r = await writeSetting(half, change);
        assert.equal(r.ok, false, `${change.key} refused`);
        assert.match((r as { reason: string }).reason, /^setup_routine\(\) is not finished \(main\.cpp:\d+\): finish it, then change the setting again\. Nothing was written\.$/);
    }
    const custom = await writeSetting('void my_setup() { shield.power.initBuck(ALL); }\n', { key: 'frequency', value: 100000 });
    assert.deepEqual(custom, { ok: false, reason: 'main.cpp has no setup_routine(): this is a custom setup, and its settings are changed in the code.' });
});

test('undo of a canvas edit applies only where the lines still read as the edit left them', () => {
    const text = 'a\nb\nc\n';
    const edits = [{ line: 2, remove: 1, insert: ['B'] }];
    const after = applyLineEdits(text, edits);
    const inverse = invertLineEdits(text, edits);
    assert.equal(after, 'a\nB\nc\n');
    assert.ok(editsStillApply(after, inverse, [['B']]));
    assert.ok(!editsStillApply('a\nX\nc\n', inverse, [['B']]));
});
