// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimingRecord } from './timing-protocol.js';
import { DETAILED_PX_PER_US, agentReport, timingRefusal, axisUs, barRects, stateMean, subline, tableMarkdown, tableRows, verdictPill } from './timing-view.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const record = JSON.parse(fs.readFileSync(path.join(here, 'testdata', 'timing-record.json'), 'utf8')) as TimingRecord;

test('T4: every bar adds up to its measured mean, at both scales (frames T-4, T-5)', () => {
    for (const state of record.states) {
        const measured = record.report.states[state].total.mean_us;
        for (const px of [6.2, DETAILED_PX_PER_US]) {
            const rects = barRects(record.segments[state], px);
            const width = rects.reduce((sum, r) => sum + r.width, 0);
            assert.ok(Math.abs(width / px - measured) < 0.01, `${state} at ${px} px/µs: ${width / px} vs ${measured}`);
            rects.slice(1).forEach((r, i) => assert.ok(Math.abs(r.x - (rects[i].x + rects[i].width)) < 1e-9, 'segments touch'));
        }
        assert.equal(record.segments[state].at(-1)?.name, 'not probed');
    }
});

test('T4: ADR 0034 palette: aqua, violet, magenta shades for your code, green, grey', () => {
    const colours = record.segments.RUN.map(s => `${s.name}=${s.colour}`);
    assert.deepEqual(colours, ['safety check=#147a57', 'ADC dispatch=#199e70', 'sensor reads=#9085e9', 'observer=#a8345f',
        'pi_loop=#d55181', 'rest of task=#e58aae', 'PWM writes=#008300', 'not probed=#5d6e69']);
});

test('T4: the verdict first: over budget, and the slowest section in words', () => {
    assert.deepEqual(verdictPill(record), { text: '✕ over budget', kind: 'over' });
    assert.match(record.headline, /^RUN: worst tick \d+\.\d µs, \d+\.\d µs over the 80 µs budget\.$/);
    const observer = record.segments.RUN.find(x => x.name === 'observer')!;
    assert.equal(subline(record), `observer takes ${observer.mean_us.toFixed(1)} µs. No lost period.`);
    assert.equal(axisUs(record) >= 110, true);
});

test('T4: the table has a row per section and the whole tick, and copies as Markdown', () => {
    const { head, rows } = tableRows(record);
    assert.deepEqual(head, ['Section', 'IDLE', 'RUN', 'worst (RUN)']);
    assert.equal(rows.length, record.segments.RUN.length + 1);
    assert.equal(rows.at(-1)!.cells[2], stateMean(record.segments.RUN).toFixed(1));
    const md = tableMarkdown(record).split('\n');
    assert.equal(md[0], '| Section | IDLE | RUN | worst (RUN) |');
    assert.equal(md[1], '| --- | ---: | ---: | ---: |');
    const seg = (state: string) => record.segments[state].find(x => x.name === 'observer')!;
    assert.equal(md[5], `| observer | ${seg('IDLE').mean_us.toFixed(1)} | ${seg('RUN').mean_us.toFixed(1)} | ${seg('RUN').worst_us!.toFixed(1)} |`);
});

test('T8: what an agent reads: the verdict, the criteria, the slowest sections, the step, the report (frame T-9)', () => {
    const before = structuredClone(record);
    before.date = '2026-12-17T10:02:00';
    before.verdict = 'PASS';
    before.segments.RUN.find(s => s.name === 'observer')!.mean_us = 15.0;
    const text = agentReport(record, before, '/setup');
    const lines = text.split('\n');
    assert.equal(lines[0], '✕ over budget: RUN: worst tick 111.2 µs, 31.2 µs over the 80 µs budget.');
    assert.ok(lines.includes('.b-RUN ✕ worst tick 111.2 µs > 80 µs budget, 31.2 µs over'), text);
    assert.ok(lines.includes('.a ✓ every state reached (IDLE, RUN)'), text);
    assert.ok(lines.includes('Slowest sections: observer 71.1 µs (RUN), pi_loop 11.2 µs (RUN)'), text);
    const run = stateMean(record.segments.RUN), was = stateMean(before.segments.RUN);
    assert.ok(lines.includes(`  RUN: mean ${run.toFixed(1)} µs, +${(run - was).toFixed(1)} µs (was ${was.toFixed(1)})`), text);
    assert.ok(lines.includes('Report: ownstudio/reports/timing/2026-12-17_101500_abc1234/report.html'), text);
});

test('Windows rush: the report\'s path is relative whatever the drive letter\'s case, in forward slashes', () => {
    const windows = { ...record, path: 'C:\\Users\\s\\buck\\ownstudio\\reports\\timing\\2026-12-17_101500_abc1234' };
    const text = agentReport(windows, undefined, 'c:\\Users\\s\\buck');
    assert.ok(text.split('\n').includes('Report: ownstudio/reports/timing/2026-12-17_101500_abc1234/report.html'), text);
});

test('T2: a check starts only on a board that runs the last build, which it puts back at its end', () => {
    assert.equal(timingRefusal('matches', true), undefined);
    assert.equal(timingRefusal('prebuilt', true), undefined);
    assert.match(timingRefusal('differs', true) ?? '', /^The board does not run your last build/);
    assert.match(timingRefusal('unknown', true) ?? '', /upload your firmware first/);
    assert.match(timingRefusal('timing', true) ?? '', /Put my firmware back/);
    assert.equal(timingRefusal('matches', false), 'Connect the board first.');
});
