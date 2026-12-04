// SPDX-License-Identifier: LGPL-2.1-only
// V13 (Q276, Q281): the current line on top, two lanes under it, the rest behind "n more lanes"; hidden lanes only
// when brought forward; a lane starts under the event it leaves from, its slider moves merged as on the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TimelineDot, TimelineLane } from './setup-protocol.js';
import { STRIP_HEIGHTS, VISIBLE_LANES, laneRows, shownDots } from './timeline.js';

let clock = Date.parse('2026-12-01T14:00:00Z');
const dot = (commit: string, event = 'build', summary = `${event} ${commit}`, gap = 120_000): TimelineDot =>
    ({ commit, event, summary, date: new Date(clock += gap).toISOString() } as TimelineDot);
const line = [dot('a', 'create'), dot('b'), dot('c', 'design', 'design: L 45.8 µH'), dot('d'), dot('e')];
const lane = (name: string, from: string, dots: TimelineDot[], hidden = false): TimelineLane => ({ name, from, hidden, dots });

test('the trial: one fork, its seven slider moves one event, the lane under the event it leaves from', () => {
    const moves = Array.from({ length: 7 }, (_, k) => dot(`m${k}`, 'design', `design: L ${40 - k} µH`, 5_000));
    const shown = shownDots(line, { c: ['buck-voltage-mode-3'] }, 'e');
    const { rows, more } = laneRows(shown, [lane('buck-voltage-mode-3', 'c', [...moves, dot('s', 'simulate'), dot('f')])], [], 'e');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].column, 2);
    assert.deepEqual(rows[0].shown.map(s => s.dots.length), [7, 1, 1]);
    assert.deepEqual(more, []);
    assert.deepEqual([STRIP_HEIGHTS[0], STRIP_HEIGHTS[rows.length]], [44, 72]);
});

test('three lanes visible at most; hidden ones wait behind "more"; brought forward, the last one first', () => {
    const shown = shownDots(line);
    const lanes = [lane('kp-sweep', 'd', [dot('k1')]), lane('smaller-l', 'c', [dot('l1')]), lane('old', 'b', [dot('o1')]), lane('gone', 'b', [dot('g1')], true)];
    let { rows, more } = laneRows(shown, lanes);
    assert.equal(rows.length, VISIBLE_LANES - 1);
    assert.deepEqual(rows.map(r => [r.name, r.column]), [['kp-sweep', 3], ['smaller-l', 2]]);
    assert.deepEqual(more.map(l => l.name), ['old', 'gone']);
    ({ rows, more } = laneRows(shown, lanes, ['gone', 'old']));
    assert.deepEqual(rows.map(r => r.name), ['old', 'gone']);
    assert.deepEqual(more.map(l => l.name), ['kp-sweep', 'smaller-l']);
});
