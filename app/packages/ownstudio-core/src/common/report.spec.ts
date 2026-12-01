// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { isReport, shownReport } from './report.js';

test('#60: reports are the HTML files of ownstudio/reports', () => {
    assert.ok(isReport('/home/x/setups/s/ownstudio/reports/2026-12-01_a_140219-capture-board.html'));
    assert.ok(!isReport('/home/x/setups/s/docs/page.html'));
});

test('#60: an old report says PASS only over a line that was judged', () => {
    const info = '<strong>PASS</strong><tr><td>a</td><td>INFO</td></tr>';
    assert.match(shownReport(info), /<strong>Recorded<\/strong>/);
    const judged = '<strong>PASS</strong><tr><td>a</td><td>PASS</td></tr>';
    assert.equal(shownReport(judged), judged);
});
