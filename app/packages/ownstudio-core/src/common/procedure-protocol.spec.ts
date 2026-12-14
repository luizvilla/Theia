// SPDX-License-Identifier: LGPL-2.1-only
// #119 (W10's bench session, 2026-12-14): a run that judged nothing did not pass, it recorded.
import * as assert from 'assert';
import { test } from 'node:test';
import { statusText } from './procedure-protocol.js';

test('a run whose records are all information only says recorded, not passed', () => {
    assert.equal(statusText(0, ['RECORDED']), 'recorded');
    assert.equal(statusText(0, ['RECORDED', 'RECORDED']), 'recorded');
});

test('a run that judged something says passed, failed or could not run, as before', () => {
    assert.equal(statusText(0, ['PASS']), 'passed');
    assert.equal(statusText(0, ['RECORDED', 'PASS']), 'passed');
    assert.equal(statusText(0), 'passed');
    assert.equal(statusText(1, ['RECORDED', 'FAIL']), 'a criterion failed');
    assert.equal(statusText(2, []), 'could not run');
});
