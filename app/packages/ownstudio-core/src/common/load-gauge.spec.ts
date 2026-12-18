// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGauge } from './load-gauge.js';

const load = (max: number) => ({ max_us: max, mean_us: max - 2, lost: 0, gap_us: 104 });

test('T3: green under 60 %, amber to the budget, red with a ▲ over it (frames T-1, T-2)', () => {
    assert.deepEqual([29, 70, 80, 86].map(m => [loadGauge(load(m), 100, true).level, loadGauge(load(m), 100, true).text]), [
        ['ok', 'load 29 %'], ['near', '△ load 70 %'], ['near', '△ load 80 %'], ['over', '▲ load 86 %']]);
});

test('T3: the hover has the four live numbers and one action', () => {
    const hover = loadGauge(load(86), 100, true).hover;
    assert.equal(hover, 'Worst 86.0 µs · mean 84.0 µs\nBudget 80 µs: 6.0 µs over\nLost 0 · gap 104.0 µs\nClick: Timing check');
    assert.match(loadGauge(load(29), 100, true).hover, /Budget 80 µs: 51\.0 µs left/);
});

test('T3: grey "no data" without a board, without the Load group, and no percent without a period', () => {
    assert.equal(loadGauge(undefined, 100, false).level, 'none');
    const old = loadGauge(null, 100, true);
    assert.deepEqual([old.level, old.text], ['none', 'load · no data']);
    assert.match(old.hover, /publishes no load/);
    const noPeriod = loadGauge(load(30), undefined, true);
    assert.deepEqual([noPeriod.level, noPeriod.percent, noPeriod.text], ['none', undefined, 'load 30.0 µs']);
});
