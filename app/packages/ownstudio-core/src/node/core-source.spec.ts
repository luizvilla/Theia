// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { coreSource } from './core-source.js';

test('Windows rush, the trial\'s pin: new setups start from luizvilla/Core at timing/t1', () => {
    assert.deepEqual(coreSource({}), { upstream: 'https://github.com/luizvilla/Core.git', ref: 'timing/t1' });
});

test('OWNSTUDIO_CORE_UPSTREAM replaces the upstream, and its default branch is used', () => {
    assert.deepEqual(coreSource({ OWNSTUDIO_CORE_UPSTREAM: '/data/core.git' }), { upstream: '/data/core.git' });
});
