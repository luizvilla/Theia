// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimingRecord } from './timing-protocol.js';
import { timingLenses } from './timing-lens.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const record = JSON.parse(fs.readFileSync(path.join(here, 'testdata', 'timing-record.json'), 'utf8')) as TimingRecord;
const code = [
    'void loop_critical_task()',
    '{',
    '    {   OWN_TIMING("observer");',
    '        x_hat[0] += 1.0;',
    '    }',
    '    // OWN_TIMING("old") left in a comment',
    '    OWN_TIMING( "pi_loop" );',
    '    OWN_TIMING("new_one");',
    '}',
].join('\n');

test('T5: a lens above each OWN_TIMING line, its values those of the newest record (frame T-6)', () => {
    const lenses = timingLenses(code, record);
    assert.deepEqual(lenses.map(l => [l.line, l.section]), [[3, 'observer'], [7, 'pi_loop'], [8, 'new_one']]);
    // The slowest state's mean and worst, the worst as a share of the 80 µs budget, as the record has them.
    assert.equal(lenses[0].title, '⏱ observer · mean 71.1 µs · worst 74.9 µs · 94 % of budget');
    assert.equal(lenses[1].title, '⏱ pi_loop · mean 11.2 µs · worst 12.0 µs · 15 % of budget');
    assert.match(lenses[0].tooltip, /^RUN, Timing check of 2026-12-17 10:15\. Click: open it in the Timing tab\.$/);
    assert.equal(lenses[2].title, '⏱ new_one · not measured yet · run a Timing check');
});

test('T5: with no record every section says so; with a compared run, the step (frame T-7)', () => {
    assert.ok(timingLenses(code, undefined).every(l => l.title.endsWith('not measured yet · run a Timing check')));
    const before = structuredClone(record);
    before.segments.RUN.find(s => s.name === 'observer')!.mean_us = 112.34;
    const lenses = timingLenses(code, record, before);
    assert.equal(lenses[0].title, '⏱ observer · mean 71.1 µs · worst 74.9 µs · 94 % of budget · −41.2 µs');
    assert.equal(lenses[1].title, '⏱ pi_loop · mean 11.2 µs · worst 12.0 µs · 15 % of budget', 'no step when the section did not move');
});
