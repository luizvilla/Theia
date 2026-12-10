// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { NO_REQUIREMENTS, RequirementResult, SetupRequirement, SetupRequirements, blockBadges, recordSentence, requirementRows, shortState } from './requirement-badges.js';

const result = (over: Partial<RequirementResult>): RequirementResult => ({
    state: 'pass', record: 'step-test', target: 'board', date: '2026-12-05T03:12:00', case: 'CHECK.1', measured: 1, unit: 'ms', path: 'p', stale: false, ...over,
});
const req = (id: string, block: string | null, state: SetupRequirement['state'], last: RequirementResult | null = null, other: RequirementResult | null = null): SetupRequirement => ({
    id, title: id, block, state, last, other, verified_by: ['step-test/CHECK.1'],
});
const set = (...requirements: SetupRequirement[]): SetupRequirements => ({ file: true, requirements, problems: [] });

test('no file: no badge', () => {
    assert.deepEqual(blockBadges(NO_REQUIREMENTS), {});
});

test('a badge counts its block\'s requirements and takes their worst verdict', () => {
    const badges = blockBadges(set(
        req('A', 'controller', 'fail', result({ state: 'fail' })), req('B', 'controller', 'pass', result({})),
        req('C', 'power', 'pass', result({})), req('D', 'measurement', 'none'), req('E', null, 'fail')));
    assert.deepEqual(Object.fromEntries(Object.entries(badges).map(([k, b]) => [k, [b.text, b.colour, b.stale]])), {
        controller: ['2 ✗', '#ef6b5b', false], power: ['1 ✓', '#5cc489', false], measurement: ['1 –', '#8ea29c', false],
    });
});

test('a badge whose record is older than the last setup change turns grey, its verdict kept', () => {
    const badge = blockBadges(set(req('A', 'power', 'pass', result({ stale: true }))))['power'];
    assert.equal(badge.text, '1 ✓');
    assert.equal(badge.colour, '#8ea29c');
    assert.equal(badge.stale, true);
});

test('the list and the Inspector name the value, the record, the target and the other target', () => {
    const settling = req('Settling < 5 ms', 'controller', 'fail', result({ state: 'fail', measured: 8.9 }),
        result({ target: 'simulator', measured: 4.8, date: '2026-12-05T03:00:00' }));
    assert.equal(shortState(settling), '8.9 ms');
    assert.equal(shortState(req('X', 'power', 'none')), 'not measured');
    assert.equal(shortState(req('R', 'power', 'pass', result({ measured: 0.4, unit: '%' }))), 'met · 0.4 %');
    assert.match(recordSentence(settling), /^Last record: step-test 05 Dec 03:12, measured\. Simulated 4\.8 ms\.$/);
    const rows = requirementRows(set(settling, req('Other', 'power', 'pass', result({}))), 'controller');
    assert.deepEqual([rows.length, rows[0].title, rows[0].value, rows[0].state], [1, 'Settling < 5 ms', '8.9 ms ✗', 'fail']);
    assert.match(recordSentence(req('S', 'power', 'pass', result({ stale: true }))), /The setup changed since/);
});
