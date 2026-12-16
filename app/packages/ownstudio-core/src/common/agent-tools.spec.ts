// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q366): the requests the window answers, and what an agent is told outside a takeover.
import * as assert from 'assert';
import { test } from 'node:test';
import { OUTSIDE_TAKEOVER, readRequest } from './agent-tools.js';

test('K3: a request is read only when it is one of the tools, with a plain id', () => {
    assert.deepStrictEqual(readRequest('{"id":"20261216-0102-ab12cd","tool":"build","args":[],"pid":4}'), { id: '20261216-0102-ab12cd', tool: 'build', args: [] });
    assert.deepStrictEqual(readRequest('{"id":"a","tool":"point","args":["Firmware","Grey.",7]}'), { id: 'a', tool: 'point', args: ['Firmware', 'Grey.'] });
    assert.strictEqual(readRequest('{"id":"a","tool":"point","args":["Firmware"]}'), undefined);
    assert.strictEqual(readRequest('{"id":"../x","tool":"build"}'), undefined);
    assert.strictEqual(readRequest('{"id":"a","tool":"power-on"}'), undefined);
    assert.strictEqual(readRequest('not json'), undefined);
    assert.strictEqual(readRequest(JSON.stringify({ id: 'a', tool: 'point', args: ['x', 'y'.repeat(1000)] }))?.args[1].length, 400);
});

test('K3: outside a takeover, flash and run send the agent to the person and the Run button', () => {
    assert.match(OUTSIDE_TAKEOVER, /^Not now/);
    assert.match(OUTSIDE_TAKEOVER, /Ask the person to press Run/);
    assert.match(OUTSIDE_TAKEOVER, /ownstudio-point "Run on the board"/);
});
