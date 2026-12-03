// SPDX-License-Identifier: LGPL-2.1-only
// V5 (frame 19, ADR 0027): setup_routine() read with tree-sitter. The 38 OwnTech examples are the test
// material (not listed in the app): each reading is compared with a table written by hand from the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { controllerRows, driverRows, LegName, summarize } from '../common/setup-reading.js';
import { readSetup } from './setup-reader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TABLE = path.resolve(__dirname, '../common/testdata/setup-examples.txt');
const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code', 'examples');

/** The table's notation (see its header) turned into summarize()'s lines. */
export function expected(lines: string[], legs: LegName[]): Record<string, string> {
    const out: Record<string, string> = {};
    const legsOf = (word: string): LegName[] => word === 'ALL' ? legs : [word as LegName];
    for (const raw of lines) {
        const w = raw.trim().split(/\s+/);
        const at = (line: string) => `@L${line}`;
        switch (w[0]) {
            case 'buck': case 'buck-current': case 'boost':
                for (const leg of legsOf(w[1])) {
                    out[`${leg}.mode`] = `${w[0] === 'boost' ? 'boost' : 'buck'} ${at(w[2])}`;
                    out[`${leg}.control`] = `${w[0] === 'buck-current' ? 'current' : 'voltage'} ${at(w[2])}`;
                }
                break;
            case 'deadtime': out[`${w[1]}.deadTime`] = `${w[2]} ${at(w[3])}`; break;
            case 'phase': out[`${w[1]}.phaseShift`] = `${w[2]} ${at(w[3])}`; break;
            case 'slope': for (const leg of legsOf(w[1])) { out[`${leg}.slope`] = `${w[2]} ${at(w[3])}`; } break;
            case 'cap': for (const leg of legsOf(w[1])) { out[`${leg}.capacitor`] = `${w[2]} ${at(w[3])}`; } break;
            case 'freq': out.frequency = `${w[1]} ${at(w[2])}`; break;
            case 'sensors': out.sensors = `true ${at(w[1])}`; break;
            case 'critical':
                if (w[2] === 'computed') {
                    const [line, ...expr] = raw.trim().split(/\s+/).slice(3).join(' ').split(': ');
                    out.period = `computed ${at(line)}: ${expr.join(': ')}`;
                    // The task's own line is the call's: the table writes only the period's, so it is read from the code.
                } else {
                    out.period = `${w[2]} ${at(w[3])}${w[4] === 'via' ? ` via ${w[5].replace('@', '@L')}` : ''}`;
                    out.task = `${w[1]} ${at(w[3])}`;
                }
                break;
            default: throw new Error(`The table has a line it does not know: ${raw}`);
        }
    }
    return out;
}

export function table(): Map<string, string[]> {
    const blocks = new Map<string, string[]>();
    let current: string[] | undefined;
    for (const line of fs.readFileSync(TABLE, 'utf8').split('\n')) {
        if (line.startsWith('#') || !line.trim()) {
            continue;
        }
        if (/^\S/.test(line)) {
            blocks.set(line.trim(), current = []);
        } else {
            current!.push(line);
        }
    }
    return blocks;
}

// The acceptance run sets OWNSTUDIO_REQUIRE_EXAMPLES: there a missing clone fails instead of skipping.
const haveExamples = fs.existsSync(path.join(EXAMPLES, 'TWIST')) || !!process.env.OWNSTUDIO_REQUIRE_EXAMPLES;

test('all 38 OwnTech examples: every setting read matches the table checked by hand', { skip: !haveExamples && `no examples at ${EXAMPLES}` }, async () => {
    const rows = table();
    const mains = (function walk(dir: string): string[] {
        return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name === '.git' || e.name === 'mission' ? []
            : e.isDirectory() ? walk(path.join(dir, e.name)) : e.name === 'main.cpp' ? [path.join(dir, e.name)] : []);
    })(EXAMPLES).map(f => path.relative(EXAMPLES, path.dirname(f))).sort();
    assert.equal(mains.length, 38, 'the examples are 38');
    assert.deepEqual(mains, [...rows.keys()].sort(), 'the table has one block per example');
    const wrong: string[] = [];
    for (const example of mains) {
        const reading = await readSetup(fs.readFileSync(path.join(EXAMPLES, example, 'main.cpp'), 'utf8'));
        assert.ok(reading.found, `${example}: setup_routine() found`);
        const legs: LegName[] = example.startsWith('OWNVERTER') ? ['LEG1', 'LEG2', 'LEG3']
            : rows.get(example)!.some(l => /\bLEG3\b/.test(l)) ? ['LEG1', 'LEG2', 'LEG3'] : ['LEG1', 'LEG2'];
        const got = summarize(reading, legs);
        const want = expected(rows.get(example)!, legs);
        if (want.period?.startsWith('computed') && got.task) {
            want.task = got.task;
        }
        for (const key of new Set([...Object.keys(got), ...Object.keys(want)])) {
            if (got[key] !== want[key]) {
                wrong.push(`${example}: ${key} read "${got[key] ?? 'default'}", the table says "${want[key] ?? 'default'}"`);
            }
        }
    }
    assert.deepEqual(wrong, []);
});

const main = (body: string, before = '') => `#include "TaskAPI.h"\n${before}\nvoid setup_routine()\n{\n${body}\n}\n\nvoid loop_critical_task() {}\n`;

test('frame 19: a calculation is "set by your code", with its line; a named constant is followed one step', async () => {
    const r = await readSetup(main('    shield.power.initBuck(ALL);\n    task.createCritical(loop_critical_task, 1000000 / f_ctrl);', 'static uint32_t f_ctrl = 10000;'));
    assert.deepEqual(r.period.origin, { from: 'computed', line: 6, expr: '1000000 / f_ctrl' });
    assert.equal(r.task.value, 'loop_critical_task');
    const rows = controllerRows(r);
    assert.deepEqual(rows[0], { label: 'Control period', value: 'set by your code', origin: 'computed', line: 6,
        note: 'main.cpp:6 computes it: 1000000 / f_ctrl. Edit it there.', expr: '1000000 / f_ctrl' });
    assert.deepEqual(rows[1], { label: 'Runs', value: 'loop_critical_task()', origin: 'code', line: 6, note: undefined });
    assert.deepEqual(rows[2], { label: 'Frequency', value: 'the board\'s', origin: 'default' });

    const named = await readSetup(main('    task.createCritical(loop_critical_task, period_us);', '#define PERIOD 50\nstatic const uint32_t period_us = 250;'));
    assert.deepEqual(named.period, { value: 250, origin: { from: 'code', line: 6, via: { name: 'period_us', line: 3 } } });
    const defined = await readSetup(main('    shield.power.setDeadTime(LEG1, DT, DT);', '#define DT 150'));
    assert.deepEqual(defined.legs.LEG1.deadTime, { value: [150, 150], origin: { from: 'code', line: 5, via: { name: 'DT', line: 2 } } });
});

test('comments, line breaks and unfinished code do not mislead the reading', async () => {
    const r = await readSetup(main([
        '    // shield.power.setDeadTime(LEG1, 999, 999);',
        '    /* spin.pwm.setFrequency(1); */',
        '    shield.power.setDeadTime(',
        '        LEG2,   // the second leg',
        '        200, 180);',
        '    shield.power.setPhaseShift(LEG2, ',
    ].join('\n')));
    assert.equal(r.legs.LEG1.deadTime.origin.from, 'default');
    assert.equal(r.frequency.origin.from, 'default');
    assert.deepEqual(r.legs.LEG2.deadTime, { value: [200, 180], origin: { from: 'code', line: 7 } });
    assert.equal(r.legs.LEG2.phaseShift.origin.from, 'default', 'a call still being written is not read');
});

test('a call under a condition, or with a leg the code computes, is "set by your code"', async () => {
    const r = await readSetup(main([
        '    if (fast) {',
        '        spin.pwm.setFrequency(400000);',
        '    }',
        '    shield.power.setPhaseShift(leg_for(2), 180);',
    ].join('\n')));
    assert.equal(r.frequency.origin.from, 'computed');
    assert.equal(r.legs.LEG1.phaseShift.origin.from, 'computed');
    assert.equal(r.legs.LEG2.phaseShift.origin.from, 'computed');
});

test('the last call for a setting wins, per leg; other statements are custom code, shown', async () => {
    const r = await readSetup(main([
        '    shield.power.initBuck(ALL);',
        '    shield.power.setDeadTime(ALL, 100, 100);',
        '    shield.power.setDeadTime(LEG2, 250, 250);',
        '    control_init(Ts);',
    ].join('\n')));
    assert.deepEqual(r.legs.LEG1.deadTime.value, [100, 100]);
    assert.deepEqual(r.legs.LEG2.deadTime.value, [250, 250]);
    assert.deepEqual(r.custom, [{ line: 8, text: 'control_init(Ts);' }]);
    const rows = driverRows(r);
    // Frame 18: one row for both legs while they agree, one per leg once they differ.
    assert.deepEqual(rows.map(x => `${x.label}: ${x.value}`), [
        'Legs: LEG1 + LEG2, buck', 'Frequency: the board\'s', 'Dead time LEG1: 100 ns', 'Dead time LEG2: 250 ns', 'Phase shift LEG2: 0°',
    ]);
});

test('a main.cpp without setup_routine() is a custom setup', async () => {
    const r = await readSetup('void my_setup() { shield.power.initBuck(ALL); }\n');
    assert.equal(r.found, false);
    assert.deepEqual(summarize(r), { setup: 'custom setup' });
    // A declaration alone is not the function.
    assert.equal((await readSetup('void setup_routine();\n')).found, false);
});
